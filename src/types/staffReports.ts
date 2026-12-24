import type { Paise } from './sales.ts'

export const REPORT_TYPES = [
  'net_operating_profit',
  'operating_expenses',
  'payroll_register',
  'salary_history',
  'staff_expenses',
  'staff_cash',
  'balances_owed',
  'attendance_summary',
] as const
export type ReportType = (typeof REPORT_TYPES)[number]

/** Whole calendar months in India time; the end date is not included. */
export interface ReportPeriod {
  readonly startDate: string
  readonly endDateExclusive: string
}

/** How many productions, and corrections or reversals, a report counts. */
export interface ProductionCutoff {
  readonly productionSeq: number
  readonly correctionSeq: number
}

/** get_report_watermark (012), get_report_watermark_v2 (019), or get_report_watermark_v3. */
export interface ReportWatermark {
  readonly businessId: string
  readonly salesSeq: number
  readonly staffSeq: number
  readonly rulesVersion: string
  readonly timezone: string
  /** UTC, microseconds. Information only; the numbers are the cutoff. */
  readonly capturedAt: string
  /** Only for reports that show production cost. */
  readonly production?: ProductionCutoff
  /** Only for reports that include business operating expenses (migration 020). */
  readonly operatingSeq?: number
}

/**
 * What counts in a report. 'sequence' is exact and repeatable. 'time' adds an
 * approximate past moment on top of the numbers.
 */
export type ReportCutoff =
  | { readonly kind: 'sequence'; readonly salesSeq: number; readonly staffSeq: number; readonly operatingSeq?: number }
  | { readonly kind: 'time'; readonly salesSeq: number; readonly staffSeq: number; readonly at: string; readonly operatingSeq?: number }

/** When something became true: its ledger number and its recorded time. */
export interface Recorded {
  readonly seq: number
  readonly at: string
}

export interface ReportSale {
  readonly totalPaise: Paise
  readonly costPaise: Paise
  readonly recorded: Recorded
}

export interface ReportEmployee {
  readonly id: string
  readonly code: string
  readonly name: string
  readonly joinedOn: string
  readonly deactivatedOn: string | null
  readonly recorded: Recorded
  readonly deactivated: Recorded | null
}

export interface ReportRun {
  readonly id: string
  /** First day of the payroll month. */
  readonly month: string
  readonly employeeCount: number
  readonly totalNetPaise: Paise
  readonly finalized: Recorded
}

export interface ReportLine {
  readonly runId: string
  readonly employeeId: string
  readonly code: string
  readonly name: string
  readonly designation: string
  readonly basePaise: Paise
  readonly deductionPaise: Paise
  readonly netPaise: Paise
}

export interface ReportAdjustment {
  readonly id: string
  readonly runId: string
  readonly employeeId: string
  /** Signed. */
  readonly amountPaise: Paise
  readonly recognizedOn: string
  readonly reason: string | null
  readonly recorded: Recorded
}

export interface ReportPayment {
  readonly id: string
  readonly number: string
  /** payroll run (salary) or expense (reimbursement). */
  readonly parentId: string
  /** Salary payments only. */
  readonly employeeId: string | null
  readonly amountPaise: Paise
  readonly paidAt: string
  readonly method: string
  readonly recorded: Recorded
}

export interface ReportReversal {
  readonly number: string
  readonly paymentId: string
  readonly amountPaise: Paise
  readonly reversedAt: string
  readonly reason: string | null
  readonly recorded: Recorded
}

export type ApprovalStatus = 'not_required' | 'pending' | 'approved' | 'rejected' | 'withdrawn'

export interface ReportExpense {
  readonly id: string
  readonly number: string
  readonly employeeId: string | null
  readonly category: string
  readonly description: string | null
  readonly funding: 'business_paid' | 'employee_paid_reimbursable'
  readonly amountPaise: Paise
  readonly approvedPaise: Paise | null
  readonly recognitionDate: string
  readonly businessPaidAt: string | null
  readonly approvalStatus: ApprovalStatus
  readonly recorded: Recorded
  readonly decided: Recorded | null
  readonly voided: Recorded | null
}

export interface ReportRefund {
  readonly number: string
  readonly expenseId: string
  readonly amountPaise: Paise
  readonly refundedAt: string
  readonly recorded: Recorded
  readonly voided: Recorded | null
}

export interface ReportAttendance {
  readonly employeeId: string
  readonly workDate: string
  readonly startedAt: string
  readonly endedAt: string | null
  readonly recorded: Recorded
  /** Set when a running shift was clocked out later. */
  readonly closed: Recorded | null
  readonly voided: Recorded | null
}

export interface ReportDayMark {
  readonly employeeId: string
  readonly workDate: string
  readonly revision: number
  readonly mark: string
  readonly recorded: Recorded
}

/**
 * get_production_cost_breakdown (migration 019): productions of the period at
 * their corrected cost, without reversed ones, each rounded to whole paise.
 */
export interface ProductionCosts {
  readonly materialsPaise: Paise
  readonly wastagePaise: Paise
  readonly extraPaise: Paise
  readonly totalPaise: Paise
}

export interface ReportOperatingExpense {
  readonly id: string
  readonly number: string
  readonly expenseDate: string
  readonly category: string
  readonly nature: 'operating' | 'capital'
  readonly amountPaise: Paise
  readonly recorded: Recorded
}

export interface ReportOperatingPayment {
  readonly id: string
  readonly expenseId: string
  readonly amountPaise: Paise
  readonly paidAt: string
  readonly recorded: Recorded
}

export interface ReportOperatingReversal {
  readonly paymentId: string
  readonly amountPaise: Paise
  readonly reversedAt: string
  readonly recorded: Recorded
}

export interface ReportOperatingVoid {
  readonly expenseId: string
  readonly voidDate: string
  readonly recorded: Recorded
}

/** Everything up to the watermark. Sales and attendance: this period only. */
export interface ReportData {
  readonly sales: readonly ReportSale[]
  readonly employees: readonly ReportEmployee[]
  readonly runs: readonly ReportRun[]
  readonly lines: readonly ReportLine[]
  readonly adjustments: readonly ReportAdjustment[]
  readonly salaryPayments: readonly ReportPayment[]
  readonly salaryReversals: readonly ReportReversal[]
  readonly expenses: readonly ReportExpense[]
  readonly refunds: readonly ReportRefund[]
  readonly reimbursements: readonly ReportPayment[]
  readonly reimbursementReversals: readonly ReportReversal[]
  readonly attendance: readonly ReportAttendance[]
  readonly dayMarks: readonly ReportDayMark[]
  readonly production?: ProductionCosts
  readonly operatingExpenses?: readonly ReportOperatingExpense[]
  readonly operatingPayments?: readonly ReportOperatingPayment[]
  readonly operatingReversals?: readonly ReportOperatingReversal[]
  readonly operatingVoids?: readonly ReportOperatingVoid[]
}

export type FigureUnit = 'money' | 'count' | 'seconds'

export interface ReportFigure {
  readonly key: string
  readonly label: string
  readonly unit: FigureUnit
  /** Paise, a count, or seconds. */
  readonly value: bigint
}

export interface ReportColumn {
  readonly key: string
  readonly label: string
  readonly unit: FigureUnit | 'text'
}

/** Text in text columns, bigint in every other column. */
export type ReportCell = string | bigint

export interface ReportTable {
  readonly key: string
  readonly title: string
  readonly columns: readonly ReportColumn[]
  readonly rows: readonly { readonly key: string; readonly cells: readonly ReportCell[] }[]
}

export interface CalculatedReport {
  readonly type: ReportType
  readonly period: ReportPeriod
  readonly calculationVersion: number
  readonly figures: readonly ReportFigure[]
  readonly tables: readonly ReportTable[]
  /** Employed staff, but payroll not finalized: the figures can still change. */
  readonly provisionalMonths: readonly string[]
  /** Before the first finalized month. */
  readonly untrackedMonths: readonly string[]
}

interface ReferenceFields {
  readonly report_type: ReportType
  readonly business_id: string
  readonly period: { readonly start_date: string; readonly end_date_exclusive: string }
  readonly timezone: string
  readonly sales_seq: number
  readonly staff_seq: number
  readonly calculation_version: number
  readonly rules_version: string
  readonly captured_at: string
  readonly result_digest: string
}

/** Canonical saved-report reference (1G section B). */
export interface ReportReferenceV1 extends ReferenceFields {
  readonly ref_format: 1
}

/** The same with the two production numbers, for reports that show production cost. */
export interface ReportReferenceV2 extends ReferenceFields {
  readonly ref_format: 2
  readonly production_seq: number
  readonly correction_seq: number
}

/** Version 3 reference adding operating_seq for Business Operating Expenses. */
export interface ReportReferenceV3 extends ReferenceFields {
  readonly ref_format: 3
  readonly production_seq: number
  readonly correction_seq: number
  readonly operating_seq: number
}

export type ReportReference = ReportReferenceV1 | ReportReferenceV2 | ReportReferenceV3

export type ReportKind = 'live' | 'reproduced' | 'recalculated' | 'approximate'

export interface StaffReport {
  readonly kind: ReportKind
  readonly report: CalculatedReport
  readonly capturedAt: string
  /** null for an approximate view, which cannot be reproduced. */
  readonly reference: ReportReference | null
  /** The past moment of an approximate view. */
  readonly approximateAt: string | null
  readonly label: string
  readonly warnings: readonly string[]
}
