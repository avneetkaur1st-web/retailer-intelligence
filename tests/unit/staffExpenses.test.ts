// Checks migration 010 (staff expenses, refunds, claims and reimbursements) as
// text. Nothing here runs SQL: runtime behaviour is covered by
// supabase/tests/stage10/tests/I01-I06.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'

const sql = readFileSync(
  new URL('../../supabase/migrations/010_stage10_staff_expenses.sql', import.meta.url),
  'utf8',
)
const code = sql.replace(/--.*/g, '')

const PRIVATE = ['_stage10_lock_staff_expense', '_stage10_staff_expense_result']
const PUBLIC = {
  record_staff_expense: [
    'p_business_id', 'p_idempotency_key', 'p_employee_id', 'p_category', 'p_description', 'p_amount',
    'p_recognition_date', 'p_funding', 'p_business_paid_at', 'p_business_payment_method', 'p_receipt_ref',
  ],
  decide_reimbursement_claim: ['p_expense_id', 'p_decision', 'p_approved_amount', 'p_note'],
  withdraw_reimbursement_claim: ['p_expense_id', 'p_reason'],
  void_staff_expense: ['p_expense_id', 'p_reason'],
  record_business_expense_refund: [
    'p_expense_id', 'p_idempotency_key', 'p_amount', 'p_refunded_at', 'p_method', 'p_reason', 'p_transaction_ref',
  ],
  void_business_expense_refund: ['p_refund_id', 'p_reason'],
  record_reimbursement_payment: [
    'p_expense_id', 'p_idempotency_key', 'p_amount', 'p_paid_at', 'p_method', 'p_transaction_ref',
  ],
  reverse_reimbursement_payment: ['p_payment_id', 'p_idempotency_key', 'p_amount', 'p_reason', 'p_reversed_at'],
}

const functions = new Map(
  [...code.matchAll(/CREATE FUNCTION public\.(\w+)\(([\s\S]*?)\)\nRETURNS ([\s\S]*?)AS \$fn\$([\s\S]*?)\$fn\$;/g)].map(
    ([, name, args, attributes, body]) => [name, { args: args.match(/p_\w+/g), attributes, body }],
  ),
)
const body = (name: string) => functions.get(name)?.body ?? assert.fail(`${name} is missing`)
const record = body('record_staff_expense')
const decide = body('decide_reimbursement_claim')
const withdraw = body('withdraw_reimbursement_claim')
const voidExpense = body('void_staff_expense')
const refund = body('record_business_expense_refund')
const voidRefund = body('void_business_expense_refund')
const pay = body('record_reimbursement_payment')
const reverse = body('reverse_reimbursement_payment')
const inOrder = (text: string, parts: string[]) => {
  let from = -1
  for (const part of parts) {
    const at = text.indexOf(part, from + 1)
    assert.ok(at > from, `"${part}" is missing or out of order`)
    from = at
  }
}

describe('staff expense functions: security', () => {
  it('hardens every function and grants only the eight public ones, to signed-in users', () => {
    assert.deepEqual([...functions.keys()], [...PRIVATE, ...Object.keys(PUBLIC)])
    for (const [name, { attributes }] of functions) {
      assert.match(attributes, /SECURITY DEFINER\nSET search_path = ''\nSET lock_timeout = '5s'/, name)
      assert.match(code, new RegExp(`ALTER FUNCTION public\\.${name}\\([^)]*\\) OWNER TO postgres;`))
      assert.match(
        code,
        new RegExp(`REVOKE ALL ON FUNCTION public\\.${name}\\([^)]*\\)\\s+FROM PUBLIC, anon, authenticated, service_role;`),
      )
    }
    for (const [name, args] of Object.entries(PUBLIC)) {
      assert.deepEqual(functions.get(name)?.args, args, name)
      assert.match(code, new RegExp(`GRANT EXECUTE ON FUNCTION public\\.${name}\\([^)]*\\) TO authenticated;`))
    }
    assert.equal(code.match(/^GRANT /gm)?.length, 8)
  })

  it('changes one table, by one optional column, and stays out of salaries and payroll', () => {
    assert.doesNotMatch(code, /CREATE (TABLE|VIEW|INDEX|POLICY|TRIGGER)|DROP |TRUNCATE/)
    assert.equal(code.match(/ALTER TABLE/g)?.length, 1)
    assert.match(code, /ALTER TABLE public\.staff_expenses\s+ADD COLUMN receipt_ref text,/)
    assert.doesNotMatch(code, /salary_|payroll_|last_salary/)
    assert.doesNotMatch(code, /DELETE FROM/)
    const written = [...code.matchAll(/(?:INSERT INTO|UPDATE) public\.(\w+)/g)].map((m) => m[1])
    assert.deepEqual([...new Set(written)].sort(), [
      'business_expense_refunds', 'reimbursement_payment_reversals', 'reimbursement_payments', 'staff_expenses',
    ])
    assert.doesNotMatch(code, /UPDATE public\.reimbursement_/)
  })

  // Requests for one business queue on the counters row that _stage10_begin
  // locks, so each reads the balance the other one left.
  it('takes every lock before it reads a balance, and checks limits before it writes', () => {
    inOrder(record, ['_stage10_begin(', '_stage10_lock_employee(', '_stage10_idempotency_check(', "'EXP'", 'INSERT INTO public.staff_expenses'])
    for (const text of [decide, withdraw]) {
      inOrder(text, ['_stage10_begin(', '_stage10_lock_employee(', '_stage10_lock_staff_expense(', "'state_conflict'", '_stage10_next_ledger_seq(', 'UPDATE public.staff_expenses'])
    }
    inOrder(voidExpense, ['_stage10_begin(', '_stage10_lock_staff_expense(', 'public.v_staff_expense_balances', "'has_unreversed_payments'", '_stage10_next_ledger_seq(', 'UPDATE public.staff_expenses'])
    inOrder(refund, ['_stage10_begin(', '_stage10_lock_staff_expense(', '_stage10_idempotency_check(', 'public.v_staff_expense_balances', "'exceeds_outstanding'", "'ERF'", 'INSERT INTO public.business_expense_refunds'])
    inOrder(voidRefund, ['_stage10_begin(', '_stage10_lock_staff_expense(', 'FOR UPDATE', 'UPDATE public.business_expense_refunds'])
    inOrder(pay, ['_stage10_begin(', '_stage10_lock_employee(', '_stage10_lock_staff_expense(', '_stage10_idempotency_check(', 'public.v_staff_expense_balances', "'exceeds_outstanding'", "'RMB'", 'INSERT INTO public.reimbursement_payments'])
    inOrder(reverse, ['_stage10_begin(', '_stage10_lock_employee(', '_stage10_lock_staff_expense(', 'FOR UPDATE', '_stage10_idempotency_check(', 'sum(v.amount)', "'exceeds_outstanding'", "'RRV'", 'INSERT INTO public.reimbursement_payment_reversals'])
    for (const name of Object.keys(PUBLIC)) {
      const text = body(name)
      assert.doesNotMatch(text.slice(0, text.indexOf('_stage10_begin(')), /FROM public\.v_staff_expense_balances|sum\(/, name)
      assert.equal(text.match(/_stage10_next_ledger_seq\(/g)?.length, 1, name)
    }
  })
})

describe('staff expense functions: rules', () => {
  it('keeps business-paid expenses and claims apart', () => {
    assert.match(record, /p_employee_id IS NULL OR p_business_paid_at IS NOT NULL OR p_business_payment_method IS NOT NULL/)
    assert.match(record, /CASE WHEN p_funding = 'business_paid' THEN 'not_required' ELSE 'pending' END/)
    for (const text of [decide, withdraw]) assert.match(text, /v_expense\.funding <> 'employee_paid_reimbursable'/)
    assert.match(refund, /v_expense\.funding <> 'business_paid' OR v_expense\.voided_at IS NOT NULL/)
    assert.match(pay, /v_expense\.approval_status <> 'approved' OR v_expense\.voided_at IS NOT NULL/)
  })

  it('limits approvals, refunds, payments and reversals', () => {
    assert.match(decide, /p_approved_amount > v_expense\.amount/)
    assert.match(refund, /p_amount > v_expense\.amount - v_balance\.refunded_total/)
    assert.match(pay, /p_amount > v_balance\.reimbursement_outstanding/)
    assert.match(reverse, /p_amount > v_payment\.amount - v_reversed/)
    assert.match(reverse, /WHERE v\.reimbursement_payment_id = p_payment_id AND v\.business_id = v_business_id/)
  })

  it('needs a reason for every withdrawal, void, refund and reversal', () => {
    for (const text of [withdraw, voidExpense, refund, voidRefund, reverse]) {
      assert.match(text, /char_length\(v_reason\) NOT BETWEEN 1 AND 300/)
    }
  })

  it('uses India dates for expenses and allows times at most 5 minutes ahead', () => {
    assert.match(record, /p_recognition_date > \(pg_catalog\.clock_timestamp\(\) AT TIME ZONE 'Asia\/Kolkata'\)::date/)
    for (const text of [record, refund, pay, reverse]) assert.match(text, /clock_timestamp\(\) \+ interval '5 minutes'/)
  })

  it('fingerprints every request field', () => {
    const fields: [string, string[]][] = [
      [record, ['business_id', 'employee_id', 'category', 'description', 'receipt_ref', 'amount', 'recognition_date', 'funding', 'business_paid_at', 'business_payment_method']],
      [refund, ['expense_id', 'amount', 'refunded_at', 'method', 'reason', 'transaction_ref']],
      [pay, ['expense_id', 'amount', 'paid_at', 'method', 'transaction_ref']],
      [reverse, ['payment_id', 'amount', 'reason', 'reversed_at']],
    ]
    for (const [text, names] of fields) {
      const print = text.slice(text.indexOf('jsonb_build_object('), text.indexOf(")::text, 'UTF8'"))
      assert.deepEqual([...print.matchAll(/^ +'(\w+)',/gm)].map((m) => m[1]), ['operation', ...names])
    }
    // The caller's value, not "now", so a retry without a date still matches.
    assert.match(reverse, /'reversed_at', EXTRACT\(EPOCH FROM p_reversed_at\)/)
  })
})
