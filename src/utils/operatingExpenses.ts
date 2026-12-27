import {
  OPERATING_CATEGORY_META,
  type OperatingExpense,
  type OperatingExpenseStatus,
} from '../types/operatingExpenses.ts'
import type { Paise } from '../types/sales.ts'
import type { BadgeVariant } from '../components/ui/Badge.tsx'

export type OperatingExpenseFilter = 'all' | 'pending' | 'partially_paid' | 'paid' | 'voided' | 'recurring' | 'capital'

export function operatingExpenseStatusBadge(status: OperatingExpenseStatus): {
  readonly label: string
  readonly tone: BadgeVariant
} {
  switch (status) {
    case 'paid':
      return { label: 'Paid', tone: 'success' }
    case 'partially_paid':
      return { label: 'Partially paid', tone: 'warning' }
    case 'pending':
      return { label: 'Pending', tone: 'neutral' }
    case 'voided':
      return { label: 'Voided', tone: 'error' }
  }
}

export function filterOperatingExpenses(
  expenses: readonly OperatingExpense[],
  filter: OperatingExpenseFilter,
  query: string,
): OperatingExpense[] {
  const q = query.trim().toLowerCase()
  return expenses.filter((e) => {
    if (filter === 'pending' && e.paymentStatus !== 'pending' && e.paymentStatus !== 'partially_paid') return false
    if (filter === 'partially_paid' && e.paymentStatus !== 'partially_paid') return false
    if (filter === 'paid' && e.paymentStatus !== 'paid') return false
    if (filter === 'voided' && !e.isVoided) return false
    if (filter === 'recurring' && (!e.isRecurring || e.isVoided)) return false
    if (filter === 'capital' && (e.nature !== 'capital' || e.isVoided)) return false
    if (!q) return true
    const catLabel = OPERATING_CATEGORY_META[e.category].label.toLowerCase()
    return (
      e.number.toLowerCase().includes(q) ||
      catLabel.includes(q) ||
      (e.vendorName?.toLowerCase().includes(q) ?? false) ||
      (e.description?.toLowerCase().includes(q) ?? false) ||
      (e.receiptRef?.toLowerCase().includes(q) ?? false)
    )
  })
}

export interface OperatingExpenseSummary {
  readonly monthOperatingAccrualPaise: Paise
  readonly monthCapitalPaise: Paise
  readonly outstandingPayablePaise: Paise
  readonly activeRecurringCount: number
}

/**
 * Operational summary for a calendar month (YYYY-MM).
 * Accrual: counts operating expenses by expenseDate and void adjustments by voidDate.
 * Capital purchases are tracked separately and excluded from operating accrual.
 */
export function summarizeOperatingExpenses(
  expenses: readonly OperatingExpense[],
  currentMonthPrefix: string,
): OperatingExpenseSummary {
  let monthOperatingAccrualPaise = 0n
  let monthCapitalPaise = 0n
  let outstandingPayablePaise = 0n
  let activeRecurringCount = 0

  for (const e of expenses) {
    if (e.nature === 'operating') {
      if (e.expenseDate.startsWith(currentMonthPrefix)) {
        monthOperatingAccrualPaise += e.originalAccrualPaise
      }
      if (e.isVoided && e.voidDate?.startsWith(currentMonthPrefix)) {
        monthOperatingAccrualPaise += e.voidAdjustmentPaise
      }
    } else if (e.nature === 'capital' && !e.isVoided && e.expenseDate.startsWith(currentMonthPrefix)) {
      monthCapitalPaise += e.amountPaise
    }

    if (!e.isVoided) {
      outstandingPayablePaise += e.outstandingPaise
      if (e.isRecurring) activeRecurringCount += 1
    }
  }

  return {
    monthOperatingAccrualPaise,
    monthCapitalPaise,
    outstandingPayablePaise,
    activeRecurringCount,
  }
}

export function monthStartFromDate(dateStr: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(dateStr) ? `${dateStr.slice(0, 7)}-01` : ''
}

/** 'all', or one calendar month as YYYY-MM. */
export type OperatingExpensePeriod = 'all' | (string & {})

/** Months that have an expense or a void, plus the current one, newest first. */
export function operatingExpenseMonths(
  expenses: readonly OperatingExpense[],
  currentMonth: string,
): string[] {
  const months = new Set<string>([currentMonth])
  for (const e of expenses) {
    months.add(e.expenseDate.slice(0, 7))
    if (e.isVoided && e.voidDate) months.add(e.voidDate.slice(0, 7))
  }
  return [...months].sort().reverse()
}

/**
 * Expenses that belong to the period: dated in it, or voided in it. A void is
 * counted in its own month's total, so the entry has to be listed there too.
 */
export function operatingExpensesInPeriod(
  expenses: readonly OperatingExpense[],
  period: OperatingExpensePeriod,
): readonly OperatingExpense[] {
  if (period === 'all') return expenses
  return expenses.filter(
    (e) => e.expenseDate.startsWith(period) || (e.isVoided && (e.voidDate?.startsWith(period) ?? false)),
  )
}

/** '2026-12' is 'December 2026'. */
export function monthLabel(month: string): string {
  return new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-IN', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  })
}
