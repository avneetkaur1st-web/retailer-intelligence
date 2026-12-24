// Loads the rows of one report and runs the formulas in utils/staffReportCalc.
//
// Every query is limited to the owner's business and to the numbers captured by
// get_report_watermark, on every page, so separate queries describe the same
// moment (1F B1). Row-level security applies as well; a row of another business
// is refused here too. Nothing in this file writes.

import type { StaffResult } from '../types/staff.ts'
import type {
  ApprovalStatus,
  CalculatedReport,
  ProductionCosts,
  Recorded,
  ReportCutoff,
  ReportData,
  ReportKind,
  ReportPeriod,
  ReportReference,
  ReportType,
  ReportWatermark,
  StaffReport,
} from '../types/staffReports.ts'
import { timestampNanos } from '../hooks/useSalesHistory.ts'
import {
  buildReference,
  formatIndiaTime,
  reportDigest,
  shortReference,
  toUtcMicros,
} from '../utils/reportReference.ts'
import { costToPaise, parseScaled } from '../utils/production.ts'
import { mapStaffError, staffError } from '../utils/staffErrors.ts'
import {
  CALCULATION_VERSIONS,
  CURRENT_CALCULATION_VERSION,
  currentVersion,
  OPERATING_CALCULATION_VERSION,
  periodMonths,
  PRODUCTION_CALCULATION_VERSION,
  ReportDataError,
} from '../utils/staffReportCalc.ts'
import {
  date,
  NOT_CONFIGURED,
  optionalText,
  readAll,
  text,
  UnexpectedRowError,
  type Row,
  type StaffClient,
} from './staffService.ts'
import { moment, money, optionalMoment, seq, signedMoney } from './staffRows.ts'

export const SUPPORTED_RULES = 'stage10-rules-1'
export const SUPPORTED_PRODUCTION_RULES = 'profit-report-2-rules-1'
export const SUPPORTED_OPERATING_RULES = 'profit-report-3-rules-1'
const REPORT_TIMEZONE = 'Asia/Kolkata'
const RUNS_PER_QUERY = 50
const FIVE_MINUTES = 300_000_000_000n

export const REPORT_MESSAGES = {
  period: 'Choose one to twelve whole months, not later than this month.',
  inconsistent: 'The records for this report do not agree with each other, so no report is shown. Try again.',
  rules: 'These records use accounting rules this app does not support. Update the app and try again.',
  invalidReference: 'This report reference is not complete or not valid.',
  otherBusiness: 'This report belongs to another business.',
  aheadOfRecords: 'This report reference is newer than the saved records, so it cannot be genuine.',
  invalidTime: 'Choose a date and time that is not in the future.',
  differs: 'Could not reproduce: figures differ from the exported report.',
  recentChanges: 'Recent changes may still be saving.',
} as const

const fail = (message: string): { readonly ok: false; readonly error: ReturnType<typeof staffError> } => ({
  ok: false,
  error: staffError('validation', message),
})

// ---------------------------------------------------------------------------
// Reading rows
// ---------------------------------------------------------------------------

const recorded = (row: Row): Recorded => ({ seq: seq(row, 'ledger_seq'), at: moment(row, 'created_at') })

/** A status change: its number and time, or null when it never happened. */
const change = (row: Row, seqKey: string, atKey: string): Recorded | null =>
  row[seqKey] === null ? null : { seq: seq(row, seqKey), at: moment(row, atKey) }

const NO_ROWS = { ok: true, value: [] } as const

/** Which rows a report needs besides employees. */
const needsSales = (type: ReportType) => type === 'net_operating_profit'
const needsAttendance = (type: ReportType) => type === 'attendance_summary'

async function loadData(
  client: StaffClient,
  type: ReportType,
  period: ReportPeriod,
  w: ReportWatermark,
): Promise<StaffResult<ReportData>> {
  const business = w.businessId
  const mine = <T>(map: (row: Row) => T) => (row: Row): T => {
    if (row.business_id !== business) throw new UnexpectedRowError('business_id')
    return map(row)
  }
  const query = (table: string, columns: string) =>
    client.from(table).select(`business_id, ${columns}`).eq('business_id', business)
  // The rows up to a number never change again, so pages cannot shift.
  const ledger = <T>(table: string, columns: string, map: (row: Row) => T) =>
    readAll(
      (from, to) =>
        query(table, `${columns}, ledger_seq, created_at`)
          .lte('ledger_seq', w.staffSeq)
          .order('id', { ascending: true })
          .range(from, to),
      mine(map),
    )
  const inMonths = <T>(table: string, columns: string, map: (row: Row) => T) =>
    readAll(
      (from, to) =>
        query(table, `${columns}, ledger_seq, created_at`)
          .lte('ledger_seq', w.staffSeq)
          .gte('work_date', period.startDate)
          .lt('work_date', period.endDateExclusive)
          .order('id', { ascending: true })
          .range(from, to),
      mine(map),
    )
  const hasMoney = !needsAttendance(type)

  const employees = ledger(
    'employees',
    'id, employee_code, full_name, joined_on, deactivated_on, deactivated_seq, updated_at',
    (row) => ({
      id: text(row, 'id'),
      code: text(row, 'employee_code'),
      name: text(row, 'full_name'),
      joinedOn: date(row, 'joined_on'),
      deactivatedOn: row.deactivated_on === null ? null : date(row, 'deactivated_on'),
      recorded: recorded(row),
      // No separate time is stored; only the approximate view reads it.
      deactivated: change(row, 'deactivated_seq', 'updated_at'),
    }),
  )

  // Every report needs these: they decide which months are still provisional.
  const runs = readAll(
    (from, to) =>
      query('payroll_runs', 'id, period_month, employee_count, total_net_payable, finalized_seq, finalized_at')
        .eq('status', 'finalized')
        .lte('finalized_seq', w.staffSeq)
        .order('id', { ascending: true })
        .range(from, to),
    mine((row) => ({
      id: text(row, 'id'),
      month: date(row, 'period_month'),
      employeeCount: seq(row, 'employee_count'),
      totalNetPaise: money(row, 'total_net_payable'),
      finalized: { seq: seq(row, 'finalized_seq'), at: moment(row, 'finalized_at') },
    })),
  )

  const payment = (parentKey: string) => (row: Row) => ({
    id: text(row, 'id'),
    parentId: text(row, parentKey),
    amountPaise: money(row, 'amount'),
    paidAt: moment(row, 'paid_at'),
    method: text(row, 'method'),
    recorded: recorded(row),
  })
  const reversal = (paymentKey: string) => (row: Row) => ({
    number: text(row, 'reversal_number'),
    paymentId: text(row, paymentKey),
    amountPaise: money(row, 'amount'),
    reversedAt: moment(row, 'reversed_at'),
    reason: optionalText(row, 'reason'),
    recorded: recorded(row),
  })
  const reversalColumns = 'reversal_number, amount, reversed_at, reason'

  const [
    employeeRows, runRows, adjustments, salaryPayments, salaryReversals, expenses, refunds,
    reimbursements, reimbursementReversals, sales, attendance, dayMarks,
    operatingExpenses, operatingPayments, operatingReversals, operatingVoids,
  ] = await Promise.all([
    employees,
    runs,
    hasMoney
      ? ledger('payroll_adjustments', 'id, payroll_run_id, employee_id, amount, recognized_on, reason', (row) => ({
          id: text(row, 'id'),
          runId: text(row, 'payroll_run_id'),
          employeeId: text(row, 'employee_id'),
          amountPaise: signedMoney(row, 'amount'),
          recognizedOn: date(row, 'recognized_on'),
          reason: optionalText(row, 'reason'),
          recorded: recorded(row),
        }))
      : NO_ROWS,
    hasMoney
      ? ledger('salary_payments', 'id, payment_number, payroll_run_id, employee_id, amount, paid_at, method', (row) => ({
          ...payment('payroll_run_id')(row),
          number: text(row, 'payment_number'),
          employeeId: text(row, 'employee_id'),
        }))
      : NO_ROWS,
    hasMoney
      ? ledger('salary_payment_reversals', `salary_payment_id, ${reversalColumns}`, reversal('salary_payment_id'))
      : NO_ROWS,
    hasMoney
      ? ledger(
          'staff_expenses',
          'id, expense_number, employee_id, category, description, funding, amount, approved_amount, recognition_date, business_paid_at, approval_status, decided_seq, decided_at, voided_seq, voided_at',
          (row) => {
            const { funding, approval_status: status } = row
            if (funding !== 'business_paid' && funding !== 'employee_paid_reimbursable') throw new UnexpectedRowError('funding')
            if (!['not_required', 'pending', 'approved', 'rejected', 'withdrawn'].includes(status as string)) {
              throw new UnexpectedRowError('approval_status')
            }
            return {
              id: text(row, 'id'),
              number: text(row, 'expense_number'),
              employeeId: optionalText(row, 'employee_id'),
              category: text(row, 'category'),
              description: optionalText(row, 'description'),
              funding,
              amountPaise: money(row, 'amount'),
              approvedPaise: row.approved_amount === null ? null : money(row, 'approved_amount'),
              recognitionDate: date(row, 'recognition_date'),
              businessPaidAt: optionalMoment(row, 'business_paid_at'),
              approvalStatus: status as ApprovalStatus,
              recorded: recorded(row),
              decided: change(row, 'decided_seq', 'decided_at'),
              voided: change(row, 'voided_seq', 'voided_at'),
            } as const
          },
        )
      : NO_ROWS,
    hasMoney
      ? ledger('business_expense_refunds', 'refund_number, staff_expense_id, amount, refunded_at, voided_seq, voided_at', (row) => ({
          number: text(row, 'refund_number'),
          expenseId: text(row, 'staff_expense_id'),
          amountPaise: money(row, 'amount'),
          refundedAt: moment(row, 'refunded_at'),
          recorded: recorded(row),
          voided: change(row, 'voided_seq', 'voided_at'),
        }))
      : NO_ROWS,
    hasMoney
      ? ledger('reimbursement_payments', 'id, reimbursement_number, staff_expense_id, amount, paid_at, method', (row) => ({
          ...payment('staff_expense_id')(row),
          number: text(row, 'reimbursement_number'),
          employeeId: null,
        }))
      : NO_ROWS,
    hasMoney
      ? ledger('reimbursement_payment_reversals', `reimbursement_payment_id, ${reversalColumns}`, reversal('reimbursement_payment_id'))
      : NO_ROWS,
    needsSales(type)
      ? readAll(
          (from, to) =>
            query('sales', 'invoice_seq, total_amount, total_cost, created_at')
              .lte('invoice_seq', w.salesSeq)
              .gte('created_at', `${period.startDate}T00:00:00+05:30`)
              .lt('created_at', `${period.endDateExclusive}T00:00:00+05:30`)
              .order('invoice_seq', { ascending: true })
              .range(from, to),
          mine((row) => ({
            totalPaise: money(row, 'total_amount'),
            costPaise: money(row, 'total_cost'),
            recorded: { seq: seq(row, 'invoice_seq'), at: moment(row, 'created_at') },
          })),
        )
      : NO_ROWS,
    needsAttendance(type)
      ? inMonths('attendance_entries', 'employee_id, work_date, started_at, ended_at, closed_seq, closed_at, voided_seq, voided_at', (row) => ({
          employeeId: text(row, 'employee_id'),
          workDate: date(row, 'work_date'),
          startedAt: moment(row, 'started_at'),
          endedAt: optionalMoment(row, 'ended_at'),
          recorded: recorded(row),
          closed: change(row, 'closed_seq', 'closed_at'),
          voided: change(row, 'voided_seq', 'voided_at'),
        }))
      : NO_ROWS,
    needsAttendance(type)
      ? inMonths('attendance_day_marks', 'employee_id, work_date, revision, mark', (row) => ({
          employeeId: text(row, 'employee_id'),
          workDate: date(row, 'work_date'),
          revision: seq(row, 'revision'),
          mark: text(row, 'mark'),
          recorded: recorded(row),
        }))
      : NO_ROWS,
    needsSales(type) && w.operatingSeq !== undefined
      ? readAll(
          (from, to) =>
            query('business_operating_expenses', 'id, expense_number, expense_date, category, expense_nature, amount, ledger_seq, created_at')
              .lte('ledger_seq', w.operatingSeq!)
              .order('id', { ascending: true })
              .range(from, to),
          mine((row) => {
            const nature = row.expense_nature
            if (nature !== 'operating' && nature !== 'capital') throw new UnexpectedRowError('expense_nature')
            return {
              id: text(row, 'id'),
              number: text(row, 'expense_number'),
              expenseDate: date(row, 'expense_date'),
              category: text(row, 'category'),
              nature: nature as 'operating' | 'capital',
              amountPaise: money(row, 'amount'),
              recorded: recorded(row),
            }
          }),
        )
      : NO_ROWS,
    needsSales(type) && w.operatingSeq !== undefined
      ? readAll(
          (from, to) =>
            query('operating_expense_payments', 'id, operating_expense_id, amount, paid_at, ledger_seq, created_at')
              .lte('ledger_seq', w.operatingSeq!)
              .order('id', { ascending: true })
              .range(from, to),
          mine((row) => ({
            id: text(row, 'id'),
            expenseId: text(row, 'operating_expense_id'),
            amountPaise: money(row, 'amount'),
            paidAt: moment(row, 'paid_at'),
            recorded: recorded(row),
          })),
        )
      : NO_ROWS,
    needsSales(type) && w.operatingSeq !== undefined
      ? readAll(
          (from, to) =>
            query('operating_expense_payment_reversals', 'operating_expense_payment_id, amount, reversed_at, ledger_seq, created_at')
              .lte('ledger_seq', w.operatingSeq!)
              .order('id', { ascending: true })
              .range(from, to),
          mine((row) => ({
            paymentId: text(row, 'operating_expense_payment_id'),
            amountPaise: money(row, 'amount'),
            reversedAt: moment(row, 'reversed_at'),
            recorded: recorded(row),
          })),
        )
      : NO_ROWS,
    needsSales(type) && w.operatingSeq !== undefined
      ? readAll(
          (from, to) =>
            query('operating_expense_voids', 'operating_expense_id, void_date, ledger_seq, created_at')
              .lte('ledger_seq', w.operatingSeq!)
              .order('id', { ascending: true })
              .range(from, to),
          mine((row) => ({
            expenseId: text(row, 'operating_expense_id'),
            voidDate: date(row, 'void_date'),
            recorded: recorded(row),
          })),
        )
      : NO_ROWS,
  ])

  if (!employeeRows.ok) return employeeRows
  if (!runRows.ok) return runRows
  if (!adjustments.ok) return adjustments
  if (!salaryPayments.ok) return salaryPayments
  if (!salaryReversals.ok) return salaryReversals
  if (!expenses.ok) return expenses
  if (!refunds.ok) return refunds
  if (!reimbursements.ok) return reimbursements
  if (!reimbursementReversals.ok) return reimbursementReversals
  if (!sales.ok) return sales
  if (!attendance.ok) return attendance
  if (!dayMarks.ok) return dayMarks
  if (!operatingExpenses.ok) return operatingExpenses
  if (!operatingPayments.ok) return operatingPayments
  if (!operatingReversals.ok) return operatingReversals
  if (!operatingVoids.ok) return operatingVoids

  // Lines have no number of their own; the finalized run covers them.
  const ids = runRows.value.map((r) => r.id)
  const batches = Array.from({ length: Math.ceil(ids.length / RUNS_PER_QUERY) }, (_, i) =>
    ids.slice(i * RUNS_PER_QUERY, (i + 1) * RUNS_PER_QUERY))
  const lineResults = await Promise.all(
    batches.map((batch) =>
      readAll(
        (from, to) =>
          query(
            'payroll_lines',
            'payroll_run_id, employee_id, employee_code_snapshot, employee_name_snapshot, designation_snapshot, base_amount, attendance_deduction, net_payable',
          )
            .in('payroll_run_id', batch)
            .order('id', { ascending: true })
            .range(from, to),
        mine((row) => ({
          runId: text(row, 'payroll_run_id'),
          employeeId: text(row, 'employee_id'),
          code: text(row, 'employee_code_snapshot'),
          name: text(row, 'employee_name_snapshot'),
          designation: text(row, 'designation_snapshot'),
          basePaise: money(row, 'base_amount'),
          deductionPaise: money(row, 'attendance_deduction'),
          netPaise: money(row, 'net_payable'),
        })),
      ),
    ),
  )
  const lines = []
  for (const result of lineResults) {
    if (!result.ok) return result
    lines.push(...result.value)
  }
  // The totals stored at finalization prove that every line was read.
  for (const run of runRows.value) {
    const own = lines.filter((l) => l.runId === run.id)
    if (own.length !== run.employeeCount || own.reduce((t, l) => t + l.netPaise, 0n) !== run.totalNetPaise) {
      return { ok: false, error: staffError('unknown', REPORT_MESSAGES.inconsistent) }
    }
  }

  return {
    ok: true,
    value: {
      sales: sales.value,
      employees: employeeRows.value,
      runs: runRows.value,
      lines,
      adjustments: adjustments.value,
      salaryPayments: salaryPayments.value,
      salaryReversals: salaryReversals.value,
      expenses: expenses.value,
      refunds: refunds.value,
      reimbursements: reimbursements.value,
      reimbursementReversals: reimbursementReversals.value,
      attendance: attendance.value,
      dayMarks: dayMarks.value,
      ...(w.operatingSeq !== undefined
        ? {
            operatingExpenses: operatingExpenses.value,
            operatingPayments: operatingPayments.value,
            operatingReversals: operatingReversals.value,
            operatingVoids: operatingVoids.value,
          }
        : {}),
    },
  }
}

// ---------------------------------------------------------------------------
// Watermark
// ---------------------------------------------------------------------------

function parseWatermarkRow(
  businessId: string,
  row: Row,
  withProduction: boolean,
  withOperating: boolean,
): ReportWatermark {
  const capturedAt = toUtcMicros(text(row, 'captured_at'))
  if (row.business_id !== businessId || capturedAt === null) throw new UnexpectedRowError('watermark')
  return {
    businessId,
    salesSeq: seq(row, 'sales_seq'),
    staffSeq: seq(row, 'staff_seq'),
    rulesVersion: text(row, 'rules_version'),
    timezone: text(row, 'timezone'),
    capturedAt,
    ...(withProduction || withOperating
      ? { production: { productionSeq: seq(row, 'production_seq'), correctionSeq: seq(row, 'correction_seq') } }
      : {}),
    ...(withOperating ? { operatingSeq: seq(row, 'operating_seq') } : {}),
  }
}

export async function fetchReportWatermark(
  client: StaffClient | null,
  businessId: string,
  withProduction = false,
  withOperating = false,
): Promise<StaffResult<ReportWatermark>> {
  if (!client) return { ok: false, error: NOT_CONFIGURED }
  try {
    const rpcName = withOperating
      ? 'get_report_watermark_v3'
      : withProduction
        ? 'get_report_watermark_v2'
        : 'get_report_watermark'
    const { data, error, status } = await client.rpc(rpcName, { p_business_id: businessId })
    if (error) return { ok: false, error: mapStaffError(error, status, 'read') }
    return { ok: true, value: parseWatermarkRow(businessId, (data ?? {}) as Row, withProduction, withOperating) }
  } catch (error: unknown) {
    if (error instanceof UnexpectedRowError) return { ok: false, error: staffError('unknown', REPORT_MESSAGES.inconsistent) }
    return { ok: false, error: mapStaffError(error, 0, 'read') }
  }
}

const supportsRules = (source: Pick<ReportWatermark, 'rulesVersion' | 'timezone' | 'production' | 'operatingSeq'>) => {
  const expectedRules =
    source.operatingSeq !== undefined
      ? SUPPORTED_OPERATING_RULES
      : source.production
        ? SUPPORTED_PRODUCTION_RULES
        : SUPPORTED_RULES
  return source.rulesVersion === expectedRules && source.timezone === REPORT_TIMEZONE
}

/**
 * What production cost in the period, at the cutoff of the report. The database
 * adds it up; an answer for another question, or one whose parts do not make
 * the total, is refused.
 */
async function loadProductionCosts(
  client: StaffClient,
  period: ReportPeriod,
  { businessId, production }: ReportWatermark,
): Promise<StaffResult<ProductionCosts | undefined>> {
  if (production === undefined) return { ok: true, value: undefined }
  const asked = {
    business_id: businessId,
    start_date: period.startDate,
    end_date_exclusive: period.endDateExclusive,
    production_seq: production.productionSeq,
    correction_seq: production.correctionSeq,
  }
  try {
    const { data, error, status } = await client.rpc(
      'get_production_cost_breakdown',
      Object.fromEntries(Object.entries(asked).map(([key, value]) => [`p_${key}`, value])),
    )
    if (error) return { ok: false, error: mapStaffError(error, status, 'read') }
    const row = (data ?? {}) as Row
    const [materials, wastage, extra, total] = ['materials_cost', 'wastage_cost', 'extra_cost', 'total_cost'].map((key) => {
      const value = parseScaled(row[key], 5)
      if (value === null) throw new UnexpectedRowError(key)
      return value
    })
    if (Object.entries(asked).some(([key, value]) => row[key] !== value) || materials + wastage + extra !== total) {
      throw new UnexpectedRowError('production cost')
    }
    return {
      ok: true,
      value: {
        materialsPaise: costToPaise(materials),
        wastagePaise: costToPaise(wastage),
        extraPaise: costToPaise(extra),
        totalPaise: costToPaise(total),
      },
    }
  } catch (error: unknown) {
    if (error instanceof UnexpectedRowError) return { ok: false, error: staffError('unknown', REPORT_MESSAGES.inconsistent) }
    return { ok: false, error: mapStaffError(error, 0, 'read') }
  }
}

// ---------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------

async function calculate(
  client: StaffClient,
  type: ReportType,
  period: ReportPeriod,
  source: ReportWatermark,
  version: number,
  at: string | null = null,
): Promise<StaffResult<CalculatedReport>> {
  const formula = CALCULATION_VERSIONS.get(version)
  if (formula === undefined) return fail(unsupportedVersion(version))
  const [data, production] = await Promise.all([loadData(client, type, period, source), loadProductionCosts(client, period, source)])
  if (!data.ok) return data
  if (!production.ok) return production
  const { salesSeq, staffSeq, operatingSeq } = source
  const cutoff: ReportCutoff =
    at === null
      ? { kind: 'sequence', salesSeq, staffSeq, ...(operatingSeq !== undefined ? { operatingSeq } : {}) }
      : { kind: 'time', salesSeq, staffSeq, at, ...(operatingSeq !== undefined ? { operatingSeq } : {}) }
  try {
    return { ok: true, value: formula(type, { ...data.value, production: production.value }, period, cutoff) }
  } catch (error: unknown) {
    if (error instanceof ReportDataError) return { ok: false, error: staffError('unknown', REPORT_MESSAGES.inconsistent) }
    throw error
  }
}

export const unsupportedVersion = (version: number): string =>
  `This report was produced with calculation version ${version}, which this app no longer supports. Its figures can't be recomputed.`

async function finish(
  kind: Exclude<ReportKind, 'approximate'>,
  report: CalculatedReport,
  source: ReportWatermark,
): Promise<StaffReport> {
  const reference = await buildReference(report, source)
  const base = `As of ${formatIndiaTime(source.capturedAt)} · Report reference ${shortReference(reference)}`
  const extra = {
    live: '',
    reproduced: ` · Reproduced exactly from reference ${shortReference(reference)}`,
    recalculated: ` · Recalculated with version ${report.calculationVersion}; not a reproduction`,
  }[kind]
  return { kind, report, capturedAt: source.capturedAt, reference, approximateAt: null, label: base + extra, warnings: [] }
}

interface ReportRequest {
  readonly businessId: string
  readonly type: ReportType
  readonly period: ReportPeriod
  readonly includeOperatingExpenses?: boolean
}

const isMissingWatermarkV3 = (error: { readonly code?: string; readonly message?: string } | null, status: number): boolean =>
  status === 404 ||
  error?.code === '42883' ||
  error?.code === 'PGRST202' ||
  (error?.message?.includes('get_report_watermark_v3') ?? false)

/** The newest watermark, checked against what this app supports. */
async function currentSource(
  client: StaffClient | null,
  businessId: string,
  withProduction = false,
  withOperating = false,
): Promise<StaffResult<ReportWatermark>> {
  const source = await fetchReportWatermark(client, businessId, withProduction, withOperating)
  if (source.ok && !supportsRules(source.value)) return fail(REPORT_MESSAGES.rules)
  return source
}

function validPeriod(period: ReportPeriod, capturedAt: string): boolean {
  const months = periodMonths(period)
  // 'YYYY-MM' comparison in India time.
  const now = timestampNanos(capturedAt)! + BigInt(5 * 3600 + 1800) * 1_000_000_000n
  return months.length > 0 && months[months.length - 1].slice(0, 7) <= new Date(Number(now / 1_000_000n)).toISOString().slice(0, 7)
}

export async function loadLiveReport(
  client: StaffClient | null,
  { businessId, type, period, includeOperatingExpenses }: ReportRequest,
  version?: number,
): Promise<StaffResult<StaffReport>> {
  if (!client) return { ok: false, error: NOT_CONFIGURED }
  let selectedVersion = version ?? currentVersion(type)
  let source: StaffResult<ReportWatermark>

  if (version === undefined && type === 'net_operating_profit' && includeOperatingExpenses) {
    const v3Attempt = await client.rpc('get_report_watermark_v3', { p_business_id: businessId })
    if (v3Attempt.error && isMissingWatermarkV3(v3Attempt.error, v3Attempt.status)) {
      source = await currentSource(client, businessId, true, false)
      selectedVersion = PRODUCTION_CALCULATION_VERSION
    } else if (v3Attempt.error) {
      source = { ok: false, error: mapStaffError(v3Attempt.error, v3Attempt.status, 'read') }
    } else {
      try {
        const parsed = parseWatermarkRow(businessId, (v3Attempt.data ?? {}) as Row, true, true)
        if (!supportsRules(parsed)) {
          source = fail(REPORT_MESSAGES.rules)
        } else {
          source = { ok: true, value: parsed }
          selectedVersion = OPERATING_CALCULATION_VERSION
        }
      } catch (error: unknown) {
        source =
          error instanceof UnexpectedRowError
            ? { ok: false, error: staffError('unknown', REPORT_MESSAGES.inconsistent) }
            : { ok: false, error: mapStaffError(error, 0, 'read') }
      }
    }
  } else {
    source = await currentSource(
      client,
      businessId,
      selectedVersion >= PRODUCTION_CALCULATION_VERSION,
      selectedVersion >= OPERATING_CALCULATION_VERSION,
    )
  }

  if (!source.ok) return source
  if (!validPeriod(period, source.value.capturedAt)) return fail(REPORT_MESSAGES.period)
  const report = await calculate(client, type, period, source.value, selectedVersion)
  return report.ok ? { ok: true, value: await finish('live', report.value, source.value) } : report
}

/**
 * A past moment picked by the owner: 1E time rule, labelled, not repeatable.
 * Always version 1: production cost is only known at a cutoff, not at a time.
 */
export async function loadApproximateReport(
  client: StaffClient | null,
  { businessId, type, period }: ReportRequest,
  at: string,
): Promise<StaffResult<StaffReport>> {
  if (!client) return { ok: false, error: NOT_CONFIGURED }
  const source = await currentSource(client, businessId)
  if (!source.ok) return source
  const { capturedAt } = source.value
  const moment = timestampNanos(at)
  const now = timestampNanos(capturedAt)!
  if (moment === null || moment > now) return fail(REPORT_MESSAGES.invalidTime)
  if (!validPeriod(period, capturedAt)) return fail(REPORT_MESSAGES.period)
  const report = await calculate(client, type, period, source.value, CURRENT_CALCULATION_VERSION, at)
  if (!report.ok) return report
  return {
    ok: true,
    value: {
      kind: 'approximate',
      report: report.value,
      capturedAt,
      reference: null,
      approximateAt: at,
      label:
        `Approximate historical view for ${formatIndiaTime(at)}: not exactly repeatable. ` +
        'Changes that were being saved around this time may or may not be included.',
      warnings: moment > now - FIVE_MINUTES ? [REPORT_MESSAGES.recentChanges] : [],
    },
  }
}

/** Checks shared by reproducing and recalculating (1G C, steps 1 to 3). */
async function sourceOf(
  client: StaffClient | null,
  businessId: string,
  reference: ReportReference | null,
): Promise<StaffResult<ReportWatermark>> {
  if (reference === null) return fail(REPORT_MESSAGES.invalidReference)
  if (reference.business_id !== businessId.toLowerCase()) return fail(REPORT_MESSAGES.otherBusiness)
  const production =
    reference.ref_format === 2 || reference.ref_format === 3
      ? { productionSeq: reference.production_seq, correctionSeq: reference.correction_seq }
      : undefined
  const operating = reference.ref_format === 3 ? reference.operating_seq : undefined
  const current = await currentSource(client, businessId, production !== undefined, operating !== undefined)
  if (!current.ok) return current
  const { salesSeq, staffSeq, production: saved, operatingSeq: savedOperating } = current.value
  if (
    reference.sales_seq > salesSeq || reference.staff_seq > staffSeq ||
    (production && saved && (production.productionSeq > saved.productionSeq || production.correctionSeq > saved.correctionSeq)) ||
    (operating !== undefined && savedOperating !== undefined && operating > savedOperating)
  ) {
    return fail(REPORT_MESSAGES.aheadOfRecords)
  }
  return {
    ok: true,
    value: {
      ...current.value,
      salesSeq: reference.sales_seq,
      staffSeq: reference.staff_seq,
      capturedAt: reference.captured_at,
      ...(production ? { production } : {}),
      ...(operating !== undefined ? { operatingSeq: operating } : {}),
    },
  }
}

const periodOf = (reference: ReportReference): ReportPeriod => ({
  startDate: reference.period.start_date,
  endDateExclusive: reference.period.end_date_exclusive,
})

export type Reproduction =
  | { readonly status: 'reproduced'; readonly report: StaffReport }
  /** The new figures, to be shown next to the exported ones. A defect. */
  | { readonly status: 'different'; readonly message: string; readonly recomputed: CalculatedReport }

/** Calculates an exported report again and checks it against its digest. */
export async function reproduceReport(
  client: StaffClient | null,
  businessId: string,
  reference: ReportReference | null,
): Promise<StaffResult<Reproduction>> {
  const source = await sourceOf(client, businessId, reference)
  if (!source.ok) return source
  const ref = reference!
  const { production, operatingSeq } = source.value
  if (!supportsRules({ rulesVersion: ref.rules_version, timezone: ref.timezone, production, operatingSeq })) return fail(REPORT_MESSAGES.rules)
  // Version 2+ always prints the production numbers; Version 3+ also prints operating_seq.
  if (production === undefined && ref.calculation_version === PRODUCTION_CALCULATION_VERSION) return fail(REPORT_MESSAGES.invalidReference)
  if (operatingSeq === undefined && ref.calculation_version === OPERATING_CALCULATION_VERSION) return fail(REPORT_MESSAGES.invalidReference)
  const report = await calculate(client!, ref.report_type, periodOf(ref), source.value, ref.calculation_version)
  if (!report.ok) return report
  if ((await reportDigest(report.value)) !== ref.result_digest) {
    return { ok: true, value: { status: 'different', message: REPORT_MESSAGES.differs, recomputed: report.value } }
  }
  return { ok: true, value: { status: 'reproduced', report: await finish('reproduced', report.value, source.value) } }
}

/**
 * The same cutoff with today's formulas: a new report, not a reproduction. A
 * reference without production numbers has no cutoff for production cost, so it
 * is recalculated without it.
 */
export async function recalculateReport(
  client: StaffClient | null,
  businessId: string,
  reference: ReportReference | null,
): Promise<StaffResult<StaffReport>> {
  const source = await sourceOf(client, businessId, reference)
  if (!source.ok) return source
  const version =
    source.value.operatingSeq !== undefined
      ? OPERATING_CALCULATION_VERSION
      : source.value.production
        ? currentVersion(reference!.report_type)
        : CURRENT_CALCULATION_VERSION
  const report = await calculate(client!, reference!.report_type, periodOf(reference!), source.value, version)
  return report.ok ? { ok: true, value: await finish('recalculated', report.value, source.value) } : report
}
