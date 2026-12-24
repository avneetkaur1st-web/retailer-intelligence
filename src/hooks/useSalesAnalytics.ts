// Stage 9 sales analytics hook: exact totals for the selected business and
// period. Read-only; a thin useSyncExternalStore wrapper around a plain
// controller so the logic can be tested without a browser.
//
// Totals are shown only for a complete read of the period. An incomplete or
// failed read shows no totals (partial sums would understate the period), only
// a customer-safe message and how many sales were read. Results that arrive
// after the business or period changed are discarded.

import { useEffect, useState, useSyncExternalStore } from 'react'
import type { SaleRecord, SalesRangeIncompleteReason } from '../types/sales.ts'
import {
  ANALYTICS_MESSAGES,
  checkRange,
  loadSalesAnalytics,
  type RangeProblem,
  type SalesAnalyticsClient,
  type SalesAnalyticsSummary,
  type SalesRange,
} from '../services/salesAnalyticsService.ts'
import { isUuid } from '../utils/saleValidation.ts'

export type SalesAnalyticsStatus =
  /** No business selected or no client configured. */
  | 'unavailable'
  /** No period chosen yet, or the period is invalid. */
  | 'invalid_range'
  | 'loading'
  /** Complete read; no sales in the period (totals are zero). */
  | 'empty'
  /** Complete read; totals cover every sale in the period. */
  | 'loaded'
  /** Some sales could not be read or changed during the read: no totals. */
  | 'incomplete'
  /** Nothing could be read: no totals. */
  | 'error'

export interface SalesAnalyticsSnapshot {
  readonly status: SalesAnalyticsStatus
  readonly businessId: string | null
  readonly range: SalesRange | null
  readonly rangeProblems: readonly RangeProblem[]
  /** Present only for 'loaded' and 'empty'. */
  readonly summary: SalesAnalyticsSummary | null
  /** The sales behind `summary`, for charts. Empty unless the read was complete. */
  readonly rows: readonly SaleRecord[]
  /** When the complete read finished (ISO); null otherwise. */
  readonly asOf: string | null
  readonly incompleteReason: SalesRangeIncompleteReason | null
  /** Sales read before an incomplete read stopped. */
  readonly loadedCount: number
  /** Customer-safe message; never database text. */
  readonly message: string | null
}

export const ANALYTICS_STATE_MESSAGES = {
  no_business: 'Select a store to see its sales totals.',
  not_configured: 'Sales cannot be loaded because the connection is not configured.',
  choose_range: 'Choose a valid period.',
} as const

export interface SalesAnalyticsDeps {
  readonly client: SalesAnalyticsClient | null
  readonly rowCap?: number
  readonly pageSize?: number
  readonly now?: () => string
}

export interface SalesAnalyticsController {
  getSnapshot(): SalesAnalyticsSnapshot
  subscribe(listener: () => void): () => void
  setBusiness(businessId: string | null): void
  /** Sets the period and reloads. Returns the problems, if any. */
  setRange(range: SalesRange | null): readonly RangeProblem[]
  refresh(): Promise<void>
}

export function createSalesAnalyticsController(
  deps: SalesAnalyticsDeps,
  initialBusinessId: string | null,
  initialRange: SalesRange | null,
): SalesAnalyticsController {
  const listeners = new Set<() => void>()
  let business: string | null = normalizeBusiness(initialBusinessId)
  let range: SalesRange | null = initialRange
  let rangeProblems: readonly RangeProblem[] = range === null ? [] : checkRange(range)
  let generation = 0
  let started = false
  let snapshot: SalesAnalyticsSnapshot = base(blockedStatus() ?? 'loading', blockedMessage())

  function normalizeBusiness(value: string | null): string | null {
    return typeof value === 'string' && isUuid(value) ? value.toLowerCase() : null
  }

  function blockedStatus(): SalesAnalyticsStatus | null {
    if (business === null || deps.client === null) return 'unavailable'
    if (range === null || rangeProblems.length > 0) return 'invalid_range'
    return null
  }

  function blockedMessage(): string | null {
    if (business === null) return ANALYTICS_STATE_MESSAGES.no_business
    if (deps.client === null) return ANALYTICS_STATE_MESSAGES.not_configured
    if (range === null || rangeProblems.length > 0) return ANALYTICS_STATE_MESSAGES.choose_range
    return null
  }

  function base(status: SalesAnalyticsStatus, message: string | null): SalesAnalyticsSnapshot {
    return {
      status,
      businessId: business,
      range,
      rangeProblems,
      summary: null,
      rows: [],
      asOf: null,
      incompleteReason: null,
      loadedCount: 0,
      message,
    }
  }

  function emit(next: SalesAnalyticsSnapshot): void {
    snapshot = next
    for (const listener of [...listeners]) {
      try {
        listener()
      } catch {
        // A broken listener must not stop the others.
      }
    }
  }

  async function reload(): Promise<void> {
    generation += 1
    const gen = generation
    const blocked = blockedStatus()
    if (blocked !== null) {
      emit(base(blocked, blockedMessage()))
      return
    }
    const businessId = business!
    const period = range!
    emit(base('loading', null))

    const result = await loadSalesAnalytics(deps.client, businessId, period, {
      rowCap: deps.rowCap,
      pageSize: deps.pageSize,
      now: deps.now,
      isCancelled: () => gen !== generation,
    })
    if (gen !== generation) return // A newer business, period or reload won.

    switch (result.status) {
      case 'complete':
        emit({
          ...base(result.summary.saleCount === 0 ? 'empty' : 'loaded', null),
          summary: result.summary,
          rows: result.rows,
          asOf: result.asOf,
        })
        return
      case 'incomplete':
        emit({
          ...base('incomplete', result.error ?? ANALYTICS_MESSAGES.page_error),
          incompleteReason: result.reason,
          loadedCount: result.loadedCount,
        })
        return
      case 'failed':
        emit(base(result.reason === 'unavailable' ? 'unavailable' : 'error', result.error))
        return
    }
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    setBusiness(businessId) {
      const next = normalizeBusiness(businessId)
      if (next === business && started) return
      started = true
      business = next
      void reload()
    },
    setRange(next) {
      const same = next === null ? range === null : range !== null && range.from === next.from && range.to === next.to
      if (same && started) return rangeProblems
      range = next
      rangeProblems = next === null ? [] : checkRange(next)
      started = true
      void reload()
      return rangeProblems
    },
    refresh: reload,
  }
}

export interface UseSalesAnalyticsResult extends SalesAnalyticsSnapshot {
  readonly refresh: SalesAnalyticsController['refresh']
}

/**
 * Totals for the selected business over `range` ([from, to)). `deps` must be
 * stable (the first value is used); pass
 * { client: asSalesAnalyticsClient(supabase) }. Keep `range` stable too
 * (useMemo), or every render starts a new read.
 */
export function useSalesAnalytics(
  businessId: string | null,
  range: SalesRange | null,
  deps: SalesAnalyticsDeps,
): UseSalesAnalyticsResult {
  const [controller] = useState(() => createSalesAnalyticsController(deps, businessId, range))
  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot)
  const from = range?.from ?? null
  const to = range?.to ?? null

  useEffect(() => {
    controller.setBusiness(businessId)
  }, [controller, businessId])

  useEffect(() => {
    controller.setRange(from !== null && to !== null ? { from, to } : null)
  }, [controller, from, to])

  return { ...snapshot, refresh: controller.refresh }
}
