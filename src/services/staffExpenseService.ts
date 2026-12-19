// Staff expenses, refunds, claims and reimbursements. Contract: migration 010.

import type { StaffResult } from '../types/staff.ts'
import type { ExpenseActivity, ExpenseFunding, StaffExpense } from '../types/staffExpenses.ts'
import { paiseToDecimalString } from '../utils/money.ts'
import { staffError } from '../utils/staffErrors.ts'
import { fetchReversals, reversalArguments, type ReversalPayload } from './staffPayrollService.ts'
import { moment, money, oneOf, optionalMoment, signedMoney } from './staffRows.ts'
import {
  callStaffFunction,
  date,
  NOT_CONFIGURED,
  optionalText,
  readAll,
  text,
  type Row,
  type StaffClient,
} from './staffService.ts'

type ExpenseRow = Omit<StaffExpense, 'refundedPaise' | 'reimbursedPaise' | 'owedPaise'>

function mapExpense(row: Row): ExpenseRow {
  return {
    id: text(row, 'id'),
    number: text(row, 'expense_number'),
    employeeId: optionalText(row, 'employee_id'),
    category: text(row, 'category'),
    description: optionalText(row, 'description'),
    receiptRef: optionalText(row, 'receipt_ref'),
    funding: oneOf(row, 'funding', ['business_paid', 'employee_paid_reimbursable']),
    amountPaise: money(row, 'amount'),
    approvedPaise: row.approved_amount === null ? null : money(row, 'approved_amount'),
    expenseDate: date(row, 'recognition_date'),
    businessPaidAt: optionalMoment(row, 'business_paid_at'),
    businessMethod: optionalText(row, 'business_payment_method'),
    approvalStatus: oneOf(row, 'approval_status', ['not_required', 'pending', 'approved', 'rejected', 'withdrawn']),
    decisionNote: optionalText(row, 'decision_note'),
    isVoided: row.voided_at !== null,
    voidReason: optionalText(row, 'void_reason'),
  }
}

/** Newest first. */
export async function fetchStaffExpenses(
  client: StaffClient | null,
  businessId: string,
): Promise<StaffResult<StaffExpense[]>> {
  if (!client) return { ok: false, error: NOT_CONFIGURED }
  const [expenses, balances] = await Promise.all([
    readAll(
      (from, to) =>
        client
          .from('staff_expenses')
          .select(
            'id, expense_number, employee_id, category, description, receipt_ref, funding, amount, approved_amount, recognition_date, business_paid_at, business_payment_method, approval_status, decision_note, voided_at, void_reason',
          )
          .eq('business_id', businessId)
          .order('expense_seq', { ascending: true })
          .range(from, to),
      mapExpense,
    ),
    readAll(
      (from, to) =>
        client
          .from('v_staff_expense_balances')
          .select('staff_expense_id, refunded_total, net_reimbursed, reimbursement_outstanding')
          .eq('business_id', businessId)
          .order('staff_expense_id', { ascending: true })
          .range(from, to),
      (row) => ({
        id: text(row, 'staff_expense_id'),
        refundedPaise: money(row, 'refunded_total'),
        reimbursedPaise: signedMoney(row, 'net_reimbursed'),
        owedPaise: signedMoney(row, 'reimbursement_outstanding'),
      }),
    ),
  ])
  if (!expenses.ok) return expenses
  if (!balances.ok) return balances

  const balanceOf = new Map(balances.value.map((b) => [b.id, b]))
  const joined: StaffExpense[] = []
  for (const expense of expenses.value) {
    const balance = balanceOf.get(expense.id)
    if (balance === undefined) {
      return { ok: false, error: staffError('unknown', 'Expenses changed while they were loading. Try again.') }
    }
    joined.push({ ...expense, ...balance })
  }
  return { ok: true, value: joined.reverse() }
}

export async function fetchExpenseActivity(
  client: StaffClient | null,
  businessId: string,
  expenseId: string,
): Promise<StaffResult<ExpenseActivity>> {
  if (!client) return { ok: false, error: NOT_CONFIGURED }
  const ofExpense = <T>(table: string, columns: string, orderBy: string, map: (row: Row) => T) =>
    readAll(
      (from, to) =>
        client
          .from(table)
          .select(columns)
          .eq('business_id', businessId)
          .eq('staff_expense_id', expenseId)
          .order(orderBy, { ascending: true })
          .range(from, to),
      map,
    )
  const [refunds, payments] = await Promise.all([
    ofExpense(
      'business_expense_refunds',
      'id, refund_number, amount, refunded_at, method, transaction_ref, reason, voided_at, void_reason',
      'refund_seq',
      (row) => ({
        id: text(row, 'id'),
        number: text(row, 'refund_number'),
        amountPaise: money(row, 'amount'),
        refundedAt: moment(row, 'refunded_at'),
        method: text(row, 'method'),
        reference: optionalText(row, 'transaction_ref'),
        reason: optionalText(row, 'reason'),
        isVoided: row.voided_at !== null,
        voidReason: optionalText(row, 'void_reason'),
      }),
    ),
    ofExpense(
      'reimbursement_payments',
      'id, reimbursement_number, amount, paid_at, method, transaction_ref',
      'reimbursement_seq',
      (row) => ({
        id: text(row, 'id'),
        number: text(row, 'reimbursement_number'),
        amountPaise: money(row, 'amount'),
        paidAt: moment(row, 'paid_at'),
        method: text(row, 'method'),
        reference: optionalText(row, 'transaction_ref'),
      }),
    ),
  ])
  if (!refunds.ok) return refunds
  if (!payments.ok) return payments
  const reversals = await fetchReversals(
    client, businessId, 'reimbursement_payment_reversals', 'reimbursement_payment_id', payments.value.map((p) => p.id),
  )
  if (!reversals.ok) return reversals
  return { ok: true, value: { refunds: refunds.value, payments: payments.value, reversals: reversals.value } }
}

export interface ExpensePayload {
  readonly funding: ExpenseFunding
  readonly employeeId: string | null
  readonly category: string
  readonly description: string | null
  readonly amountPaise: bigint
  readonly expenseDate: string
  readonly businessPaidAt: string | null
  readonly businessMethod: string | null
  readonly receiptRef: string | null
}

export function recordStaffExpense(
  client: StaffClient | null,
  params: { readonly businessId: string; readonly idempotencyKey: string; readonly expense: ExpensePayload },
) {
  const { expense } = params
  return callStaffFunction(
    client,
    'record_staff_expense',
    {
      p_business_id: params.businessId,
      p_idempotency_key: params.idempotencyKey,
      p_employee_id: expense.employeeId,
      p_category: expense.category,
      p_description: expense.description,
      p_amount: paiseToDecimalString(expense.amountPaise),
      p_recognition_date: expense.expenseDate,
      p_funding: expense.funding,
      p_business_paid_at: expense.businessPaidAt,
      p_business_payment_method: expense.businessMethod,
      p_receipt_ref: expense.receiptRef,
    },
    'expense_id',
    { funding: expense.funding },
  )
}

const onExpense = (client: StaffClient | null, name: string, expenseId: string, args: Row) =>
  callStaffFunction(client, name, { p_expense_id: expenseId, ...args }, 'expense_id', { expense_id: expenseId })

export function decideClaim(
  client: StaffClient | null,
  params: { readonly expenseId: string; readonly approvedPaise: bigint | null; readonly note: string | null },
) {
  return onExpense(client, 'decide_reimbursement_claim', params.expenseId, {
    p_decision: params.approvedPaise === null ? 'rejected' : 'approved',
    p_approved_amount: params.approvedPaise === null ? null : paiseToDecimalString(params.approvedPaise),
    p_note: params.note,
  })
}

export const withdrawClaim = (client: StaffClient | null, expenseId: string, reason: string) =>
  onExpense(client, 'withdraw_reimbursement_claim', expenseId, { p_reason: reason })

export const voidStaffExpense = (client: StaffClient | null, expenseId: string, reason: string) =>
  onExpense(client, 'void_staff_expense', expenseId, { p_reason: reason })

export function recordExpenseRefund(
  client: StaffClient | null,
  params: {
    readonly expenseId: string
    readonly idempotencyKey: string
    readonly amountPaise: bigint
    readonly refundedAt: string
    readonly method: string
    readonly reason: string
    readonly reference: string | null
  },
) {
  return callStaffFunction(
    client,
    'record_business_expense_refund',
    {
      p_expense_id: params.expenseId,
      p_idempotency_key: params.idempotencyKey,
      p_amount: paiseToDecimalString(params.amountPaise),
      p_refunded_at: params.refundedAt,
      p_method: params.method,
      p_reason: params.reason,
      p_transaction_ref: params.reference,
    },
    'refund_id',
  )
}

export const voidExpenseRefund = (client: StaffClient | null, refundId: string, reason: string) =>
  callStaffFunction(
    client, 'void_business_expense_refund', { p_refund_id: refundId, p_reason: reason }, 'refund_id', { refund_id: refundId },
  )

export function recordReimbursement(
  client: StaffClient | null,
  params: {
    readonly expenseId: string
    readonly idempotencyKey: string
    readonly amountPaise: bigint
    readonly paidAt: string
    readonly method: string
    readonly reference: string | null
  },
) {
  return callStaffFunction(
    client,
    'record_reimbursement_payment',
    {
      p_expense_id: params.expenseId,
      p_idempotency_key: params.idempotencyKey,
      p_amount: paiseToDecimalString(params.amountPaise),
      p_paid_at: params.paidAt,
      p_method: params.method,
      p_transaction_ref: params.reference,
    },
    'payment_id',
  )
}

export function reverseReimbursement(client: StaffClient | null, params: ReversalPayload) {
  return callStaffFunction(client, 'reverse_reimbursement_payment', reversalArguments(params), 'reversal_id', {
    payment_id: params.paymentId,
  })
}
