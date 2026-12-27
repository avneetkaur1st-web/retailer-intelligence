import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../lib/supabase.ts'
import { MARKET_CATEGORIES } from '../marketIntelligence/categories.ts'
import { unconnectedProvider } from '../marketIntelligence/provider.ts'
import type { MarketDataProvider, MarketPoint, MarketSearchResult } from '../marketIntelligence/types.ts'
import { fetchBusinessInventoryMovements, MAX_MOVEMENT_FETCH_LIMIT } from '../services/movementService.ts'
import { asSalesAnalyticsClient } from '../services/salesAnalyticsService.ts'
import type { InventoryMovementRecord } from '../types/inventory.ts'
import { buildMarketInsightsReport, INSIGHTS_RADIUS_KM, type InsightsPeriodWindow } from '../utils/marketInsights.ts'
import { useBusiness } from './useBusiness.ts'
import { useBusinessInventory } from './useBusinessInventory.ts'
import { useSalesAnalytics } from './useSalesAnalytics.ts'

interface MovementsRequest {
  readonly businessId: string
  readonly period: InsightsPeriodWindow
  readonly version: number
}

interface MovementsState {
  readonly request: MovementsRequest
  readonly rows: readonly InventoryMovementRecord[]
  readonly capped: boolean
  readonly error: string | null
}

interface MarketDirectoryState {
  readonly key: string
  readonly result: MarketSearchResult | null
}

export function useMarketInsights(
  period: InsightsPeriodWindow | null,
  provider: MarketDataProvider,
  location: MarketPoint | null,
) {
  const { business } = useBusiness()
  const businessId = business?.id ?? null
  const analyticsClient = useMemo(() => asSalesAnalyticsClient(supabase), [])

  const currentSales = useSalesAnalytics(businessId, period?.current ?? null, { client: analyticsClient })
  const previousSales = useSalesAnalytics(businessId, period?.previous ?? null, { client: analyticsClient })
  const inventory = useBusinessInventory()
  const thresholds = useMemo(
    () => ({
      defaultReorderThreshold: business?.defaultReorderThreshold ?? 10,
      deadStockMinDaysUnsold: business?.deadStockMinDays ?? 60,
      healthyBarMaxMultiplier: business?.healthyBarMultiplier ?? 4,
    }),
    [business?.defaultReorderThreshold, business?.deadStockMinDays, business?.healthyBarMultiplier],
  )

  // A new shop, period or refresh makes a new request. Until its own answer is
  // here it counts as loading, and rows of an earlier request are never shown.
  const [movementVersion, setMovementVersion] = useState(0)
  const movementRequest = useMemo<MovementsRequest | null>(
    () => (businessId && period ? { businessId, period, version: movementVersion } : null),
    [businessId, period, movementVersion],
  )
  const [movementsState, setMovementsState] = useState<MovementsState | null>(null)

  useEffect(() => {
    if (!movementRequest) return
    let cancelled = false
    void fetchBusinessInventoryMovements(movementRequest.businessId, {
      movementTypes: ['sale', 'return'],
      since: movementRequest.period.current.from,
      until: movementRequest.period.current.to,
      limit: MAX_MOVEMENT_FETCH_LIMIT,
    }).then((res) => {
      if (cancelled) return
      setMovementsState({
        request: movementRequest,
        rows: res.movements,
        capped: res.movements.length >= MAX_MOVEMENT_FETCH_LIMIT,
        error: res.error,
      })
    })
    return () => {
      cancelled = true
    }
  }, [movementRequest])

  const movements = movementRequest !== null && movementsState?.request === movementRequest ? movementsState : null

  const marketKey =
    provider !== unconnectedProvider && location
      ? `${location.lat.toFixed(5)},${location.lon.toFixed(5)}`
      : 'none'
  const [marketState, setMarketState] = useState<MarketDirectoryState>({ key: 'none', result: null })
  const marketSeq = useRef(0)

  useEffect(() => {
    if (provider === unconnectedProvider || !location) return
    const seq = (marketSeq.current += 1)
    void provider
      .search({
        center: location,
        radiusKm: INSIGHTS_RADIUS_KM,
        categories: MARKET_CATEGORIES.map((c) => c.value),
      })
      .then((result) => {
        if (marketSeq.current !== seq) return
        setMarketState({ key: marketKey, result })
      })
    return () => {
      marketSeq.current += 1
    }
  }, [provider, location, marketKey])

  const currentSalesComplete = currentSales.status === 'loaded' || currentSales.status === 'empty'
  const previousSalesComplete = previousSales.status === 'loaded' || previousSales.status === 'empty'

  const effectiveMarketResult: MarketSearchResult | null = useMemo(
    () =>
      provider === unconnectedProvider
        ? { status: 'unavailable', reason: 'not_connected', problems: [] }
        : marketState.key === marketKey
          ? marketState.result
          : null,
    [provider, marketState, marketKey],
  )

  const report = useMemo(() => {
    if (!period) return null
    return buildMarketInsightsReport({
      period,
      currentSales: currentSales.summary,
      currentSalesRows: currentSales.rows,
      currentSalesComplete,
      previousSales: previousSales.summary,
      previousSalesComplete,
      products: inventory.products,
      thresholds,
      saleMovements: movements?.rows ?? [],
      movementsAvailable: (movements?.error ?? null) === null,
      movementsCapped: movements?.capped ?? false,
      ownKind: business?.businessCategory,
      marketResult: effectiveMarketResult,
      hasLocation: location !== null,
    })
  }, [
    period,
    currentSales.summary,
    currentSales.rows,
    currentSalesComplete,
    previousSales.summary,
    previousSalesComplete,
    inventory.products,
    thresholds,
    movements,
    business?.businessCategory,
    effectiveMarketResult,
    location,
  ])

  const isLoading =
    currentSales.status === 'loading' ||
    previousSales.status === 'loading' ||
    inventory.isLoading ||
    (movementRequest !== null && movements === null)

  const refresh = useCallback(() => {
    void currentSales.refresh()
    void previousSales.refresh()
    void inventory.reloadProducts()
    setMovementVersion((version) => version + 1)
  }, [currentSales, previousSales, inventory])

  return {
    report,
    isLoading,
    salesSnapshot: currentSales,
    previousSalesSnapshot: previousSales,
    inventoryError: inventory.error,
    movementsError: movements?.error ?? null,
    refresh,
  }
}
