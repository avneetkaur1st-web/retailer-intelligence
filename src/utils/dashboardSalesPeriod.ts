// Pure IST (+05:30) period helpers and bigint ratio formatters for the
// Stage 9 Phase 6 Retailer Dashboard live sales analytics section.
//
// Design rules:
// - All calendar boundaries use explicit IST (+05:30) integer date math so
//   results are independent of the host/browser local timezone.
// - Ranges delegate directly to salesAnalyticsService's dayRange and checkRange
//   contracts rather than duplicating ISO-offset or 366-day limit logic.
// - Gross margin percentages and payment shares use exact bigint arithmetic
//   (tenths of a percent, 1000n = 100.0%). Floating-point arithmetic is never
//   used on monetary values.

import {
  checkRange,
  dayRange,
  MAX_RANGE_DAYS,
  type RangeProblem,
  type SalesAnalyticsSummary,
  type SalesRange,
} from '../services/salesAnalyticsService.ts'
import { PAYMENT_METHODS, type PaymentMethod } from '../types/sales.ts'

export const IST_UTC_OFFSET = '+05:30'
export const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000
export const MAX_CUSTOM_RANGE_DAYS = MAX_RANGE_DAYS

export type DashboardSalesPeriodPreset = 'today' | '7d' | '30d' | 'mtd' | 'custom'
export type DashboardSalesFixedPreset = Exclude<DashboardSalesPeriodPreset, 'custom'>

export const DEFAULT_DASHBOARD_SALES_PRESET: DashboardSalesPeriodPreset = '30d'

export const DASHBOARD_SALES_PERIOD_OPTIONS: readonly {
  readonly value: DashboardSalesPeriodPreset
  readonly label: string
}[] = [
  { value: 'today', label: 'Today' },
  { value: '7d', label: '7D' },
  { value: '30d', label: '30D' },
  { value: 'mtd', label: 'MTD' },
  { value: 'custom', label: 'Custom' },
]

export interface CalendarDateBounds {
  readonly fromDate: string
  readonly toDate: string
}

export type CustomDateRangeResult =
  | {
      readonly ok: true
      readonly range: SalesRange
      readonly days: number
    }
  | {
      readonly ok: false
      readonly problems: readonly RangeProblem[]
      readonly message: string
    }

export interface PaymentMethodShare {
  readonly method: PaymentMethod
  readonly count: number
  readonly totalPaise: bigint
  readonly paidPaise: bigint
  /** Share of total billed revenue in tenths of a percent (1000n = 100.0%); null when revenue <= 0n. */
  readonly shareTenths: bigint | null
  readonly shareLabel: string
}

const MS_PER_DAY = 86_400_000
const PERCENT_TENTHS_SCALE = 1000n
const YMD_RE = /^(\d{4})-(\d{2})-(\d{2})$/

function formatYmdFromUtc(date: Date): string {
  const year = String(date.getUTCFullYear()).padStart(4, '0')
  const month = String(date.getUTCMonth() + 1).padStart(2, '0')
  const day = String(date.getUTCDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function parseStrictUtcMidnightMs(dateText: string): number | null {
  const trimmed = dateText.trim()
  if (dayRange(trimmed, 1, IST_UTC_OFFSET) === null) return null
  const match = YMD_RE.exec(trimmed)
  if (match === null) return null
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
}

/**
 * Converts a Date or epoch millisecond timestamp to an IST (+05:30)
 * calendar date string (`YYYY-MM-DD`), or null if the input is not finite.
 */
export function toIstDateString(now: Date | number = Date.now()): string | null {
  const epochMs = typeof now === 'number' ? now : now.getTime()
  if (!Number.isFinite(epochMs)) return null
  return formatYmdFromUtc(new Date(epochMs + IST_OFFSET_MS))
}

/**
 * Returns the IST (+05:30) calendar date string (`YYYY-MM-DD`) for `now`.
 * Throws a RangeError when `now` is invalid.
 */
export function getIstDateString(now: Date | number = Date.now()): string {
  const formatted = toIstDateString(now)
  if (formatted === null) {
    throw new RangeError('Invalid reference timestamp for IST date calculation.')
  }
  return formatted
}

/**
 * Shifts a strict calendar `YYYY-MM-DD` date by an integer number of days
 * using UTC integer arithmetic (immune to local/DST timezone shifts).
 */
export function shiftIstCalendarDate(date: string, deltaDays: number): string | null {
  if (!Number.isInteger(deltaDays)) return null
  const utcMs = parseStrictUtcMidnightMs(date)
  if (utcMs === null) return null
  return formatYmdFromUtc(new Date(utcMs + deltaDays * MS_PER_DAY))
}

function resolveIstCalendarDate(nowOrIstDate: Date | number | string = Date.now()): string | null {
  if (typeof nowOrIstDate === 'string') {
    const trimmed = nowOrIstDate.trim()
    return parseStrictUtcMidnightMs(trimmed) === null ? null : trimmed
  }
  return toIstDateString(nowOrIstDate)
}

/**
 * Returns the inclusive IST calendar bounds (`fromDate`..`toDate`) for a fixed
 * dashboard preset relative to `nowOrIstDate` (defaults to current IST date).
 */
export function getPresetCalendarBounds(
  preset: DashboardSalesFixedPreset,
  nowOrIstDate: Date | number | string = Date.now(),
): CalendarDateBounds | null {
  const istDate = resolveIstCalendarDate(nowOrIstDate)
  if (istDate === null) return null

  switch (preset) {
    case 'today':
      return { fromDate: istDate, toDate: istDate }
    case '7d': {
      const fromDate = shiftIstCalendarDate(istDate, -6)
      return fromDate === null ? null : { fromDate, toDate: istDate }
    }
    case '30d': {
      const fromDate = shiftIstCalendarDate(istDate, -29)
      return fromDate === null ? null : { fromDate, toDate: istDate }
    }
    case 'mtd':
      return { fromDate: `${istDate.slice(0, 7)}-01`, toDate: istDate }
  }
}

/**
 * Builds an authoritative half-open IST (+05:30) `SalesRange` (`[from, to)`)
 * for Today, 7D, 30D, or MTD using `dayRange`.
 */
export function getPresetSalesRange(
  preset: DashboardSalesFixedPreset,
  nowOrIstDate: Date | number | string = Date.now(),
): SalesRange | null {
  const bounds = getPresetCalendarBounds(preset, nowOrIstDate)
  if (bounds === null) return null

  switch (preset) {
    case 'today':
      return dayRange(bounds.fromDate, 1, IST_UTC_OFFSET)
    case '7d':
      return dayRange(bounds.fromDate, 7, IST_UTC_OFFSET)
    case '30d':
      return dayRange(bounds.fromDate, 30, IST_UTC_OFFSET)
    case 'mtd': {
      const dayOfMonth = Number(bounds.toDate.slice(8, 10))
      return dayRange(bounds.fromDate, dayOfMonth, IST_UTC_OFFSET)
    }
  }
}

function formatCustomRangeErrorMessage(problems: readonly RangeProblem[]): string {
  const hasInvalidFrom = problems.includes('invalid_from')
  const hasInvalidTo = problems.includes('invalid_to')
  if (hasInvalidFrom && hasInvalidTo) {
    return 'Choose valid start and end dates.'
  }
  if (hasInvalidFrom) {
    return 'Choose a valid start date.'
  }
  if (hasInvalidTo) {
    return 'Choose a valid end date.'
  }
  if (problems.includes('empty_range')) {
    return 'End date must be on or after the start date.'
  }
  if (problems.includes('range_too_long')) {
    return `Choose a custom range of at most ${MAX_RANGE_DAYS} days.`
  }
  return 'Choose a valid date range.'
}

/**
 * Validates inclusive IST calendar `fromDate` and `toDate` (`YYYY-MM-DD`) and
 * converts them into an authoritative `[from, to)` `SalesRange` using `dayRange`
 * and `checkRange` (enforcing `MAX_RANGE_DAYS` = 366).
 */
export function validateCustomDateRange(fromDate: string, toDate: string): CustomDateRangeResult {
  const fromSingle = dayRange(fromDate.trim(), 1, IST_UTC_OFFSET)
  const toSingle = dayRange(toDate.trim(), 1, IST_UTC_OFFSET)

  const candidate: SalesRange = {
    from: fromSingle?.from ?? '',
    to: toSingle?.to ?? '',
  }

  const problems = checkRange(candidate)
  if (problems.length > 0) {
    return {
      ok: false,
      problems,
      message: formatCustomRangeErrorMessage(problems),
    }
  }

  const fromMs = parseStrictUtcMidnightMs(fromDate)
  const toMs = parseStrictUtcMidnightMs(toDate)
  const days =
    fromMs !== null && toMs !== null ? Math.trunc((toMs - fromMs) / MS_PER_DAY) + 1 : 0

  return {
    ok: true,
    range: candidate,
    days,
  }
}

/**
 * Computes `(numerator / denominator)` in tenths of a percent (`1000n` = `100.0%`)
 * using exact bigint arithmetic with half-away-from-zero rounding.
 * Returns `null` when `denominator <= 0n`.
 */
export function calculatePercentTenths(numerator: bigint, denominator: bigint): bigint | null {
  if (denominator <= 0n) return null
  if (numerator === 0n) return 0n

  const negative = numerator < 0n
  const absNum = negative ? -numerator : numerator
  const rounded = (absNum * PERCENT_TENTHS_SCALE * 2n + denominator) / (2n * denominator)
  if (rounded === 0n) return 0n
  return negative ? -rounded : rounded
}

/**
 * Formats integer tenths of a percent (`254n` -> `'25.4%'`, `-125n` -> `'-12.5%'`),
 * returning `'—'` when null.
 */
export function formatPercentTenths(tenths: bigint | null): string {
  if (tenths === null) return '—'
  const negative = tenths < 0n
  const absTenths = negative ? -tenths : tenths
  const whole = absTenths / 10n
  const frac = absTenths % 10n
  return `${negative ? '-' : ''}${whole}.${frac}%`
}

/**
 * Computes gross margin in tenths of a percent from recorded sale snapshots
 * (`grossProfitPaise / revenuePaise`), returning `null` when `revenuePaise <= 0n`.
 */
export function calculateGrossMarginTenths(
  grossProfitPaise: bigint,
  revenuePaise: bigint,
): bigint | null {
  return calculatePercentTenths(grossProfitPaise, revenuePaise)
}

/**
 * Formats gross margin percentage safely (e.g., `'25.0%'`, `'-10.5%'`, or `'—'` for zero revenue).
 */
export function formatGrossMarginPercent(grossProfitPaise: bigint, revenuePaise: bigint): string {
  return formatPercentTenths(calculateGrossMarginTenths(grossProfitPaise, revenuePaise))
}

/**
 * Allocates percentage shares (in tenths of a percent, `1000n = 100.0%`) across
 * non-negative bigint parts without floating-point or rounding-sum drift.
 *
 * When `parts` partition `total` (`sum(parts) === total > 0n`), Hamilton's largest-remainder
 * method in bigint ensures the allocated shares sum to exact `1000n` (`100.0%`)
 * while never assigning a non-zero share to a `0n` bucket.
 */
export function allocatePercentTenths(
  parts: readonly bigint[],
  total: bigint,
): readonly (bigint | null)[] {
  if (total <= 0n) {
    return parts.map(() => null)
  }

  let sum = 0n
  let hasNegative = false
  for (const part of parts) {
    if (part < 0n) {
      hasNegative = true
      break
    }
    sum += part
  }

  if (hasNegative || sum !== total) {
    return parts.map((part) => (part < 0n ? null : calculatePercentTenths(part, total)))
  }

  const floors: bigint[] = []
  const remainders: { readonly index: number; readonly rem: bigint; readonly part: bigint }[] = []
  let allocated = 0n

  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i]
    if (part === 0n) {
      floors.push(0n)
      continue
    }
    const scaled = part * PERCENT_TENTHS_SCALE
    const floor = scaled / total
    const rem = scaled % total
    floors.push(floor)
    allocated += floor
    remainders.push({ index: i, rem, part })
  }

  let leftover = PERCENT_TENTHS_SCALE - allocated
  if (leftover > 0n && remainders.length > 0) {
    remainders.sort((a, b) => {
      if (a.rem !== b.rem) return a.rem > b.rem ? -1 : 1
      if (a.part !== b.part) return a.part > b.part ? -1 : 1
      return a.index - b.index
    })
    for (let i = 0; i < remainders.length && leftover > 0n; i += 1) {
      floors[remainders[i].index] += 1n
      leftover -= 1n
    }
  }

  return floors
}

/**
 * Computes exact payment-method revenue shares (`cash`, `upi`, `card`, `credit`)
 * in tenths of a percent from a `SalesAnalyticsSummary` without rounding-sum drift.
 */
export function calculatePaymentMethodShares(
  summary: Pick<SalesAnalyticsSummary, 'revenuePaise' | 'byMethod'>,
): readonly PaymentMethodShare[] {
  const parts = PAYMENT_METHODS.map((method) => summary.byMethod[method].totalPaise)
  const shares = allocatePercentTenths(parts, summary.revenuePaise)

  return PAYMENT_METHODS.map((method, index) => {
    const bucket = summary.byMethod[method]
    const shareTenths = shares[index] ?? null
    return {
      method,
      count: bucket.count,
      totalPaise: bucket.totalPaise,
      paidPaise: bucket.paidPaise,
      shareTenths,
      shareLabel: formatPercentTenths(shareTenths),
    }
  })
}
