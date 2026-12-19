// Checks migration 007 (attendance functions) as text. Nothing here runs SQL:
// runtime behaviour is covered by supabase/tests/stage10/tests/F01-F06.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')
const sql = read('supabase/migrations/007_stage10_attendance_functions.sql')
const tables = read('supabase/migrations/005_stage10_employees_payroll.sql')

const PUBLIC_FUNCTIONS = {
  clock_in: ['p_employee_id', 'p_idempotency_key', 'p_started_at', 'p_shift_label'],
  clock_out: ['p_entry_id', 'p_ended_at'],
  record_attendance_interval: [
    'p_employee_id', 'p_idempotency_key', 'p_started_at', 'p_ended_at', 'p_note', 'p_shift_label',
  ],
  correct_attendance_entry: [
    'p_entry_id', 'p_idempotency_key', 'p_started_at', 'p_ended_at', 'p_reason', 'p_note', 'p_shift_label',
  ],
  void_attendance_entry: ['p_entry_id', 'p_reason'],
  set_attendance_day_mark: ['p_employee_id', 'p_idempotency_key', 'p_work_date', 'p_mark', 'p_reason'],
}
const PRIVATE_FUNCTIONS = ['_stage10_lock_employee', '_stage10_check_shift', '_stage10_attendance_result']

const functions = new Map(
  [...sql.matchAll(/CREATE FUNCTION public\.(\w+)\(([\s\S]*?)\n\)\nRETURNS ([\s\S]*?)AS \$fn\$([\s\S]*?)\$fn\$;/g)].map(
    ([, name, args, attributes, body]) => [
      name,
      { args: [...args.matchAll(/^\s+(p_\w+)/gm)].map((m) => m[1]), attributes, body },
    ],
  ),
)
const body = (name: string) => functions.get(name)?.body ?? assert.fail(`${name} is missing`)
const inOrder = (text: string, parts: string[], label: string) => {
  let from = -1
  for (const part of parts) {
    const at = text.indexOf(part, from + 1)
    assert.ok(at > from, `${label}: "${part}" is missing or out of order`)
    from = at
  }
}
const marksIn = (text: string) => {
  const list = text.match(/mark (?:NOT )?IN \(([^)]*)\)/)
  assert.ok(list)
  return [...list[1].matchAll(/'(\w+)'/g)].map((m) => m[1]).sort()
}

describe('attendance functions: security', () => {
  it('defines exactly the approved functions and parameters', () => {
    assert.deepEqual([...functions.keys()].sort(), [...Object.keys(PUBLIC_FUNCTIONS), ...PRIVATE_FUNCTIONS].sort())
    for (const [name, args] of Object.entries(PUBLIC_FUNCTIONS)) {
      assert.deepEqual(functions.get(name)?.args, args, name)
    }
  })

  it('runs every function as definer with an empty search path and a 5 second lock timeout', () => {
    for (const [name, { attributes }] of functions) {
      assert.match(attributes, /SECURITY DEFINER\nSET search_path = ''\nSET lock_timeout = '5s'/, name)
    }
  })

  it('gives every function to postgres, revokes all access, then grants only the public ones', () => {
    for (const name of functions.keys()) {
      assert.match(sql, new RegExp(`ALTER FUNCTION public\\.${name}\\([^)]*\\) OWNER TO postgres;`), name)
      assert.match(
        sql,
        new RegExp(
          `REVOKE ALL ON FUNCTION public\\.${name}\\([^)]*\\)\\s+FROM PUBLIC, anon, authenticated, service_role;`,
        ),
        name,
      )
    }
    const grants = [...sql.matchAll(/^GRANT (.*?) ON FUNCTION public\.(\w+)\([^)]*\) TO (.*);$/gm)]
    assert.deepEqual(grants.map((g) => g[2]).sort(), Object.keys(PUBLIC_FUNCTIONS).sort())
    assert.ok(grants.every((g) => g[1] === 'EXECUTE' && g[3] === 'authenticated'))
    assert.equal(sql.match(/^GRANT /gm)?.length, grants.length)
  })

  it('checks the caller and locks in order before it reads or writes attendance', () => {
    for (const name of Object.keys(PUBLIC_FUNCTIONS)) {
      inOrder(body(name), ['_stage10_begin(', '_stage10_lock_employee(', '_stage10_next_ledger_seq('], name)
      assert.equal(body(name).match(/_stage10_next_ledger_seq\(/g)?.length, 1, name)
    }
    for (const name of ['clock_out', 'correct_attendance_entry', 'void_attendance_entry']) {
      inOrder(body(name), ['_stage10_lock_employee(', 'FOR UPDATE', '_stage10_next_ledger_seq('], name)
    }
  })

  it('leaves policies, triggers and existing rows alone', () => {
    const code = sql.replace(/--.*/g, '')
    assert.doesNotMatch(code, /\bDELETE\b|\bTRUNCATE\b|POLICY|TRIGGER|ROW LEVEL SECURITY|DROP (TABLE|COLUMN|FUNCTION)/)
    assert.deepEqual(code.match(/DROP CONSTRAINT \w+/g), ['DROP CONSTRAINT attendance_day_marks_mark_check'])
  })
})

describe('attendance functions: rules', () => {
  it('detects a changed retry by including every input in the fingerprint', () => {
    for (const [name, args] of Object.entries(PUBLIC_FUNCTIONS)) {
      if (!args.includes('p_idempotency_key')) continue
      const fingerprint = body(name).match(/jsonb_build_object\(\s+'operation', '(\w+)',([\s\S]*?)\n {4}\)::text/)
      assert.ok(fingerprint, name)
      assert.equal(fingerprint[1], name)
      for (const arg of args.filter((a) => a !== 'p_idempotency_key')) {
        assert.ok(fingerprint[2].includes(`'${arg.slice(2)}'`), `${name}: ${arg}`)
      }
    }
  })

  it('adds only half_day to the approved marks, in the table and the function alike', () => {
    const before = marksIn(tables.slice(tables.indexOf('attendance_day_marks_mark_check')))
    const after = marksIn(sql.slice(sql.indexOf('ADD CONSTRAINT attendance_day_marks_mark_check')))
    assert.deepEqual(after, [...before, 'half_day'].sort())
    assert.deepEqual(marksIn(body('set_attendance_day_mark')), after)
  })

  it('checks every new, closed or corrected shift for limits, finalized months, overlap and absence', () => {
    for (const name of ['clock_in', 'clock_out', 'record_attendance_interval', 'correct_attendance_entry']) {
      inOrder(body(name), ['_stage10_check_shift(', '_stage10_next_ledger_seq('], name)
    }
    const rules = body('_stage10_check_shift')
    for (const part of [
      "interval '24 hours'", "AT TIME ZONE 'Asia/Kolkata'", "'period_finalized'", "'23P01', 'overlap'",
      "'conflicts_with_absence_mark'", "'[)'",
    ]) assert.ok(rules.includes(part), part)
  })

  it('requires a reason to correct, void or change a mark', () => {
    for (const name of ['correct_attendance_entry', 'void_attendance_entry']) {
      assert.match(body(name), /char_length\(v_reason\) NOT BETWEEN 1 AND 300/, name)
    }
    assert.match(body('set_attendance_day_mark'), /v_latest\.id IS NOT NULL AND v_reason IS NULL/)
  })

  it('corrects by voiding the original and linking a replacement, never by editing times', () => {
    const correct = body('correct_attendance_entry')
    inOrder(correct, ["SET status = 'voided'", 'INSERT INTO public.attendance_entries', "'correction', v_entry.id"], 'correct')
    for (const [name, { body: text }] of functions) {
      assert.doesNotMatch(text, /SET[^;]*\b(started_at|work_date|shift_label|note) = /, name)
    }
  })

  it('never touches salary or payroll tables', () => {
    for (const [name, { body: text }] of functions) {
      assert.doesNotMatch(text, /employee_compensation|payroll_(runs|lines|line_segments|adjustments)|salary/, name)
    }
  })
})
