// Checks migration 009 (salary payments and reversals) as text. Nothing here
// runs SQL: runtime behaviour is covered by supabase/tests/stage10/tests/H01-H05.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'

const sql = readFileSync(
  new URL('../../supabase/migrations/009_stage10_salary_payments.sql', import.meta.url),
  'utf8',
)
const code = sql.replace(/--.*/g, '')

const FUNCTIONS = {
  record_salary_payment: [
    'p_run_id', 'p_employee_id', 'p_idempotency_key', 'p_amount', 'p_paid_at', 'p_method', 'p_transaction_ref',
  ],
  reverse_salary_payment: ['p_payment_id', 'p_idempotency_key', 'p_amount', 'p_reason', 'p_reversed_at'],
}

const functions = new Map(
  [...code.matchAll(/CREATE FUNCTION public\.(\w+)\(([\s\S]*?)\)\nRETURNS ([\s\S]*?)AS \$fn\$([\s\S]*?)\$fn\$;/g)].map(
    ([, name, args, attributes, body]) => [name, { args: args.match(/p_\w+/g), attributes, body }],
  ),
)
const body = (name: string) => functions.get(name)?.body ?? assert.fail(`${name} is missing`)
const pay = body('record_salary_payment')
const reverse = body('reverse_salary_payment')
const inOrder = (text: string, parts: string[]) => {
  let from = -1
  for (const part of parts) {
    const at = text.indexOf(part, from + 1)
    assert.ok(at > from, `"${part}" is missing or out of order`)
    from = at
  }
}
const fingerprint = (text: string) =>
  text.slice(text.indexOf('jsonb_build_object('), text.indexOf(')::text, \'UTF8\''))

describe('salary payment functions: security', () => {
  it('defines exactly the two approved functions, hardened and granted only to signed-in users', () => {
    assert.deepEqual([...functions.keys()], Object.keys(FUNCTIONS))
    for (const [name, args] of Object.entries(FUNCTIONS)) {
      assert.deepEqual(functions.get(name)?.args, args, name)
      assert.match(functions.get(name)!.attributes, /SECURITY DEFINER\nSET search_path = ''\nSET lock_timeout = '5s'/)
      assert.match(code, new RegExp(`ALTER FUNCTION public\\.${name}\\([^)]*\\) OWNER TO postgres;`))
      assert.match(
        code,
        new RegExp(`REVOKE ALL ON FUNCTION public\\.${name}\\([^)]*\\)\\s+FROM PUBLIC, anon, authenticated, service_role;`),
      )
      assert.match(code, new RegExp(`GRANT EXECUTE ON FUNCTION public\\.${name}\\([^)]*\\) TO authenticated;`))
    }
    assert.equal(code.match(/^GRANT /gm)?.length, 2)
  })

  it('adds no tables or other objects and stays out of payroll, expenses and reimbursements', () => {
    assert.doesNotMatch(code, /CREATE (TABLE|VIEW|INDEX|POLICY|TRIGGER)|ALTER TABLE|DROP |TRUNCATE/)
    assert.doesNotMatch(code, /staff_expense|reimbursement|business_expense/)
    const written = [...code.matchAll(/(?:INSERT INTO|UPDATE|DELETE FROM) public\.(\w+)/g)].map((m) => m[1])
    assert.deepEqual([...new Set(written)].sort(), [
      'business_staff_counters', 'salary_payment_reversals', 'salary_payments',
    ])
    assert.doesNotMatch(code, /(UPDATE|DELETE FROM) public\.salary_/)
  })

  // Two requests for one business queue on the counters row that
  // _stage10_begin locks, so each reads the balance the other one left.
  it('takes every lock before it reads a balance, and checks the balance before it writes', () => {
    inOrder(pay, [
      '_stage10_begin(', '_stage10_lock_payroll_run(', '_stage10_lock_employee(', '_stage10_idempotency_check(',
      'public.v_payroll_employee_balances', "'exceeds_outstanding'", '_stage10_next_ledger_seq(',
      'last_salary_payment_seq + 1', 'INSERT INTO public.salary_payments',
    ])
    inOrder(reverse, [
      '_stage10_begin(', '_stage10_lock_payroll_run(', '_stage10_lock_employee(', 'FOR UPDATE',
      '_stage10_idempotency_check(', 'sum(v.amount)', "'exceeds_outstanding'", '_stage10_next_ledger_seq(',
      'last_salary_reversal_seq + 1', 'INSERT INTO public.salary_payment_reversals',
    ])
    for (const text of [pay, reverse]) {
      assert.doesNotMatch(text.slice(0, text.indexOf('_stage10_begin(')), /FROM public\.(v_payroll_employee_balances|salary_payment_reversals)/)
      assert.equal(text.match(/_stage10_next_ledger_seq\(/g)?.length, 1)
    }
  })
})

describe('salary payment functions: rules', () => {
  it('accepts cash, UPI and bank transfer only', () => {
    assert.match(pay, /p_method IS NULL OR p_method NOT IN \('cash', 'upi', 'bank_transfer'\)/)
  })

  it('refuses drafts, invalid balances and anything above what is owed', () => {
    assert.match(pay, /v_run\.status <> 'finalized'/)
    assert.match(pay, /v_balance\.payment_status = 'invalid_balance'/)
    assert.match(pay, /p_amount > COALESCE\(v_balance\.outstanding, 0\)/)
  })

  it('needs a reason for a reversal and limits it to what is left of that payment', () => {
    assert.match(reverse, /char_length\(v_reason\) NOT BETWEEN 1 AND 300/)
    assert.match(reverse, /p_amount > v_payment\.amount - v_reversed/)
    assert.match(reverse, /WHERE v\.salary_payment_id = p_payment_id AND v\.business_id = v_business_id/)
  })

  it('bounds dates in India time, at most 5 minutes ahead', () => {
    assert.match(pay, /p_paid_at < \(v_run\.period_month::timestamp AT TIME ZONE 'Asia\/Kolkata'\)/)
    assert.match(reverse, /v_reversed_at < v_payment\.paid_at/)
    for (const text of [pay, reverse]) assert.match(text, /clock_timestamp\(\) \+ interval '5 minutes'/)
  })

  it('numbers payments and reversals from separate counters', () => {
    assert.match(pay, /'PAY-' \|\| CASE WHEN v_seq < 1000000/)
    assert.match(reverse, /'REV-' \|\| CASE WHEN v_seq < 1000000/)
    assert.doesNotMatch(pay, /last_salary_reversal_seq/)
    assert.doesNotMatch(reverse, /last_salary_payment_seq/)
  })

  it('fingerprints every request field, with times that do not depend on the time zone', () => {
    for (const field of ['run_id', 'employee_id', 'amount', 'paid_at', 'method', 'transaction_ref']) {
      assert.ok(fingerprint(pay).includes(`'${field}'`), field)
    }
    for (const field of ['payment_id', 'amount', 'reason', 'reversed_at']) {
      assert.ok(fingerprint(reverse).includes(`'${field}'`), field)
    }
    assert.match(fingerprint(pay), /EXTRACT\(EPOCH FROM p_paid_at\)/)
    // The caller's value, not "now", so a retry without a date still matches.
    assert.match(fingerprint(reverse), /EXTRACT\(EPOCH FROM p_reversed_at\)/)
  })
})
