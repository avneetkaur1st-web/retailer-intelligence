// Checks migration 008 (payroll functions) as text, and recalculates by hand
// the amounts that supabase/tests/stage10/tests/G01 expects. Nothing here runs
// SQL: runtime behaviour is covered by G01-G05.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')
const sql = read('supabase/migrations/008_stage10_payroll_functions.sql')
const g01 = read('supabase/tests/stage10/tests/G01_calculation.sql')

const PUBLIC_FUNCTIONS = {
  compute_payroll_draft: ['p_business_id', 'p_period_month'],
  discard_payroll_draft: ['p_run_id'],
  finalize_payroll_run: ['p_run_id', 'p_expected_fingerprint'],
  add_payroll_adjustment: ['p_run_id', 'p_employee_id', 'p_idempotency_key', 'p_amount', 'p_reason'],
}
const PRIVATE_FUNCTIONS = [
  '_stage10_lock_payroll_run', '_stage10_calculate_payroll', '_stage10_stored_payroll_lines', '_stage10_payroll_result',
]

const functions = new Map(
  [...sql.matchAll(/CREATE FUNCTION public\.(\w+)\(([\s\S]*?)\)\nRETURNS ([\s\S]*?)AS \$fn\$([\s\S]*?)\$fn\$;/g)].map(
    ([, name, args, attributes, body]) => [
      name,
      { args: args.match(/p_\w+/g) ?? [], attributes, body: body.replace(/--.*/g, '') },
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

describe('payroll functions: security', () => {
  it('defines exactly the approved functions and parameters', () => {
    assert.deepEqual([...functions.keys()].sort(), [...Object.keys(PUBLIC_FUNCTIONS), ...PRIVATE_FUNCTIONS].sort())
    for (const [name, args] of Object.entries(PUBLIC_FUNCTIONS)) assert.deepEqual(functions.get(name)?.args, args, name)
  })

  it('hardens every function, revokes all access, then grants only the public ones', () => {
    for (const [name, { attributes }] of functions) {
      assert.match(attributes, /SECURITY DEFINER\nSET search_path = ''\nSET lock_timeout = '5s'/, name)
      assert.match(sql, new RegExp(`ALTER FUNCTION public\\.${name}\\([^)]*\\) OWNER TO postgres;`), name)
      assert.match(
        sql,
        new RegExp(`REVOKE ALL ON FUNCTION public\\.${name}\\([^)]*\\)\\s+FROM PUBLIC, anon, authenticated, service_role;`),
        name,
      )
    }
    const grants = [...sql.matchAll(/^GRANT (.*?) ON FUNCTION public\.(\w+)\([^)]*\) TO (.*);$/gm)]
    assert.deepEqual(grants.map((g) => g[2]).sort(), Object.keys(PUBLIC_FUNCTIONS).sort())
    assert.ok(grants.every((g) => g[1] === 'EXECUTE' && g[3] === 'authenticated'))
    assert.equal(sql.match(/^GRANT /gm)?.length, grants.length)
  })

  it('checks the caller, then locks the run, before anything is calculated or written', () => {
    inOrder(body('compute_payroll_draft'), ['_stage10_begin(', 'FOR UPDATE', '_stage10_calculate_payroll(', '_stage10_next_ledger_seq('], 'compute')
    inOrder(body('finalize_payroll_run'), ['_stage10_begin(', '_stage10_lock_payroll_run(', '_stage10_calculate_payroll(', '_stage10_next_ledger_seq(', 'UPDATE public.payroll_runs'], 'finalize')
    inOrder(body('discard_payroll_draft'), ['_stage10_begin(', '_stage10_lock_payroll_run(', "<> 'draft'", '_stage10_next_ledger_seq(', 'DELETE FROM'], 'discard')
    inOrder(body('add_payroll_adjustment'), ['_stage10_begin(', '_stage10_lock_payroll_run(', '_stage10_lock_employee(', '_stage10_idempotency_check(', '_stage10_next_ledger_seq(', 'INSERT INTO'], 'adjust')
    for (const name of Object.keys(PUBLIC_FUNCTIONS)) assert.equal(body(name).match(/_stage10_next_ledger_seq\(/g)?.length, 1, name)
  })

  it('adds functions only and stays out of later phases', () => {
    const code = sql.replace(/--.*/g, '')
    assert.doesNotMatch(code, /CREATE (TABLE|VIEW|INDEX|POLICY|TRIGGER)|ALTER TABLE|DROP |TRUNCATE/)
    assert.doesNotMatch(code, /INTO public\.(salary_payment|staff_expense|reimbursement|business_expense)/)
    assert.doesNotMatch(code, /\b(UPDATE|DELETE FROM) public\.(employee|attendance|payroll_adjustments|salary)/)
  })
})

describe('payroll functions: rules', () => {
  const calculate = body('_stage10_calculate_payroll')

  it('counts only the latest absent_unpaid mark and names no other mark', () => {
    assert.match(calculate, /DISTINCT ON \(m\.employee_id, m\.work_date\)[\s\S]*?m\.revision DESC/)
    assert.match(calculate, /WHERE lm\.mark = 'absent_unpaid'/)
    assert.doesNotMatch(calculate, /half_day|paid_leave|holiday|weekly_off|'present'/)
    assert.match(calculate, /CASE WHEN g\.deductions_enabled THEN g\.monthly_salary \* g\.absent_days ELSE 0 END/)
  })

  it('writes nothing while calculating', () => {
    assert.doesNotMatch(calculate, /INSERT INTO|UPDATE public|DELETE FROM/)
  })

  it('fingerprints every input and result, but no ledger numbers, notes or user references', () => {
    const document = calculate.slice(calculate.indexOf('jsonb_build_array(\n      e.id::text'))
    for (const input of [
      'e.employee_code', 'e.full_name', 'e.designation', 'e.joined_on', 'e.deactivated_on', 'e.status', 'e.is_anonymized',
      'c.effective_from', 'c.revision', 'c.kind', 'c.monthly_salary', 'c.attendance_deductions_enabled',
      'm.work_date', 'm.revision', 'm.mark', 'a.started_at', 'a.ended_at', 'a.status', 'a.replaces_entry_id',
      'c_version', 'c_rules', 'p_business_id', 'p_period_month', 'v_days', 'v_results', 'v_count', 'v_base', 'v_deductions',
    ]) assert.ok(document.includes(input), input)
    assert.doesNotMatch(document, /_seq\b|\.note\b|\.reason\b|created_|_by\b|idempotency/)
    assert.doesNotMatch(document.slice(0, document.indexOf('RETURN')), /jsonb_build_object/)
  })

  it('finalizes only an unchanged, ended month without open shifts or conflicts', () => {
    inOrder(
      body('finalize_payroll_run'),
      ["v_frozen + 1", "interval '1 month'", 'p_expected_fingerprint\n', "v_calc ->> 'fingerprint'", "'stale_draft'",
        "'open_shifts'", "'conflicts'", 'UPDATE public.payroll_runs'],
      'finalize',
    )
  })

  it('requires a reason for an adjustment and never goes below what was paid', () => {
    const adjust = body('add_payroll_adjustment')
    assert.match(adjust, /char_length\(v_reason\) NOT BETWEEN 1 AND 300/)
    inOrder(adjust, ["<> 'finalized'", 'v_balance.net_paid', "'exceeds_outstanding'", 'INSERT INTO public.payroll_adjustments'], 'adjust')
  })
})

describe('payroll amounts expected by G01', () => {
  // Paise as BigInt; rounds half up once per line, as the approved design says.
  type Part = { salary: number; days: number; absent?: number }
  const rupees = (paise: bigint) => `${paise / 100n}.${String(paise % 100n).padStart(2, '0')}`
  const line = (daysInMonth: number, parts: Part[]) => {
    const round = (pick: (p: Part) => number) => {
      const sum = parts.reduce((n, p) => n + BigInt(Math.round(p.salary * 100)) * BigInt(pick(p)), 0n)
      return (2n * sum + BigInt(daysInMonth)) / (2n * BigInt(daysInMonth))
    }
    const base = round((p) => p.days)
    const deduction = round((p) => p.absent ?? 0)
    return { base, deduction, text: [base, deduction, base - deduction].map(rupees).join('|') }
  }
  // `absent` is given only where deductions are turned on.
  const march = {
    p01: [{ salary: 15000, days: 31 }],
    p02: [{ salary: 31000, days: 15, absent: 1 }, { salary: 62000, days: 16, absent: 1 }],
    p03: [{ salary: 10000, days: 22 }],
    p04: [{ salary: 10000, days: 5 }],
    p05: [{ salary: 0, days: 31 }],
    p09: [{ salary: 12000, days: 31 }],
    p10: [{ salary: 31000, days: 15, absent: 1 }, { salary: 31000, days: 16 }],
    p11: [{ salary: 10000, days: 2, absent: 2 }],
  }
  const april = {
    p01: [{ salary: 15000, days: 15 }, { salary: 30000, days: 15 }],
    p02: [{ salary: 62000, days: 30, absent: 1 }],
    p03: [{ salary: 10000, days: 30 }],
    p05: [{ salary: 0, days: 30 }],
    p06: [{ salary: 0.15, days: 1 }],
    p09: [{ salary: 12000, days: 30 }],
    p10: [{ salary: 31000, days: 30 }],
    p11: [{ salary: 10000, days: 30 }],
  }

  for (const [month, days, people] of [['2020-03', 31, march], ['2020-04', 30, april]] as const) {
    it(`matches every line and total for ${month}`, () => {
      let base = 0n
      let deduction = 0n
      for (const [who, parts] of Object.entries(people)) {
        const result = line(days, parts)
        base += result.base
        deduction += result.deduction
        const found = g01.match(new RegExp(`Staff ${who}\\|${month}-\\d\\d\\|${month}-\\d\\d\\|\\d+\\|\\d+\\|([\\d.]+\\|[\\d.]+\\|[\\d.]+)`))
        assert.equal(found?.[1], result.text, who)
      }
      assert.ok(g01.includes(`(r->>'total_base')::numeric = ${rupees(base)}`), rupees(base))
      assert.ok(g01.includes(`(r->>'total_deductions')::numeric = ${rupees(deduction)}`), rupees(deduction))
    })
  }
})
