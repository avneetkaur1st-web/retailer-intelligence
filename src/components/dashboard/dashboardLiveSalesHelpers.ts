import { plural } from '../../utils/plural.ts'
// Pure display & state-resolution helpers for DashboardLiveSalesSection.tsx.
//
// Invariants enforced here:
// - Never surface summary figures unless status === 'loaded', businessId
//   matches the active store, and range matches the currently selected period.
// - Never treat unpaid Khata as collected money.
// - All money displays go through formatPaiseInr; percentages use Checkpoint 2
//   bigint helpers.

import {
  ANALYTICS_STATE_MESSAGES,
  type SalesAnalyticsSnapshot,
  type SalesAnalyticsStatus,
} from '../../hooks/useSalesAnalytics.ts'
import type { SalesAnalyticsSummary, SalesRange } from '../../services/salesAnalyticsService.ts'
import type { PaymentMethod } from '../../types/sales.ts'
import {
  allocatePercentTenths,
  calculatePercentTenths,
  formatGrossMarginPercent,
  formatPercentTenths,
  calculatePaymentMethodShares,
  type CalendarDateBounds,
  type DashboardSalesPeriodPreset,
} from '../../utils/dashboardSalesPeriod.ts'
import { formatPaiseInr } from '../../utils/money.ts'
import { isUuid } from '../../utils/saleValidation.ts'

export type SalesKpiTone = 'default' | 'accent' | 'electric-blue' | 'success' | 'warning' | 'error'

export interface ResolvedSalesAnalyticsDisplay {
  readonly status: SalesAnalyticsStatus
  /** Authoritative summary, populated strictly when status === 'loaded'. */
  readonly summary: SalesAnalyticsSummary | null
  /** Completion timestamp (ISO) strictly for 'loaded' or 'empty' of current business & period. */
  readonly asOf: string | null
  readonly loadedCount: number
  readonly message: string
  readonly canRetry: boolean
}

export interface SalesKpiModel {
  readonly id: 'revenue' | 'collected' | 'khata' | 'profit'
  readonly label: string
  readonly value: string
  readonly delta: string
  readonly valueTone: SalesKpiTone
  readonly deltaTone: SalesKpiTone
  readonly iconTone: SalesKpiTone
}

export interface PaymentMethodBreakdownRow {
  readonly method: PaymentMethod
  readonly label: string
  readonly count: number
  readonly countLabel: string
  readonly totalFormatted: string
  readonly paidFormatted: string
  readonly shareLabel: string
  readonly isCredit: boolean
}

export interface PaymentStatusBreakdownRow {
  readonly status: 'paid' | 'unpaid'
  readonly label: string
  readonly count: number
  readonly countLabel: string
  readonly billedFormatted: string
  readonly secondaryLabel: string
  readonly secondaryFormatted: string
  readonly shareLabel: string
}

const PAYMENT_LABELS: Readonly<Record<PaymentMethod, string>> = {
  cash: 'Cash',
  upi: 'UPI',
  card: 'Card',
  credit: 'Credit (Khata)',
}

const PRESET_LABELS: Readonly<Record<DashboardSalesPeriodPreset, string>> = {
  today: 'Today',
  '7d': 'Last 7 Days',
  '30d': 'Last 30 Days',
  mtd: 'Month to Date',
  custom: 'Custom',
}

export function normalizeDashboardBusinessId(businessId: string | null): string | null {
  if (typeof businessId !== 'string') return null
  const trimmed = businessId.trim()
  return isUuid(trimmed) ? trimmed.toLowerCase() : null
}

function rangesMatch(a: SalesRange | null, b: SalesRange | null): boolean {
  if (a === null || b === null) return false
  return a.from === b.from && a.to === b.to
}

function formatIncompleteMessage(snapshot: SalesAnalyticsSnapshot): string {
  const base =
    snapshot.message ??
    'Sales totals could not be verified as complete. Partial totals are hidden.'
  if (snapshot.incompleteReason === 'row_cap_exceeded') {
    return `${base} Partial totals are hidden for accuracy; try a shorter reporting period or open Sales History.`
  }
  if (snapshot.loadedCount > 0) {
    return `${base} Read ${plural(snapshot.loadedCount, 'sale')} before stopping; partial totals are hidden for accuracy.`
  }
  return `${base} Partial totals are hidden for accuracy.`
}

/**
 * Resolves the safe UI state from a `useSalesAnalytics` snapshot while hiding
 * stale figures immediately whenever the active business or selected period changes.
 */
export function resolveSalesAnalyticsDisplayState(params: {
  readonly businessId: string | null
  readonly expectedRange: SalesRange | null
  readonly customRangeError: string | null
  readonly snapshot: SalesAnalyticsSnapshot
}): ResolvedSalesAnalyticsDisplay {
  const normalizedBusinessId = normalizeDashboardBusinessId(params.businessId)
  const { snapshot, expectedRange, customRangeError } = params

  if (normalizedBusinessId === null) {
    return {
      status: 'unavailable',
      summary: null,
      asOf: null,
      loadedCount: 0,
      message: ANALYTICS_STATE_MESSAGES.no_business,
      canRetry: false,
    }
  }

  // Hide stale figures immediately on business switch before useEffect runs.
  if (snapshot.businessId !== normalizedBusinessId) {
    return {
      status: snapshot.status === 'unavailable' ? 'unavailable' : 'loading',
      summary: null,
      asOf: null,
      loadedCount: 0,
      message:
        snapshot.status === 'unavailable'
          ? (snapshot.message ?? ANALYTICS_STATE_MESSAGES.not_configured)
          : 'Loading verified sales for the selected store...',
      canRetry: false,
    }
  }

  if (customRangeError !== null) {
    return {
      status: 'invalid_range',
      summary: null,
      asOf: null,
      loadedCount: 0,
      message: customRangeError,
      canRetry: false,
    }
  }

  if (snapshot.status === 'unavailable') {
    return {
      status: 'unavailable',
      summary: null,
      asOf: null,
      loadedCount: 0,
      message: snapshot.message ?? ANALYTICS_STATE_MESSAGES.not_configured,
      canRetry: false,
    }
  }

  if (snapshot.status === 'invalid_range' || expectedRange === null) {
    return {
      status: 'invalid_range',
      summary: null,
      asOf: null,
      loadedCount: 0,
      message: snapshot.message ?? ANALYTICS_STATE_MESSAGES.choose_range,
      canRetry: false,
    }
  }

  // Hide stale figures immediately on reporting-period switch before useEffect runs.
  if (!rangesMatch(snapshot.range, expectedRange)) {
    return {
      status: 'loading',
      summary: null,
      asOf: null,
      loadedCount: 0,
      message: 'Updating sales totals for the selected period...',
      canRetry: false,
    }
  }

  switch (snapshot.status) {
    case 'loading':
      return {
        status: 'loading',
        summary: null,
        asOf: null,
        loadedCount: 0,
        message: 'Loading verified sales totals...',
        canRetry: false,
      }
    case 'empty':
      return {
        status: 'empty',
        summary: null,
        asOf: snapshot.asOf,
        loadedCount: 0,
        message: 'No verified sales were recorded during this reporting period.',
        canRetry: true,
      }
    case 'loaded':
      if (snapshot.summary === null) {
        return {
          status: 'error',
          summary: null,
          asOf: null,
          loadedCount: 0,
          message: 'Sales totals were unavailable. Retry to reload.',
          canRetry: true,
        }
      }
      return {
        status: 'loaded',
        summary: snapshot.summary,
        asOf: snapshot.asOf,
        loadedCount: snapshot.loadedCount,
        message: '',
        canRetry: true,
      }
    case 'incomplete':
      return {
        status: 'incomplete',
        summary: null,
        asOf: null,
        loadedCount: snapshot.loadedCount,
        message: formatIncompleteMessage(snapshot),
        canRetry: true,
      }
    case 'error':
      return {
        status: 'error',
        summary: null,
        asOf: null,
        loadedCount: 0,
        message: snapshot.message ?? 'Sales analytics could not be loaded right now.',
        canRetry: true,
      }
  }
}

function formatIstCalendarShort(ymd: string): string {
  const parsed = new Date(`${ymd}T00:00:00+05:30`)
  if (Number.isNaN(parsed.getTime())) return ymd
  return parsed.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  })
}

export function formatAnalyticsPeriodLabel(
  preset: DashboardSalesPeriodPreset,
  bounds: CalendarDateBounds | null,
  customDays?: number,
): string {
  const title = PRESET_LABELS[preset]
  if (bounds === null) {
    return `${title} • Choose valid IST dates (max 366 days)`
  }
  if (bounds.fromDate === bounds.toDate) {
    return `${title} • ${formatIstCalendarShort(bounds.fromDate)} (IST)`
  }
  const suffix =
    preset === 'custom' && typeof customDays === 'number' && customDays > 0
      ? `${customDays} days, IST`
      : 'IST'
  return `${title} • ${formatIstCalendarShort(bounds.fromDate)} – ${formatIstCalendarShort(bounds.toDate)} (${suffix})`
}

export function formatAsOfTimestamp(iso: string | null): string | null {
  if (iso === null || iso.trim() === '') return null
  const parsed = new Date(iso)
  if (Number.isNaN(parsed.getTime())) return iso
  const formatted = parsed.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Kolkata',
  })
  return `${formatted} IST`
}

function pluralizeSales(count: number): string {
  return `${count.toLocaleString('en-IN')} ${count === 1 ? 'sale' : 'sales'}`
}

function pluralizeBills(count: number): string {
  return `${count.toLocaleString('en-IN')} ${count === 1 ? 'bill' : 'bills'}`
}

export function buildSalesKpiModels(summary: SalesAnalyticsSummary): readonly SalesKpiModel[] {
  const collectionTenths = calculatePercentTenths(summary.collectedPaise, summary.revenuePaise)
  const collectionLabel = formatPercentTenths(collectionTenths)
  const averageSuffix =
    summary.averageSalePaise !== null
      ? ` • Avg ${formatPaiseInr(summary.averageSalePaise)}`
      : ''

  const unpaidCount = summary.byStatus.unpaid.count
  const marginLabel = formatGrossMarginPercent(summary.grossProfitPaise, summary.revenuePaise)
  const isNegativeProfit = summary.grossProfitPaise < 0n

  return [
    {
      id: 'revenue',
      label: 'Billed Sales Revenue',
      value: formatPaiseInr(summary.revenuePaise),
      delta: `${pluralizeSales(summary.saleCount)}${averageSuffix}`,
      valueTone: 'default',
      deltaTone: 'accent',
      iconTone: 'accent',
    },
    {
      id: 'collected',
      label: 'Collected Cash & Digital',
      value: formatPaiseInr(summary.collectedPaise),
      delta: `${collectionLabel} of billed`,
      valueTone: 'default',
      deltaTone: 'success',
      iconTone: 'success',
    },
    {
      id: 'khata',
      label: 'Unpaid Credit (Khata)',
      value: formatPaiseInr(summary.unpaidKhataPaise),
      delta: unpaidCount > 0 ? `${pluralizeBills(unpaidCount)} due` : 'No unpaid credit',
      valueTone: summary.unpaidKhataPaise > 0n ? 'warning' : 'default',
      deltaTone: summary.unpaidKhataPaise > 0n ? 'warning' : 'default',
      iconTone: 'warning',
    },
    {
      id: 'profit',
      label: 'Verified Gross Profit',
      value: formatPaiseInr(summary.grossProfitPaise),
      delta: `Margin ${marginLabel} • Cost ${formatPaiseInr(summary.costPaise)}`,
      valueTone: isNegativeProfit ? 'error' : 'default',
      deltaTone: isNegativeProfit ? 'error' : 'success',
      iconTone: isNegativeProfit ? 'error' : 'electric-blue',
    },
  ]
}

export function buildPaymentBreakdownRows(
  summary: SalesAnalyticsSummary,
): readonly PaymentMethodBreakdownRow[] {
  const shares = calculatePaymentMethodShares(summary)
  return shares.map((row) => ({
    method: row.method,
    label: PAYMENT_LABELS[row.method],
    count: row.count,
    countLabel: pluralizeSales(row.count),
    totalFormatted: formatPaiseInr(row.totalPaise),
    paidFormatted: formatPaiseInr(row.paidPaise),
    shareLabel: row.shareLabel,
    isCredit: row.method === 'credit',
  }))
}

export function buildPaymentStatusRows(
  summary: SalesAnalyticsSummary,
): readonly PaymentStatusBreakdownRow[] {
  const paid = summary.byStatus.paid
  const unpaid = summary.byStatus.unpaid
  const [paidShareTenths, unpaidShareTenths] = allocatePercentTenths(
    [paid.totalPaise, unpaid.totalPaise],
    summary.revenuePaise,
  )

  const unpaidOutstanding =
    unpaid.totalPaise > unpaid.paidPaise ? unpaid.totalPaise - unpaid.paidPaise : 0n

  return [
    {
      status: 'paid',
      label: 'Paid at Counter',
      count: paid.count,
      countLabel: pluralizeBills(paid.count),
      billedFormatted: formatPaiseInr(paid.totalPaise),
      secondaryLabel: 'Collected',
      secondaryFormatted: formatPaiseInr(paid.paidPaise),
      shareLabel: formatPercentTenths(paidShareTenths ?? null),
    },
    {
      status: 'unpaid',
      label: 'Unpaid Credit (Khata)',
      count: unpaid.count,
      countLabel: pluralizeBills(unpaid.count),
      billedFormatted: formatPaiseInr(unpaid.totalPaise),
      secondaryLabel: 'Outstanding',
      secondaryFormatted: formatPaiseInr(unpaidOutstanding),
      shareLabel: formatPercentTenths(unpaidShareTenths ?? null),
    },
  ]
}
