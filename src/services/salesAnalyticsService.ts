// Stage 9 sales analytics: exact totals for one business over a bounded period.
//
// Schema facts this relies on (migration 004):
//   - public.sales holds total_amount, amount_paid, total_cost (numeric 14,2),
//     payment_method (cash/upi/card/credit), payment_status (paid/unpaid).
//   - record_sale computes total_cost as the sum of line costs (quantity x the
//     unit_cost snapshot) and checks before commit that the header totals equal
//     the sum of the stored lines; triggers forbid UPDATE and DELETE. So header
//     cost and gross profit are verified snapshots, not estimates.
//   - Khata (credit) sales are stored unpaid with amount_paid = 0.
//   - There is no aggregate function: analytics read every sale in the period
//     (read-only, RLS applies, business_id filter on every query) and add them
//     up in exact bigint paise.
//
// A total is reported only when every sale in the period was read: the exact
// row count is taken before and after reading, and must equal the rows read.
// Otherwise the result is 'incomplete' and carries no totals.

import type { SupabaseClient } from '@supabase/supabase-js'
import type {
  PaymentMethod,
  PaymentMethodTotals,
  PaymentStatus,
  SaleRecord,
  SalesCursor,
  SalesRangeIncompleteReason,
  SalesTotals,
} from '../types/sales.ts'
import { PAYMENT_METHODS, PAYMENT_STATUSES } from '../types/sales.ts'
import { fetchSalesPage, normalizeFilters, timestampNanos, MAX_PAGE_SIZE, type SalesHistoryListClient } from '../hooks/useSalesHistory.ts'
import { isUuid } from '../utils/saleValidation.ts'

// ---------------------------------------------------------------------------
// Client interface (reads only)
// ---------------------------------------------------------------------------

export interface CountResponseLike {
  readonly data: unknown
  readonly error: unknown
  readonly count?: number | null
  readonly status?: number
}

export interface SalesCountQuery extends PromiseLike<CountResponseLike> {
  eq(column: string, value: string): SalesCountQuery
  gte(column: string, value: string): SalesCountQuery
  lt(column: string, value: string): SalesCountQuery
}

/** Exact row count: select('id', { count: 'exact', head: true }). */
export interface SalesCountClient {
  from(table: 'sales'): { select(columns: string, options: { count: 'exact'; head: true }): SalesCountQuery }
}

/** The list reads (shared with sales history) plus the count read. */
export type SalesAnalyticsClient = SalesHistoryListClient

/** Adapts the app's Supabase client (or null when it is not configured). */
export function asSalesAnalyticsClient(client: SupabaseClient | null): SalesAnalyticsClient | null {
  return client as unknown as SalesAnalyticsClient | null
}

// ---------------------------------------------------------------------------
// Ranges
// ---------------------------------------------------------------------------

export interface SalesRange {
  /** Inclusive start, ISO-8601 with a time zone. */
  readonly from: string
  /** Exclusive end, ISO-8601 with a time zone. */
  readonly to: string
}

export type RangeProblem = 'invalid_from' | 'invalid_to' | 'empty_range' | 'range_too_long'

/** Longest period one summary may cover (a leap year). */
export const MAX_RANGE_DAYS = 366
const NANOS_PER_DAY = 86_400n * 1_000_000_000n

export function checkRange(range: SalesRange): readonly RangeProblem[] {
  const problems: RangeProblem[] = []
  const from = typeof range?.from === 'string' ? timestampNanos(range.from) : null
  const to = typeof range?.to === 'string' ? timestampNanos(range.to) : null
  if (from === null) problems.push('invalid_from')
  if (to === null) problems.push('invalid_to')
  if (from !== null && to !== null) {
    if (from >= to) problems.push('empty_range')
    else if (to - from > BigInt(MAX_RANGE_DAYS) * NANOS_PER_DAY) problems.push('range_too_long')
  }
  return problems
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/
const OFFSET_RE = /^([+-])(\d{2}):(\d{2})$/

/**
 * Calendar days in a fixed UTC offset (India: '+05:30'), e.g.
 * dayRange('2026-12-01', 31, '+05:30') is December 2026 in IST:
 * { from: '2026-12-01T00:00:00+05:30', to: '2027-01-01T00:00:00+05:30' }.
 * Integer date arithmetic only. Returns null for invalid input.
 */
export function dayRange(startDate: string, days: number, utcOffset: string): SalesRange | null {
  const date = DATE_RE.exec(startDate)
  const offset = OFFSET_RE.exec(utcOffset)
  if (date === null || offset === null || !Number.isInteger(days) || days < 1 || days > MAX_RANGE_DAYS) return null
  const [y, m, d] = [Number(date[1]), Number(date[2]), Number(date[3])]
  const start = Date.UTC(y, m - 1, d)
  const check = new Date(start)
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) return null
  if (Number(offset[2]) > 14 || Number(offset[3]) > 59) return null
  const end = new Date(start + days * 86_400_000)
  const ymd = (t: Date) =>
    `${String(t.getUTCFullYear()).padStart(4, '0')}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(t.getUTCDate()).padStart(2, '0')}`
  return { from: `${ymd(check)}T00:00:00${utcOffset}`, to: `${ymd(end)}T00:00:00${utcOffset}` }
}

// ---------------------------------------------------------------------------
// Totals
// ---------------------------------------------------------------------------

export interface PaymentStatusTotals {
  readonly count: number
  readonly totalPaise: bigint
  readonly paidPaise: bigint
}

export interface SalesAnalyticsSummary extends SalesTotals {
  readonly byStatus: Readonly<Record<PaymentStatus, PaymentStatusTotals>>
  /** revenue / count, rounded half up to the paisa; null when no sales. */
  readonly averageSalePaise: bigint | null
}

function emptyMethodTotals(): Record<PaymentMethod, PaymentMethodTotals> {
  const totals = {} as Record<PaymentMethod, PaymentMethodTotals>
  for (const method of PAYMENT_METHODS) totals[method] = { count: 0, totalPaise: 0n, paidPaise: 0n }
  return totals
}

function emptyStatusTotals(): Record<PaymentStatus, PaymentStatusTotals> {
  const totals = {} as Record<PaymentStatus, PaymentStatusTotals>
  for (const status of PAYMENT_STATUSES) totals[status] = { count: 0, totalPaise: 0n, paidPaise: 0n }
  return totals
}

/**
 * Adds up validated sales in exact paise.
 *   revenue:   sum of total_amount (what was sold, paid or not)
 *   collected: sum of amount_paid (Khata contributes 0)
 *   unpaid Khata: sum of total_amount - amount_paid over unpaid sales
 *   cost / gross profit: from the verified total_cost snapshots
 */
export function summarizeSales(sales: readonly SaleRecord[]): SalesAnalyticsSummary {
  const byMethod = emptyMethodTotals()
  const byStatus = emptyStatusTotals()
  let revenue = 0n
  let collected = 0n
  let unpaidKhata = 0n
  let cost = 0n
  for (const sale of sales) {
    revenue += sale.totalPaise
    collected += sale.amountPaidPaise
    cost += sale.totalCostPaise
    if (sale.paymentStatus === 'unpaid') unpaidKhata += sale.totalPaise - sale.amountPaidPaise
    const m = byMethod[sale.paymentMethod]
    byMethod[sale.paymentMethod] = { count: m.count + 1, totalPaise: m.totalPaise + sale.totalPaise, paidPaise: m.paidPaise + sale.amountPaidPaise }
    const s = byStatus[sale.paymentStatus]
    byStatus[sale.paymentStatus] = { count: s.count + 1, totalPaise: s.totalPaise + sale.totalPaise, paidPaise: s.paidPaise + sale.amountPaidPaise }
  }
  const count = BigInt(sales.length)
  return {
    saleCount: sales.length,
    revenuePaise: revenue,
    collectedPaise: collected,
    unpaidKhataPaise: unpaidKhata,
    costPaise: cost,
    grossProfitPaise: revenue - cost,
    byMethod,
    byStatus,
    averageSalePaise: count === 0n ? null : (revenue * 2n + count) / (count * 2n),
  }
}

// ---------------------------------------------------------------------------
// Reading a whole period
// ---------------------------------------------------------------------------

/** More sales than this in one period are not summarised (reported incomplete). */
export const DEFAULT_ROW_CAP = 10_000

export const ANALYTICS_MESSAGES = {
  count_failed: 'Sales totals could not be loaded. Try again.',
  page_error: 'Some sales could not be loaded, so totals are not shown. Try again.',
  row_cap_exceeded: 'This period has too many sales to total here. Choose a shorter period.',
  count_changed: 'Sales were recorded while the totals were loading, so totals are not shown. Try again.',
  business_changed: 'The store changed while the totals were loading.',
} as const

export type SalesAnalyticsResult =
  | { readonly status: 'complete'; readonly asOf: string; readonly summary: SalesAnalyticsSummary; readonly rows: readonly SaleRecord[] }
  | {
      readonly status: 'incomplete'
      readonly reason: SalesRangeIncompleteReason
      readonly loadedCount: number
      /** Customer-safe message; never database text. */
      readonly error: string | null
    }
  | { readonly status: 'failed'; readonly reason: 'unavailable' | 'invalid_argument' | 'count_failed'; readonly error: string }

export interface SalesAnalyticsOptions {
  readonly rowCap?: number
  readonly pageSize?: number
  /** ISO time stamped on a complete result. */
  readonly now?: () => string
  /** Return true to stop early (the caller no longer wants this result). */
  readonly isCancelled?: () => boolean
}

async function countSales(client: SalesCountClient, businessId: string, range: SalesRange): Promise<number | null> {
  try {
    const response = await client
      .from('sales')
      .select('id', { count: 'exact', head: true })
      .eq('business_id', businessId)
      .gte('created_at', range.from)
      .lt('created_at', range.to)
    if (typeof response !== 'object' || response === null) return null
    if (response.error !== null && response.error !== undefined) return null
    const count = response.count
    return typeof count === 'number' && Number.isSafeInteger(count) && count >= 0 ? count : null
  } catch {
    return null
  }
}

/**
 * Reads every sale of one business in [from, to) and totals them. Complete
 * only when the exact count before and after reading equals the rows read.
 */
export async function loadSalesAnalytics(
  client: SalesAnalyticsClient | null,
  businessId: string,
  range: SalesRange,
  options: SalesAnalyticsOptions = {},
): Promise<SalesAnalyticsResult> {
  if (client === null || typeof client?.from !== 'function') {
    return { status: 'failed', reason: 'unavailable', error: 'Sales cannot be loaded because the connection is not configured.' }
  }
  if (typeof businessId !== 'string' || !isUuid(businessId) || checkRange(range).length > 0) {
    return { status: 'failed', reason: 'invalid_argument', error: 'Choose a store and a valid period.' }
  }
  const business = businessId.toLowerCase()
  const filters = normalizeFilters({ from: range.from, to: range.to })
  if (!filters.ok) return { status: 'failed', reason: 'invalid_argument', error: 'Choose a store and a valid period.' }
  const rowCap = Number.isSafeInteger(options.rowCap) && options.rowCap! > 0 ? options.rowCap! : DEFAULT_ROW_CAP
  const pageSize = Number.isInteger(options.pageSize) ? options.pageSize! : MAX_PAGE_SIZE
  const now = options.now ?? (() => new Date().toISOString())
  const cancelled = options.isCancelled ?? (() => false)
  const counter = client as unknown as SalesCountClient

  const before = await countSales(counter, business, range)
  if (before === null) return { status: 'failed', reason: 'count_failed', error: ANALYTICS_MESSAGES.count_failed }
  if (before > rowCap) {
    return { status: 'incomplete', reason: 'row_cap_exceeded', loadedCount: 0, error: ANALYTICS_MESSAGES.row_cap_exceeded }
  }

  const rows: SaleRecord[] = []
  let cursor: SalesCursor | null = null
  for (;;) {
    if (cancelled()) return { status: 'incomplete', reason: 'business_changed', loadedCount: rows.length, error: ANALYTICS_MESSAGES.business_changed }
    const page = await fetchSalesPage(client, business, filters.value, cursor, pageSize, { omitCustomer: true })
    if (!page.ok) {
      return { status: 'incomplete', reason: 'page_error', loadedCount: rows.length, error: ANALYTICS_MESSAGES.page_error }
    }
    rows.push(...page.sales)
    if (rows.length > before || rows.length > rowCap) {
      return { status: 'incomplete', reason: 'count_changed', loadedCount: rows.length, error: ANALYTICS_MESSAGES.count_changed }
    }
    if (page.nextCursor === null) break
    cursor = page.nextCursor
  }

  const after = await countSales(counter, business, range)
  if (after === null) return { status: 'incomplete', reason: 'page_error', loadedCount: rows.length, error: ANALYTICS_MESSAGES.page_error }
  if (after !== before || rows.length !== before) {
    return { status: 'incomplete', reason: 'count_changed', loadedCount: rows.length, error: ANALYTICS_MESSAGES.count_changed }
  }
  if (new Set(rows.map((row) => row.id)).size !== rows.length) {
    return { status: 'incomplete', reason: 'count_changed', loadedCount: rows.length, error: ANALYTICS_MESSAGES.count_changed }
  }
  return { status: 'complete', asOf: now(), summary: summarizeSales(rows), rows }
}
