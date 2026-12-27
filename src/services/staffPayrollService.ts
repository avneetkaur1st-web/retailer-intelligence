// Payroll and salary payments. Contract: migrations 008 and 009. Every figure
// is calculated by the database; this file only reads and requests.

import type { StaffResult } from '../types/staff.ts'
import type {
  PaymentReversal,
  PayrollOverview,
  PayrollRun,
  PayrollRunDetails,
  SalaryBalance,
  SalaryPayment,
} from '../types/staffPayroll.ts'
import { paiseToDecimalString } from '../utils/money.ts'
import { mapStaffError, staffError } from '../utils/staffErrors.ts'
import { moment, money, oneOf, seq, signedMoney } from './staffRows.ts'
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

const RUN_COLUMNS =
  'id, period_month, status, fingerprint, employee_count, total_base, total_deductions, total_net_payable'
const BALANCE_COLUMNS =
  'payroll_run_id, employee_id, net_payable, adjustments_total, entitlement, net_paid, outstanding, payment_status'
const IDS_PER_QUERY = 50

function mapRun(row: Row): PayrollRun {
  return {
    id: text(row, 'id'),
    month: date(row, 'period_month'),
    status: oneOf(row, 'status', ['draft', 'finalized']),
    fingerprint: text(row, 'fingerprint'),
    employeeCount: seq(row, 'employee_count'),
    totalBasePaise: money(row, 'total_base'),
    totalDeductionsPaise: money(row, 'total_deductions'),
    totalNetPaise: money(row, 'total_net_payable'),
  }
}

function mapBalance(row: Row): SalaryBalance {
  return {
    runId: text(row, 'payroll_run_id'),
    employeeId: text(row, 'employee_id'),
    netPaise: money(row, 'net_payable'),
    adjustmentsPaise: signedMoney(row, 'adjustments_total'),
    entitlementPaise: signedMoney(row, 'entitlement'),
    paidPaise: signedMoney(row, 'net_paid'),
    owedPaise: signedMoney(row, 'outstanding'),
    status: oneOf(row, 'payment_status', ['invalid_balance', 'not_payable', 'unpaid', 'partially_paid', 'paid']),
  }
}

export async function fetchPayrollOverview(
  client: StaffClient | null,
  businessId: string,
): Promise<StaffResult<PayrollOverview>> {
  if (!client) return { ok: false, error: NOT_CONFIGURED }
  const [runs, balances] = await Promise.all([
    readAll(
      (from, to) =>
        client
          .from('payroll_runs')
          .select(RUN_COLUMNS)
          .eq('business_id', businessId)
          .order('period_month', { ascending: false })
          .range(from, to),
      mapRun,
    ),
    readAll(
      (from, to) =>
        client
          .from('v_payroll_employee_balances')
          .select(BALANCE_COLUMNS)
          .eq('business_id', businessId)
          .order('payroll_run_id', { ascending: true })
          .order('employee_id', { ascending: true })
          .range(from, to),
      mapBalance,
    ),
  ])
  if (!runs.ok) return runs
  if (!balances.ok) return balances
  return { ok: true, value: { runs: runs.value, balances: balances.value } }
}

/** Reads the reversals of some payments, a limited number of ids at a time. */
export async function fetchReversals(
  client: StaffClient,
  businessId: string,
  table: 'salary_payment_reversals' | 'reimbursement_payment_reversals',
  paymentKey: 'salary_payment_id' | 'reimbursement_payment_id',
  paymentIds: readonly string[],
): Promise<StaffResult<PaymentReversal[]>> {
  const batches = Array.from({ length: Math.ceil(paymentIds.length / IDS_PER_QUERY) }, (_, i) =>
    paymentIds.slice(i * IDS_PER_QUERY, (i + 1) * IDS_PER_QUERY))
  const results = await Promise.all(
    batches.map((ids) =>
      readAll(
        (from, to) =>
          client
            .from(table)
            .select(`id, reversal_number, ${paymentKey}, amount, reversed_at, reason`)
            .eq('business_id', businessId)
            .in(paymentKey, ids)
            .order('id', { ascending: true })
            .range(from, to),
        (row) => ({
          id: text(row, 'id'),
          number: text(row, 'reversal_number'),
          paymentId: text(row, paymentKey),
          amountPaise: money(row, 'amount'),
          reversedAt: moment(row, 'reversed_at'),
          reason: optionalText(row, 'reason'),
        }),
      ),
    ),
  )
  const all: PaymentReversal[] = []
  for (const result of results) {
    if (!result.ok) return result
    all.push(...result.value)
  }
  return { ok: true, value: all }
}

export async function fetchPayrollRun(
  client: StaffClient | null,
  businessId: string,
  runId: string,
): Promise<StaffResult<PayrollRunDetails>> {
  if (!client) return { ok: false, error: NOT_CONFIGURED }
  const ofRun = <T>(table: string, columns: string, orderBy: string, map: (row: Row) => T, runKey = 'payroll_run_id') =>
    readAll(
      (from, to) =>
        client
          .from(table)
          .select(columns)
          .eq('business_id', businessId)
          .eq(runKey, runId)
          .order(orderBy, { ascending: true })
          .range(from, to),
      map,
    )

  const [runs, lines, balances, adjustments, payments] = await Promise.all([
    ofRun('payroll_runs', RUN_COLUMNS, 'id', mapRun, 'id'),
    ofRun(
      'payroll_lines',
      'employee_id, employee_code_snapshot, employee_name_snapshot, designation_snapshot, eligible_days, days_in_month, absent_unpaid_days, base_amount, attendance_deduction, net_payable',
      'employee_code_snapshot',
      (row) => ({
        employeeId: text(row, 'employee_id'),
        employeeCode: text(row, 'employee_code_snapshot'),
        employeeName: text(row, 'employee_name_snapshot'),
        designation: text(row, 'designation_snapshot'),
        eligibleDays: seq(row, 'eligible_days'),
        daysInMonth: seq(row, 'days_in_month'),
        absentDays: seq(row, 'absent_unpaid_days'),
        basePaise: money(row, 'base_amount'),
        deductionPaise: money(row, 'attendance_deduction'),
        netPaise: money(row, 'net_payable'),
      }),
    ),
    ofRun('v_payroll_employee_balances', BALANCE_COLUMNS, 'employee_id', mapBalance),
    ofRun('payroll_adjustments', 'id, employee_id, amount, recognized_on, reason', 'ledger_seq', (row) => ({
      id: text(row, 'id'),
      employeeId: text(row, 'employee_id'),
      amountPaise: signedMoney(row, 'amount'),
      recognizedOn: date(row, 'recognized_on'),
      reason: optionalText(row, 'reason'),
    })),
    ofRun(
      'salary_payments',
      'id, payment_number, employee_id, amount, paid_at, method, transaction_ref',
      'payment_seq',
      (row): SalaryPayment => ({
        id: text(row, 'id'),
        number: text(row, 'payment_number'),
        employeeId: text(row, 'employee_id'),
        amountPaise: money(row, 'amount'),
        paidAt: moment(row, 'paid_at'),
        method: text(row, 'method'),
        reference: optionalText(row, 'transaction_ref'),
      }),
    ),
  ])
  if (!runs.ok) return runs
  if (!lines.ok) return lines
  if (!balances.ok) return balances
  if (!adjustments.ok) return adjustments
  if (!payments.ok) return payments
  const reversals = await fetchReversals(
    client, businessId, 'salary_payment_reversals', 'salary_payment_id', payments.value.map((p) => p.id),
  )
  if (!reversals.ok) return reversals

  const run = runs.value[0]
  if (run === undefined) {
    return { ok: false, error: staffError('state_conflict', 'This payroll no longer exists. Refresh the page.') }
  }
  // The owner finalizes what is on screen, so it must be one calculation.
  const net = lines.value.reduce((total, line) => total + line.netPaise, 0n)
  if (lines.value.length !== run.employeeCount || net !== run.totalNetPaise) {
    return { ok: false, error: staffError('unknown', 'This payroll changed while it was loading. Try again.') }
  }
  return {
    ok: true,
    value: {
      run,
      lines: lines.value,
      balances: balances.value,
      adjustments: adjustments.value,
      payments: payments.value,
      reversals: reversals.value,
    },
  }
}

export interface PayrollDraftBlocker {
  readonly employeeId: string
  readonly date: string
}

export interface ComputePayrollDraftResult {
  readonly id: string
  readonly conflicts: readonly PayrollDraftBlocker[]
  readonly openShifts: readonly PayrollDraftBlocker[]
}

function parseDraftBlockers(raw: unknown): readonly PayrollDraftBlocker[] {
  if (!Array.isArray(raw)) return []
  const items: PayrollDraftBlocker[] = []
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue
    const rec = entry as Record<string, unknown>
    const employeeId = typeof rec.employee_id === 'string' ? rec.employee_id : ''
    const blockerDate =
      typeof rec.work_date === 'string'
        ? rec.work_date
        : typeof rec.attendance_date === 'string'
          ? rec.attendance_date
          : typeof rec.date === 'string'
            ? rec.date
            : ''
    if (employeeId && blockerDate) {
      items.push({ employeeId, date: blockerDate })
    }
  }
  return items
}

export async function computePayrollDraft(
  client: StaffClient | null,
  businessId: string,
  month: string,
): Promise<StaffResult<ComputePayrollDraftResult>> {
  if (!client) return { ok: false, error: NOT_CONFIGURED }
  try {
    const { data, error, status } = await client.rpc('compute_payroll_draft', {
      p_business_id: businessId,
      p_period_month: month,
    })
    if (error) return { ok: false, error: mapStaffError(error, status, 'write') }
    const row = (data ?? {}) as Row
    const id = row.run_id
    if (
      typeof id !== 'string' ||
      row.period_month !== month ||
      row.status !== 'draft'
    ) {
      return { ok: false, error: staffError('unconfirmed') }
    }
    return {
      ok: true,
      value: {
        id,
        conflicts: parseDraftBlockers(row.conflicts),
        openShifts: parseDraftBlockers(row.open_shifts),
      },
    }
  } catch (err: unknown) {
    return { ok: false, error: mapStaffError(err, 0, 'write') }
  }
}

export function discardPayrollDraft(client: StaffClient | null, runId: string) {
  return callStaffFunction(client, 'discard_payroll_draft', { p_run_id: runId }, 'run_id', { run_id: runId })
}

/** `run` is the one on screen: its fingerprint proves what was reviewed. */
export function finalizePayrollRun(client: StaffClient | null, run: Pick<PayrollRun, 'id' | 'fingerprint'>) {
  return callStaffFunction(
    client,
    'finalize_payroll_run',
    { p_run_id: run.id, p_expected_fingerprint: run.fingerprint },
    'run_id',
    { run_id: run.id, status: 'finalized' },
  )
}

export function addPayrollAdjustment(
  client: StaffClient | null,
  params: { readonly runId: string; readonly employeeId: string; readonly idempotencyKey: string; readonly amountPaise: bigint; readonly reason: string },
) {
  return callStaffFunction(
    client,
    'add_payroll_adjustment',
    {
      p_run_id: params.runId,
      p_employee_id: params.employeeId,
      p_idempotency_key: params.idempotencyKey,
      p_amount: paiseToDecimalString(params.amountPaise),
      p_reason: params.reason,
    },
    'adjustment_id',
    { run_id: params.runId, employee_id: params.employeeId },
  )
}

export function recordSalaryPayment(
  client: StaffClient | null,
  params: {
    readonly runId: string
    readonly employeeId: string
    readonly idempotencyKey: string
    readonly amountPaise: bigint
    readonly paidAt: string
    readonly method: string
    readonly reference: string | null
  },
) {
  return callStaffFunction(
    client,
    'record_salary_payment',
    {
      p_run_id: params.runId,
      p_employee_id: params.employeeId,
      p_idempotency_key: params.idempotencyKey,
      p_amount: paiseToDecimalString(params.amountPaise),
      p_paid_at: params.paidAt,
      p_method: params.method,
      p_transaction_ref: params.reference,
    },
    'payment_id',
    { run_id: params.runId, employee_id: params.employeeId },
  )
}

export interface ReversalPayload {
  readonly paymentId: string
  readonly idempotencyKey: string
  readonly amountPaise: bigint
  readonly reason: string
  /** null: now, by the server's clock. */
  readonly reversedAt: string | null
}

export const reversalArguments = (params: ReversalPayload) => ({
  p_payment_id: params.paymentId,
  p_idempotency_key: params.idempotencyKey,
  p_amount: paiseToDecimalString(params.amountPaise),
  p_reason: params.reason,
  p_reversed_at: params.reversedAt,
})

export function reverseSalaryPayment(client: StaffClient | null, params: ReversalPayload) {
  return callStaffFunction(client, 'reverse_salary_payment', reversalArguments(params), 'reversal_id', {
    payment_id: params.paymentId,
  })
}
