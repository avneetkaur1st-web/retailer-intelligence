// Pure rules and labels for the attendance, payroll and expense screens. The
// database repeats every rule; these only give faster and clearer messages.
// All dates and times are India time, whatever the device's zone.

import type { EmployeeRecord } from '../types/staff.ts'
import type { AttendanceEntry, DayMark, DayMarkRecord } from '../types/staffAttendance.ts'
import type { StaffExpense } from '../types/staffExpenses.ts'
import type { PaymentReversal, PayrollRun, SalaryBalance, SalaryStatus } from '../types/staffPayroll.ts'
import { formatPaiseInr, parseUnitPriceToPaise } from './money.ts'
import { addMonths } from './staffReportCalc.ts'
import { addDays, formatCalendarDate, isCalendarDate, MAX_REASON_LENGTH } from './staffValidation.ts'

export const MAX_LABEL_LENGTH = 40
export const MAX_REFERENCE_LENGTH = 64

export const MARK_LABELS: Readonly<Record<DayMark, string>> = {
  present: 'Present',
  half_day: 'Half day',
  paid_leave: 'Paid leave',
  absent_unpaid: 'Unpaid absence',
  weekly_off: 'Weekly off',
  holiday: 'Holiday',
}
export const METHOD_LABELS: Readonly<Record<string, string>> = {
  cash: 'Cash',
  upi: 'UPI',
  bank_transfer: 'Bank transfer',
  other: 'Other',
}
export const SALARY_METHODS = ['cash', 'upi', 'bank_transfer'] as const
export const EXPENSE_METHODS = [...SALARY_METHODS, 'other'] as const
export const CATEGORY_LABELS: Readonly<Record<string, string>> = {
  staff_welfare: 'Staff welfare',
  uniform: 'Uniform',
  travel: 'Travel',
  training: 'Training',
  other: 'Other',
}
export const SALARY_STATUS_LABELS: Readonly<Record<SalaryStatus, string>> = {
  invalid_balance: 'Check balance',
  not_payable: 'Nothing to pay',
  unpaid: 'Unpaid',
  partially_paid: 'Partly paid',
  paid: 'Paid',
}

// ---------------------------------------------------------------------------
// Dates and times
// ---------------------------------------------------------------------------

export const lastDayOfMonth = (month: string) => addDays(addMonths(month, 1), -1)

export function formatMonth(month: string): string {
  return new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', month: 'long', year: 'numeric' }).format(
    new Date(`${month.slice(0, 7)}-01T00:00:00Z`),
  )
}

/** Value of a datetime-local input, read as India time. null when not valid. */
export function indiaDateTime(input: string): string | null {
  const match = /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):([0-5]\d)(?::00)?$/.exec(input)
  return match && isCalendarDate(match[1]) ? `${match[1]}T${match[2]}:${match[3]}:00+05:30` : null
}

/** A stored moment as the value of a datetime-local input, in India time. */
export function toDateTimeInput(timestamp: string): string {
  return new Date(Date.parse(timestamp) + 19_800_000).toISOString().slice(0, 16)
}

export const indiaDay = (timestamp: string) => toDateTimeInput(timestamp).slice(0, 10)

/** '9:05 am' */
export function formatClock(timestamp: string): string {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', hour12: true,
  }).format(new Date(timestamp))
}

/** 'Overnight' ends show their own date. */
export function describeShift(entry: Pick<AttendanceEntry, 'workDate' | 'startedAt' | 'endedAt'>): string {
  const start = formatClock(entry.startedAt)
  if (entry.endedAt === null) return `${start} – still working`
  const endDay = indiaDay(entry.endedAt)
  const end = `${formatClock(entry.endedAt)}${endDay === entry.workDate ? '' : ` (${formatCalendarDate(endDay)})`}`
  const minutes = Math.floor((Date.parse(entry.endedAt) - Date.parse(entry.startedAt)) / 60_000)
  return `${start} – ${end} • ${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`
}

/**
 * The stored moment for a date the owner picked. Today means `now`, fixed when
 * the form opened so that a retry sends the same request. An earlier day means
 * noon, but never before `notBefore` when that is on the same day.
 */
export function momentOn(day: string, now: string, notBefore: string | null): string {
  if (day === indiaDay(now)) return now
  const noon = `${day}T12:00:00+05:30`
  return notBefore !== null && indiaDay(notBefore) === day && Date.parse(notBefore) > Date.parse(noon)
    ? notBefore
    : noon
}

// ---------------------------------------------------------------------------
// Form checks: each returns a value or an error text
// ---------------------------------------------------------------------------

export type Checked<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: string }
const bad = (error: string) => ({ ok: false, error }) as const
const good = <T>(value: T) => ({ ok: true, value }) as const
const length = (value: string) => [...value].length

export function checkAmount(input: string, max: bigint | null, maxText = 'left'): Checked<bigint> {
  const parsed = parseUnitPriceToPaise(input.trim().replace(/,/g, ''))
  if (!parsed.ok) {
    if (parsed.reason === 'empty') return bad('Enter an amount.')
    if (parsed.reason === 'negative') return bad('Enter an amount above zero.')
    if (parsed.reason === 'too_many_decimals') return bad('Use at most 2 decimal places.')
    if (parsed.reason === 'out_of_range') return bad('This amount is too large.')
    return bad('Enter an amount such as 1500 or 1500.50.')
  }
  if (parsed.value === 0n) return bad('Enter an amount above zero.')
  if (max !== null && parsed.value > max) return bad(`Only ${formatPaiseInr(max)} is ${maxText}.`)
  return good(parsed.value)
}

export function checkReason(input: string): Checked<string> {
  const value = input.trim()
  if (value === '') return bad('Enter a reason.')
  return length(value) > MAX_REASON_LENGTH ? bad(`Use ${MAX_REASON_LENGTH} characters or fewer.`) : good(value)
}

export function checkOptional(input: string, max: number): Checked<string | null> {
  const value = input.trim()
  return length(value) > max ? bad(`Use ${max} characters or fewer.`) : good(value === '' ? null : value)
}

export function checkPastDay(input: string, earliest: string | null, today: string): Checked<string> {
  if (!isCalendarDate(input)) return bad('Enter a valid date.')
  if (input > today) return bad('The date cannot be in the future.')
  if (earliest !== null && input < earliest) return bad(`Choose ${formatCalendarDate(earliest)} or later.`)
  return good(input)
}

/** `needsEnd` is false only when correcting a shift that is still running. */
export function checkShift(
  form: { readonly start: string; readonly end: string },
  needsEnd: boolean,
  now: string,
): { readonly start?: string; readonly end?: string; readonly value: { startedAt: string; endedAt: string | null } | null } {
  const startedAt = indiaDateTime(form.start)
  const endedAt = form.end === '' && !needsEnd ? null : indiaDateTime(form.end)
  const errors: { start?: string; end?: string } = {}
  if (startedAt === null) errors.start = 'Enter a start date and time.'
  else if (Date.parse(startedAt) > Date.parse(now)) errors.start = 'The start cannot be in the future.'
  if (endedAt === null) {
    if (needsEnd || form.end !== '') errors.end = 'Enter an end date and time.'
  } else if (Date.parse(endedAt) > Date.parse(now)) errors.end = 'The end cannot be in the future.'
  else if (startedAt !== null) {
    const worked = Date.parse(endedAt) - Date.parse(startedAt)
    if (worked <= 0) errors.end = 'The end must be after the start.'
    else if (worked > 86_400_000) errors.end = 'A shift can be at most 24 hours long.'
  }
  return { ...errors, value: startedAt === null || errors.start || errors.end ? null : { startedAt, endedAt } }
}

// ---------------------------------------------------------------------------
// Attendance
// ---------------------------------------------------------------------------

export function latestMarks(marks: readonly DayMarkRecord[]): Map<string, DayMarkRecord> {
  const latest = new Map<string, DayMarkRecord>()
  for (const mark of marks) {
    if ((latest.get(mark.employeeId)?.revision ?? 0) < mark.revision) latest.set(mark.employeeId, mark)
  }
  for (const [id, mark] of latest) if (mark.mark === 'cleared') latest.delete(id)
  return latest
}

export const employedBetween = (
  employee: Pick<EmployeeRecord, 'joinedOn' | 'deactivatedOn'>, from: string, to: string,
) => employee.joinedOn <= to && (employee.deactivatedOn === null || employee.deactivatedOn >= from)

// ---------------------------------------------------------------------------
// Payroll
// ---------------------------------------------------------------------------

export type NextPayroll =
  | { readonly kind: 'draft'; readonly run: PayrollRun }
  /** Months are finalized in order, so there is only one possible next month. */
  | { readonly kind: 'next'; readonly month: string; readonly hasEnded: boolean }
  /** Nothing finalized yet: the owner picks the first month, which has ended. */
  | { readonly kind: 'first'; readonly latestMonth: string }

export function nextPayroll(runs: readonly PayrollRun[], today: string): NextPayroll {
  const draft = runs.find((run) => run.status === 'draft')
  if (draft) return { kind: 'draft', run: draft }
  const last = runs.reduce<string | null>((month, run) => (month === null || run.month > month ? run.month : month), null)
  if (last === null) return { kind: 'first', latestMonth: addMonths(`${today.slice(0, 7)}-01`, -1) }
  const month = addMonths(last, 1)
  return { kind: 'next', month, hasEnded: lastDayOfMonth(month) < today }
}

export function owedByRun(balances: readonly SalaryBalance[]): Map<string, bigint> {
  const owed = new Map<string, bigint>()
  for (const b of balances) owed.set(b.runId, (owed.get(b.runId) ?? 0n) + b.owedPaise)
  return owed
}

/** 'SAL-000001 • 5 Jan 2027 • UPI • 1234' */
export const describePayment = (p: {
  readonly number: string; readonly paidAt: string; readonly method: string; readonly reference: string | null
}) =>
  [p.number, formatCalendarDate(indiaDay(p.paidAt)), METHOD_LABELS[p.method] ?? p.method, p.reference].filter(Boolean).join(' • ')

/** What is left of a payment after its reversals. */
export function remainingOf(
  payment: { readonly id: string; readonly amountPaise: bigint }, reversals: readonly PaymentReversal[],
): bigint {
  return reversals.reduce((left, r) => (r.paymentId === payment.id ? left - r.amountPaise : left), payment.amountPaise)
}

// ---------------------------------------------------------------------------
// Expenses
// ---------------------------------------------------------------------------

export type ExpenseFilter = 'all' | 'to_decide' | 'to_pay' | 'business_paid'

export interface ExpenseStatus {
  readonly label: string
  readonly tone: 'neutral' | 'success' | 'warning' | 'accent'
}

export function expenseStatus(expense: StaffExpense): ExpenseStatus {
  if (expense.isVoided) return { label: 'Voided', tone: 'neutral' }
  if (expense.funding === 'business_paid') {
    if (expense.refundedPaise === 0n) return { label: 'Paid by business', tone: 'success' }
    return { label: expense.refundedPaise === expense.amountPaise ? 'Refunded' : 'Partly refunded', tone: 'accent' }
  }
  switch (expense.approvalStatus) {
    case 'pending':
      return { label: 'Needs decision', tone: 'warning' }
    case 'rejected':
      return { label: 'Rejected', tone: 'neutral' }
    case 'withdrawn':
      return { label: 'Withdrawn', tone: 'neutral' }
    default:
      if (expense.owedPaise === 0n) return { label: 'Reimbursed', tone: 'success' }
      return { label: expense.reimbursedPaise === 0n ? 'To reimburse' : 'Partly reimbursed', tone: 'warning' }
  }
}

export type ExpenseAction = 'decide' | 'withdraw' | 'reimburse' | 'refund' | 'void'

/** What migration 010 allows for this expense right now. */
export function expenseActions(expense: StaffExpense): ExpenseAction[] {
  if (expense.isVoided) return []
  if (expense.funding === 'business_paid') {
    const actions: ExpenseAction[] = expense.refundedPaise < expense.amountPaise ? ['refund'] : []
    return expense.refundedPaise === 0n ? [...actions, 'void'] : actions
  }
  if (expense.approvalStatus === 'pending') return ['decide', 'withdraw', 'void']
  if (expense.approvalStatus !== 'approved') return []
  const actions: ExpenseAction[] = expense.owedPaise > 0n ? ['reimburse'] : []
  return expense.reimbursedPaise === 0n ? [...actions, 'void'] : actions
}

export function filterExpenses(
  expenses: readonly StaffExpense[],
  filter: ExpenseFilter,
  search: string,
  nameOf: (employeeId: string | null) => string,
): StaffExpense[] {
  const words = search.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean)
  return expenses.filter((expense) => {
    if (filter === 'to_decide' && (expense.isVoided || expense.approvalStatus !== 'pending')) return false
    if (filter === 'to_pay' && expense.owedPaise <= 0n) return false
    if (filter === 'business_paid' && expense.funding !== 'business_paid') return false
    const text = [expense.number, CATEGORY_LABELS[expense.category], expense.description, expense.receiptRef, nameOf(expense.employeeId)]
      .join(' ').toLocaleLowerCase()
    return words.every((word) => text.includes(word))
  })
}

export function expenseTotals(expenses: readonly StaffExpense[]) {
  const waiting = expenses.filter((e) => !e.isVoided && e.approvalStatus === 'pending')
  return {
    waitingCount: waiting.length,
    waitingPaise: waiting.reduce((total, e) => total + e.amountPaise, 0n),
    owedPaise: expenses.reduce((total, e) => total + e.owedPaise, 0n),
  }
}
