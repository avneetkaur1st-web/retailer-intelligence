// Small sums and words for the staff screens. They only arrange what is
// already recorded; pay, balances and reports are calculated elsewhere.

import type { EmployeeWithSalary } from '../types/staff.ts'
import type { AttendanceDay, AttendanceEntry, DayMarkRecord } from '../types/staffAttendance.ts'
import type { StaffExpense } from '../types/staffExpenses.ts'
import type { PayrollRunDetails } from '../types/staffPayroll.ts'
import type { CalculatedReport, ReportFigure, ReportType } from '../types/staffReports.ts'
import { formatClock, MARK_LABELS } from './staffOperations.ts'

/** 'Asha Rao' -> 'AR' */
export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean)
  const picked = words.length > 1 ? [words[0], words[words.length - 1]] : words
  return picked.map((word) => [...word][0]).join('').toLocaleUpperCase()
}

/** Whole percent of `part` in `whole`, between 0 and 100. */
export function percentOf(part: bigint, whole: bigint): number {
  if (whole <= 0n || part <= 0n) return 0
  return part >= whole ? 100 : Number((part * 1000n) / whole) / 10
}

// ---------------------------------------------------------------------------
// Attendance
// ---------------------------------------------------------------------------

/** What is known about someone's day, or null when nothing is recorded. */
export function dayStatus(employeeId: string, day: AttendanceDay): { label: string; isWorking: boolean } | null {
  if (day.openEntries.some((e) => e.employeeId === employeeId)) return { label: 'At work now', isWorking: true }
  const mark = day.marks.get(employeeId)
  if (mark && mark.mark !== 'cleared') return { label: MARK_LABELS[mark.mark], isWorking: false }
  const ends = day.entries
    .filter((e) => e.employeeId === employeeId && !e.isVoided && e.endedAt !== null)
    .map((e) => e.endedAt as string)
    .sort((a, b) => Date.parse(a) - Date.parse(b))
  const last = ends.at(-1)
  return last === undefined ? null : { label: `Finished ${formatClock(last)}`, isWorking: false }
}

const DAY_MINUTES = 1440
const midnight = (day: string) => Date.parse(`${day}T00:00:00+05:30`)

/**
 * Minutes from midnight at the start and end of a shift. One still running ends
 * at `now`, but never later than its own day.
 */
export function shiftMinutes(entry: Pick<AttendanceEntry, 'startedAt' | 'endedAt'>, day: string, now: number) {
  const start = (Date.parse(entry.startedAt) - midnight(day)) / 60_000
  const end =
    entry.endedAt === null
      ? Math.min((now - midnight(day)) / 60_000, DAY_MINUTES)
      : (Date.parse(entry.endedAt) - midnight(day)) / 60_000
  return { start, end: Math.max(start, end) }
}

export interface DayAxis {
  /** Whole hours; more than 24 for a shift that ends the next day. */
  readonly from: number
  readonly to: number
  readonly ticks: readonly number[]
}

/** 8 am to 10 pm, made longer when a shift needs it. */
export function dayAxis(shifts: readonly { readonly start: number; readonly end: number }[]): DayAxis {
  const from = Math.min(8, ...shifts.map((s) => Math.floor(s.start / 60)))
  const to = Math.max(22, ...shifts.map((s) => Math.ceil(s.end / 60)))
  const step = [2, 3, 4, 6].find((hours) => (to - from) / hours <= 7) ?? 8
  const ticks: number[] = []
  for (let hour = from; hour <= to; hour += step) ticks.push(hour)
  return { from, to, ticks }
}

/** Position on the axis in percent. */
export const axisPercent = (minutes: number, axis: DayAxis) =>
  Math.min(100, Math.max(0, ((minutes / 60 - axis.from) / (axis.to - axis.from)) * 100))

/** 13 -> '1 pm' */
export const hourLabel = (hour: number) => `${hour % 12 === 0 ? 12 : hour % 12} ${hour % 24 < 12 ? 'am' : 'pm'}`

/** 625 -> '10h 25m' */
export function formatMinutes(minutes: number): string {
  const whole = Math.max(0, Math.floor(minutes))
  return `${Math.floor(whole / 60)}h ${String(whole % 60).padStart(2, '0')}m`
}

/**
 * Minutes worked by one person. A running shift counts up to `now` today; on an
 * earlier day it is left out, because its end is not known.
 */
export function workedMinutes(entries: readonly AttendanceEntry[], day: string, now: number, isToday: boolean): number {
  return entries
    .filter((e) => !e.isVoided && (e.endedAt !== null || isToday))
    .reduce((total, e) => {
      const { start, end } = shiftMinutes(e, day, now)
      return total + end - start
    }, 0)
}

/** People with neither a shift nor a mark. */
export function countNotMarked(
  employees: readonly Pick<EmployeeWithSalary, 'id'>[],
  entries: readonly AttendanceEntry[],
  marks: ReadonlyMap<string, DayMarkRecord>,
): number {
  return employees.filter((e) => !marks.has(e.id) && !entries.some((x) => x.employeeId === e.id && !x.isVoided)).length
}

// ---------------------------------------------------------------------------
// Payroll and expenses
// ---------------------------------------------------------------------------

/** Totals of the saved balances of one payroll. */
export function runTotals({ balances }: Pick<PayrollRunDetails, 'balances'>) {
  const total = (of: (b: PayrollRunDetails['balances'][number]) => bigint) => balances.reduce((sum, b) => sum + of(b), 0n)
  return {
    adjustmentsPaise: total((b) => b.adjustmentsPaise),
    toPayPaise: total((b) => b.entitlementPaise),
    paidPaise: total((b) => b.paidPaise),
    owedPaise: total((b) => b.owedPaise),
  }
}

/**
 * Spent on staff in one month beyond salaries, by expense date: business
 * payments and approved claims. Refunds are not taken off.
 */
export function monthSpending(expenses: readonly StaffExpense[], month: string) {
  const counted = expenses.filter((e) => !e.isVoided && e.expenseDate.slice(0, 7) === month.slice(0, 7))
  const businessPaise = counted
    .filter((e) => e.funding === 'business_paid')
    .reduce((total, e) => total + e.amountPaise, 0n)
  const claimsPaise = counted
    .filter((e) => e.approvalStatus === 'approved')
    .reduce((total, e) => total + (e.approvedPaise ?? 0n), 0n)
  return { businessPaise, totalPaise: businessPaise + claimsPaise }
}

// ---------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------

const MAIN_FIGURE: Readonly<Record<ReportType, string>> = {
  net_operating_profit: 'profit.net_operating',
  operating_expenses: 'expenses.total',
  payroll_register: 'payroll.cost',
  salary_history: 'salary.net',
  staff_expenses: 'expenses.total',
  staff_cash: 'cash.total',
  balances_owed: 'owed.total',
  attendance_summary: 'attendance.worked',
}

/** The one figure shown large at the top of a report. */
export const mainFigure = (report: CalculatedReport): ReportFigure | null =>
  report.figures.find((f) => f.key === MAIN_FIGURE[report.type]) ?? null

/** 'To be paid' of each month of a payroll register, oldest first. */
export function registerByMonth(report: CalculatedReport): { month: string; paise: bigint }[] {
  const table = report.type === 'payroll_register' ? report.tables.find((t) => t.key === 'register') : undefined
  if (!table) return []
  const month = table.columns.findIndex((c) => c.key === 'month')
  const amount = table.columns.findIndex((c) => c.key === 'entitlement')
  const totals = new Map<string, bigint>()
  for (const { cells } of table.rows) {
    totals.set(String(cells[month]), (totals.get(String(cells[month])) ?? 0n) + BigInt(cells[amount]))
  }
  return [...totals].sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, paise]) => ({ month: key, paise }))
}
