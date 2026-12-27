// The demand forecast behind reorder quantities. The Dashboard and Inventory
// both read it from here, so the same records give the same advice.

import { useEffect, useMemo, useRef, useState } from 'react'
import type { ProductMlPrediction, TrainedModelsBundle, WeeklySalesBucketRecord } from '../ml/mlInference.ts'
import { buildMovementRefreshSignature } from '../services/mlWeeklyHistoryService.ts'
import { fetchMlWeeklySalesHistory } from '../services/movementService.ts'
import type { InventoryMovementRecord, ProductRecord } from '../types/inventory.ts'

/** Loaded on demand: the trained models are too large for the first page load. */
async function loadForecaster() {
  const [inference, models] = await Promise.all([
    import('../ml/mlInference.ts'),
    import('../ml/models/trainedModels.json'),
  ])
  const bundle = models.default as unknown as TrainedModelsBundle
  return (...args: [
    products: readonly ProductRecord[],
    movements: readonly InventoryMovementRecord[],
    weeklyHistory: readonly WeeklySalesBucketRecord[] | null,
  ]): readonly ProductMlPrediction[] => {
    const [products, movements, weeklyHistory] = args
    return inference.forecastProductsWithMl(
      bundle,
      products,
      movements,
      undefined,
      weeklyHistory ? { weeklyHistory } : undefined,
    )
  }
}

type Forecaster = Awaited<ReturnType<typeof loadForecaster>>

export interface UseReorderForecastsInput {
  readonly businessId: string | null
  readonly products: readonly ProductRecord[]
  readonly isProductsLoading: boolean
  readonly movements: readonly InventoryMovementRecord[]
  readonly isMovementsLoading: boolean
}

export function useReorderForecasts({
  businessId,
  products,
  isProductsLoading,
  movements,
  isMovementsLoading,
}: UseReorderForecastsInput) {
  // undefined: still loading. null: it failed, so advice uses stock levels only.
  const [forecaster, setForecaster] = useState<Forecaster | null | undefined>(undefined)
  const [weeklyState, setWeeklyState] = useState<{
    readonly businessId: string | null
    readonly buckets: readonly WeeklySalesBucketRecord[] | null
  }>({ businessId: null, buckets: null })
  const requestSeqRef = useRef(0)

  useEffect(() => {
    let cancelled = false
    loadForecaster().then(
      (loaded) => {
        if (!cancelled) setForecaster(() => loaded)
      },
      () => {
        if (!cancelled) setForecaster(null)
      },
    )
    return () => {
      cancelled = true
    }
  }, [])

  const shouldFetch = Boolean(businessId) && !isProductsLoading && products.length > 0
  const signature = useMemo(() => buildMovementRefreshSignature(movements), [movements])

  useEffect(() => {
    if (!shouldFetch || !businessId) return
    let cancelled = false
    const requestId = ++requestSeqRef.current
    const settle = (buckets: readonly WeeklySalesBucketRecord[] | null) => {
      if (cancelled || requestId !== requestSeqRef.current) return
      setWeeklyState({ businessId, buckets })
    }
    fetchMlWeeklySalesHistory(businessId, 26).then(
      (res) => settle(res.supported && res.buckets.length > 0 ? res.buckets : null),
      () => settle(null),
    )
    return () => {
      cancelled = true
    }
  }, [businessId, shouldFetch, signature])

  const weeklyHistory = weeklyState.businessId === businessId ? weeklyState.buckets : null
  const activeProducts = useMemo(() => products.filter((item) => item.isActive), [products])

  const predictions = useMemo(
    () => (forecaster ? forecaster(activeProducts, movements, weeklyHistory) : []),
    [forecaster, activeProducts, movements, weeklyHistory],
  )

  const predictionsByProductId = useMemo(
    () => new Map(predictions.map((prediction) => [prediction.product.id, prediction])),
    [predictions],
  )

  // Until every input has arrived, a quantity could still change.
  const isReady =
    !isProductsLoading &&
    (products.length === 0 ||
      (forecaster !== undefined && !isMovementsLoading && weeklyState.businessId === businessId))

  return { predictions, predictionsByProductId, isReady }
}
