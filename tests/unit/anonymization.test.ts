// Checks migration 011 (anonymization and business archive) as text. Nothing
// here runs SQL: runtime behaviour is covered by
// supabase/tests/stage10/tests/J01-J05.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'

const read = (name: string) =>
  readFileSync(new URL(`../../supabase/migrations/${name}`, import.meta.url), 'utf8').replace(/--.*/g, '')
const code = read('011_stage10_anonymization.sql')

const functions = new Map(
  [...code.matchAll(/CREATE FUNCTION public\.(\w+)\(([\s\S]*?)\)\nRETURNS ([\s\S]*?)AS \$fn\$([\s\S]*?)\$fn\$;/g)].map(
    ([, name, args, attributes, body]) => [name, { args, attributes, body }],
  ),
)
const body = (name: string) => functions.get(name)?.body ?? assert.fail(`${name} is missing`)
const one = body('anonymize_former_employee')
const archive = body('anonymize_staff_on_business_archive')
const inOrder = (text: string, parts: string[]) => {
  let from = -1
  for (const part of parts) {
    const at = text.indexOf(part, from + 1)
    assert.ok(at > from, `"${part}" is missing or out of order`)
    from = at
  }
}

describe('anonymization: security', () => {
  it('hardens both functions and grants only the public one, to signed-in users', () => {
    assert.deepEqual([...functions.keys()], ['anonymize_former_employee', 'anonymize_staff_on_business_archive'])
    for (const [name, { attributes }] of functions) {
      assert.match(attributes, /SECURITY DEFINER\nSET search_path = ''\nSET lock_timeout = '5s'/, name)
      assert.match(code, new RegExp(`ALTER FUNCTION public\\.${name}\\([^)]*\\) OWNER TO postgres;`))
      assert.match(
        code,
        new RegExp(`REVOKE ALL ON FUNCTION public\\.${name}\\([^)]*\\)\\s+FROM PUBLIC, anon, authenticated, service_role;`),
      )
    }
    assert.deepEqual(code.match(/^GRANT .*/gm), [
      'GRANT EXECUTE ON FUNCTION public.anonymize_former_employee(uuid) TO authenticated;',
    ])
  })

  it('adds one trigger and no other object, and deletes nothing', () => {
    assert.doesNotMatch(code, /CREATE (TABLE|VIEW|INDEX|POLICY)|ALTER TABLE|DROP |TRUNCATE|DELETE FROM|INSERT INTO|DISABLE TRIGGER|session_replication_role/)
    assert.equal(code.match(/CREATE TRIGGER/g)?.length, 1)
    assert.match(
      code,
      /CREATE TRIGGER trg_anonymize_staff_on_business_archive\s+AFTER UPDATE OF archived_at ON public\.businesses\s+FOR EACH ROW WHEN \(OLD\.archived_at IS NULL AND NEW\.archived_at IS NOT NULL\)\s+EXECUTE FUNCTION public\.anonymize_staff_on_business_archive\(\);/,
    )
  })

  it('takes locks in the approved order, before any balance is read', () => {
    inOrder(one, [
      '_stage10_begin(', 'ORDER BY r.id\n  FOR SHARE OF r', 'FOR UPDATE', 'NOT FOUND', '_stage10_frozen_through(',
      'v_staff_expense_balances', 'v_payroll_employee_balances', 'UPDATE public.employees',
    ])
    inOrder(archive, ['ORDER BY r.id\n  FOR SHARE OF r', 'ORDER BY e.id\n  FOR UPDATE OF e', 'UPDATE public.employees', 'RETURN NULL'])
  })
})

describe('anonymization: rules', () => {
  // 005 refuses any other shape and masks the payroll lines itself.
  it('writes exactly the approved employee fields and no other table', () => {
    for (const text of [one, archive]) {
      const updates = [...text.matchAll(/UPDATE public\.(\w+) AS \w\s+SET ([\s\S]*?)\s+WHERE/g)]
      assert.deepEqual(updates.map((m) => m[1]), ['employees'])
      assert.deepEqual([...updates[0][2].matchAll(/(\w+) = /g)].map((m) => m[1]), [
        'full_name', 'phone', 'deactivation_reason', 'is_anonymized', 'anonymized_at', 'anonymized_by',
      ])
      assert.match(updates[0][2], /^full_name = 'Former employee', phone = NULL, deactivation_reason = NULL,\s+is_anonymized = true/)
    }
    assert.match(
      read('005_stage10_employees_payroll.sql'),
      /CREATE TRIGGER trg_stage10_scrub_employee_snapshots\s+AFTER UPDATE ON public\.employees\s+FOR EACH ROW WHEN \(NOT OLD\.is_anonymized AND NEW\.is_anonymized\)/,
    )
  })

  it('needs a settled former employee, and treats a repeat as a retry', () => {
    assert.match(one, /v_replayed := v_employee\.is_anonymized;\s+IF NOT v_replayed THEN/)
    assert.match(one, /v_employee\.status <> 'inactive'/)
    assert.match(one, /v_frozen IS NULL OR v_employee\.deactivated_on > v_frozen/)
    assert.match(one, /b\.approval_status = 'pending' AND NOT b\.is_voided[\s\S]*?'pending_claims'/)
    assert.match(one, /b\.outstanding <> 0/)
    assert.match(one, /b\.reimbursement_outstanding <> 0/)
    assert.equal(one.match(/b\.business_id = v_business_id AND b\.employee_id = p_employee_id/g)?.length, 3)
  })

  it('covers only the archived business, refuses nothing and records no actor', () => {
    assert.equal(archive.match(/business_id = NEW\.id/g)?.length, 3)
    assert.doesNotMatch(archive, /RAISE|_stage10_fail|balances/)
    assert.match(archive, /anonymized_by = NULL\s+WHERE e\.business_id = NEW\.id AND NOT e\.is_anonymized;/)
  })

  // A new function that names an employee must refuse anonymized ones.
  it('every earlier payment, claim and attendance function locks the employee through the refusing helper', () => {
    const source = ['007_stage10_attendance_functions.sql', '008_stage10_payroll_functions.sql', '009_stage10_salary_payments.sql', '010_stage10_staff_expenses.sql'].map(read).join('\n')
    for (const name of [
      'clock_in', 'clock_out', 'record_attendance_interval', 'correct_attendance_entry', 'void_attendance_entry',
      'set_attendance_day_mark', 'add_payroll_adjustment', 'record_salary_payment', 'reverse_salary_payment',
      'record_staff_expense', 'decide_reimbursement_claim', 'withdraw_reimbursement_claim',
      'record_reimbursement_payment', 'reverse_reimbursement_payment',
    ]) {
      const text = source.split(`CREATE FUNCTION public.${name}(`)[1]?.split('$fn$;')[0] ?? assert.fail(`${name} is missing`)
      assert.match(text, /_stage10_lock_employee\(/, name)
    }
    const helper = source.split('CREATE FUNCTION public._stage10_lock_employee(')[1].split('$fn$;')[0]
    assert.match(helper, /v_employee\.is_anonymized[\s\S]*?'state_conflict'/)
  })
})
