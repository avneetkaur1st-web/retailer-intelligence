// Business Operating Expenses service. Contract: migration 020_business_operating_expenses.sql.

import type {
  BillingFrequency,
  NextRecurringPrep,
  OperatingExpense,
  OperatingExpenseActivity,
  OperatingExpenseCategory,
  OperatingExpenseNature,
  OperatingExpensePayment,
  OperatingExpenseReversal,
  OperatingPaymentMethod,
} from '../types/operatingExpenses.ts'
import type { Paise } from '../types/sales.ts'
import type { StaffResult } from '../types/staff.ts'
import { paiseToDecimalString } from '../utils/money.ts'
import { mapStaffError, staffError } from '../utils/staffErrors.ts'
import { moment, money, oneOf, optionalMoment } from './staffRows.ts'
import {
  date,
  NOT_CONFIGURED,
  optionalText,
  readAll,
  text,
  type Row,
  type StaffClient,
} from './staffService.ts'

const LOAD_FAILED = 'Operating expenses could not be loaded. Check your connection and try again.'

/** The shared reader words a failed load for staff records; this page is about expenses. */
async function readExpenseRows<T>(...args: Parameters<typeof readAll<T>>): Promise<StaffResult<T[]>> {
  const result = await readAll<T>(...args)
  if (result.ok || result.error.kind !== 'unknown') return result
  return { ok: false, error: staffError('unknown', LOAD_FAILED) }
}

async function callOpxRpc<T>(
  client: StaffClient | null,
  name: string,
  args: Record<string, unknown>,
  map: (row: Row) => T,
  mode: 'read' | 'write' = 'write',
): Promise<StaffResult<T>> {
  if (!client) return { ok: false, error: NOT_CONFIGURED }
  try {
    const { data, error, status } = await client.rpc(name, args)
    if (error) return { ok: false, error: mapStaffError(error, status, mode) }
    return { ok: true, value: map((data ?? {}) as Row) }
  } catch (err: unknown) {
    return { ok: false, error: mapStaffError(err, 0, mode) }
  }
}

const CATEGORIES = [
  'electricity_utilities',
  'rent_internet',
  'water_maintenance',
  'appliance_equipment',
  'equipment_repair',
  'furniture_fixtures',
  'other',
] as const

const METHODS = ['cash', 'upi', 'bank_transfer', 'card', 'other'] as const

function seqNum(row: Row, key: string): number {
  const n = Number(row[key])
  if (!Number.isSafeInteger(n) || n < 0) throw new Error(`Invalid ${key}`)
  return n
}

function mapExpense(row: Row): Omit<
  OperatingExpense,
  | 'isVoided'
  | 'voidNumber'
  | 'voidedAt'
  | 'voidDate'
  | 'voidReason'
  | 'originalAccrualPaise'
  | 'voidAdjustmentPaise'
  | 'netAccrualPaise'
  | 'paidTotalPaise'
  | 'reversedTotalPaise'
  | 'netPaidPaise'
  | 'outstandingPaise'
  | 'paymentStatus'
> {
  return {
    id: text(row, 'id'),
    number: text(row, 'expense_number'),
    expenseDate: date(row, 'expense_date'),
    category: oneOf(row, 'category', CATEGORIES),
    nature: oneOf(row, 'expense_nature', ['operating', 'capital']),
    description: optionalText(row, 'description'),
    vendorName: optionalText(row, 'vendor_name'),
    amountPaise: money(row, 'amount'),
    receiptRef: optionalText(row, 'receipt_ref'),
    notes: optionalText(row, 'notes'),
    isRecurring: Boolean(row.is_recurring),
    recurringSeriesId: optionalText(row, 'recurring_series_id'),
    billingFrequency:
      row.billing_frequency === null
        ? null
        : oneOf(row, 'billing_frequency', ['monthly', 'quarterly', 'yearly'] as const),
    billingPeriod: row.billing_period === null ? null : date(row, 'billing_period'),
    ledgerSeq: seqNum(row, 'ledger_seq'),
  }
}

/** Fetch all business operating expenses with computed balances, newest first. */
export async function fetchOperatingExpenses(
  client: StaffClient | null,
  businessId: string,
): Promise<StaffResult<OperatingExpense[]>> {
  if (!client) return { ok: false, error: NOT_CONFIGURED }
  const [expenses, balances] = await Promise.all([
    readExpenseRows(
      (from, to) =>
        client
          .from('business_operating_expenses')
          .select(
            'id, expense_number, expense_date, category, expense_nature, description, vendor_name, amount, receipt_ref, notes, is_recurring, recurring_series_id, billing_frequency, billing_period, ledger_seq',
            { count: 'exact' },
          )
          .eq('business_id', businessId)
          .order('expense_seq', { ascending: true })
          .range(from, to),
      mapExpense,
    ),
    readExpenseRows(
      (from, to) =>
        client
          .from('v_operating_expense_balances')
          .select(
            'operating_expense_id, is_voided, void_number, voided_at, void_date, void_reason, original_accrual_amount, void_adjustment_amount, net_accrual_amount, paid_total, reversed_total, net_paid, outstanding, payment_status',
            { count: 'exact' },
          )
          .eq('business_id', businessId)
          .order('operating_expense_id', { ascending: true })
          .range(from, to),
      (row) => {
        const status = oneOf(row, 'payment_status', ['pending', 'partially_paid', 'paid', 'voided', 'invalid_balance'])
        if (status === 'invalid_balance') throw new Error('Invalid expense balance')
        return {
          id: text(row, 'operating_expense_id'),
          isVoided: Boolean(row.is_voided),
          voidNumber: optionalText(row, 'void_number'),
          voidedAt: optionalMoment(row, 'voided_at'),
          voidDate: row.void_date === null ? null : date(row, 'void_date'),
          voidReason: optionalText(row, 'void_reason'),
          originalAccrualPaise: money(row, 'original_accrual_amount'),
          voidAdjustmentPaise: BigInt(Math.round(Number(row.void_adjustment_amount) * 100)),
          netAccrualPaise: money(row, 'net_accrual_amount'),
          paidTotalPaise: money(row, 'paid_total'),
          reversedTotalPaise: money(row, 'reversed_total'),
          netPaidPaise: money(row, 'net_paid'),
          outstandingPaise: money(row, 'outstanding'),
          paymentStatus: status,
        }
      },
    ),
  ])
  if (!expenses.ok) return expenses
  if (!balances.ok) return balances

  const balanceMap = new Map(balances.value.map((b) => [b.id, b]))
  const joined: OperatingExpense[] = []
  for (const exp of expenses.value) {
    const bal = balanceMap.get(exp.id)
    if (!bal) {
      return { ok: false, error: staffError('unknown', 'Expenses changed while loading. Please refresh.') }
    }
    joined.push({ ...exp, ...bal })
  }
  return { ok: true, value: joined.reverse() }
}

/** Fetch payment and reversal history for one operating expense. */
export async function fetchOperatingExpenseActivity(
  client: StaffClient | null,
  businessId: string,
  expenseId: string,
): Promise<StaffResult<OperatingExpenseActivity>> {
  if (!client) return { ok: false, error: NOT_CONFIGURED }
  const paymentsRes = await readExpenseRows(
    (from, to) =>
      client
        .from('operating_expense_payments')
        .select(
          'id, payment_number, operating_expense_id, amount, paid_at, method, transaction_ref, ledger_seq',
          { count: 'exact' },
        )
        .eq('business_id', businessId)
        .eq('operating_expense_id', expenseId)
        .order('payment_seq', { ascending: true })
        .range(from, to),
    (row): OperatingExpensePayment => ({
      id: text(row, 'id'),
      number: text(row, 'payment_number'),
      expenseId: text(row, 'operating_expense_id'),
      amountPaise: money(row, 'amount'),
      paidAt: moment(row, 'paid_at'),
      method: oneOf(row, 'method', METHODS),
      transactionRef: optionalText(row, 'transaction_ref'),
      ledgerSeq: seqNum(row, 'ledger_seq'),
    }),
  )
  if (!paymentsRes.ok) return paymentsRes
  const paymentIds = paymentsRes.value.map((p) => p.id)
  if (paymentIds.length === 0) return { ok: true, value: { payments: [], reversals: [] } }

  const reversalsRes = await readExpenseRows(
    (from, to) =>
      client
        .from('operating_expense_payment_reversals')
        .select(
          'id, reversal_number, operating_expense_payment_id, amount, reversed_at, reason, ledger_seq',
          { count: 'exact' },
        )
        .eq('business_id', businessId)
        .in('operating_expense_payment_id', paymentIds)
        .order('reversal_seq', { ascending: true })
        .range(from, to),
    (row): OperatingExpenseReversal => ({
      id: text(row, 'id'),
      number: text(row, 'reversal_number'),
      paymentId: text(row, 'operating_expense_payment_id'),
      amountPaise: money(row, 'amount'),
      reversedAt: moment(row, 'reversed_at'),
      reason: text(row, 'reason'),
      ledgerSeq: seqNum(row, 'ledger_seq'),
    }),
  )
  if (!reversalsRes.ok) return reversalsRes
  return { ok: true, value: { payments: paymentsRes.value, reversals: reversalsRes.value } }
}

export interface RecordOperatingExpenseInput {
  readonly businessId: string
  readonly idempotencyKey: string
  readonly expenseDate: string
  readonly category: OperatingExpenseCategory
  readonly amountPaise: Paise
  readonly nature?: OperatingExpenseNature
  readonly description?: string | null
  readonly vendorName?: string | null
  readonly receiptRef?: string | null
  readonly notes?: string | null
  readonly isRecurring?: boolean
  readonly billingFrequency?: BillingFrequency | null
  readonly billingPeriod?: string | null
  readonly recurringSeriesId?: string | null
  readonly initialPaymentPaise?: Paise | null
  readonly paidAt?: string | null
  readonly paymentMethod?: OperatingPaymentMethod | null
  readonly transactionRef?: string | null
}

export async function recordOperatingExpense(
  client: StaffClient | null,
  input: RecordOperatingExpenseInput,
): Promise<StaffResult<{ readonly expenseId: string; readonly expenseNumber: string; readonly replayed: boolean }>> {
  return callOpxRpc(
    client,
    'record_operating_expense',
    {
      p_business_id: input.businessId,
      p_idempotency_key: input.idempotencyKey,
      p_expense_date: input.expenseDate,
      p_category: input.category,
      p_amount: paiseToDecimalString(input.amountPaise),
      p_expense_nature: input.nature ?? null,
      p_description: input.description ?? null,
      p_vendor_name: input.vendorName ?? null,
      p_receipt_ref: input.receiptRef ?? null,
      p_notes: input.notes ?? null,
      p_is_recurring: input.isRecurring ?? false,
      p_billing_frequency: input.billingFrequency ?? null,
      p_billing_period: input.billingPeriod ?? null,
      p_recurring_series_id: input.recurringSeriesId ?? null,
      p_initial_payment_amount:
        input.initialPaymentPaise != null ? paiseToDecimalString(input.initialPaymentPaise) : null,
      p_paid_at: input.paidAt ?? null,
      p_payment_method: input.paymentMethod ?? null,
      p_transaction_ref: input.transactionRef ?? null,
    },
    (row) => ({
      expenseId: text(row, 'expense_id'),
      expenseNumber: text(row, 'expense_number'),
      replayed: Boolean(row.replayed),
    }),
  )
}

export async function recordOperatingExpensePayment(
  client: StaffClient | null,
  input: {
    readonly expenseId: string
    readonly idempotencyKey: string
    readonly amountPaise: Paise
    readonly paidAt: string
    readonly method: OperatingPaymentMethod
    readonly transactionRef?: string | null
  },
): Promise<StaffResult<{ readonly paymentId: string; readonly paymentNumber: string; readonly replayed: boolean }>> {
  return callOpxRpc(
    client,
    'record_operating_expense_payment',
    {
      p_expense_id: input.expenseId,
      p_idempotency_key: input.idempotencyKey,
      p_amount: paiseToDecimalString(input.amountPaise),
      p_paid_at: input.paidAt,
      p_method: input.method,
      p_transaction_ref: input.transactionRef ?? null,
    },
    (row) => ({
      paymentId: text(row, 'payment_id'),
      paymentNumber: text(row, 'payment_number'),
      replayed: Boolean(row.replayed),
    }),
  )
}

export async function reverseOperatingExpensePayment(
  client: StaffClient | null,
  input: {
    readonly paymentId: string
    readonly idempotencyKey: string
    readonly amountPaise: Paise
    readonly reason: string
    readonly reversedAt?: string
  },
): Promise<StaffResult<{ readonly reversalId: string; readonly reversalNumber: string; readonly replayed: boolean }>> {
  return callOpxRpc(
    client,
    'reverse_operating_expense_payment',
    {
      p_payment_id: input.paymentId,
      p_idempotency_key: input.idempotencyKey,
      p_amount: paiseToDecimalString(input.amountPaise),
      p_reason: input.reason,
      ...(input.reversedAt ? { p_reversed_at: input.reversedAt } : {}),
    },
    (row) => ({
      reversalId: text(row, 'reversal_id'),
      reversalNumber: text(row, 'reversal_number'),
      replayed: Boolean(row.replayed),
    }),
  )
}

export async function voidOperatingExpense(
  client: StaffClient | null,
  expenseId: string,
  reason: string,
): Promise<StaffResult<{ readonly voidNumber: string; readonly replayed: boolean }>> {
  return callOpxRpc(
    client,
    'void_operating_expense',
    { p_expense_id: expenseId, p_reason: reason },
    (row) => ({
      voidNumber: text(row, 'void_number'),
      replayed: Boolean(row.replayed),
    }),
  )
}

export async function prepareNextRecurringOperatingExpense(
  client: StaffClient | null,
  expenseId: string,
): Promise<StaffResult<NextRecurringPrep>> {
  return callOpxRpc(
    client,
    'prepare_next_recurring_operating_expense',
    { p_expense_id: expenseId },
    (row) => ({
      businessId: text(row, 'business_id'),
      category: oneOf(row, 'category', CATEGORIES),
      nature: oneOf(row, 'expense_nature', ['operating', 'capital'] as const),
      description: optionalText(row, 'description'),
      vendorName: optionalText(row, 'vendor_name'),
      amountPaise: money(row, 'amount'),
      recurringSeriesId: text(row, 'recurring_series_id'),
      billingFrequency: oneOf(row, 'billing_frequency', ['monthly', 'quarterly', 'yearly'] as const),
      nextBillingPeriod: date(row, 'next_billing_period'),
      alreadyRecorded: Boolean(row.already_recorded),
    }),
    'read',
  )
}
