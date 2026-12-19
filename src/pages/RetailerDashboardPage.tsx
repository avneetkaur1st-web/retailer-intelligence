import { useEffect, useMemo, useRef, useState } from 'react'
import { DashboardLiveInventorySection } from '../components/dashboard/DashboardLiveInventorySection.tsx'
import { DashboardLiveSalesSection } from '../components/dashboard/DashboardLiveSalesSection.tsx'
import { DEFAULT_INVENTORY_THRESHOLDS } from '../data/inventoryData.ts'
import { useBusiness } from '../hooks/useBusiness.ts'
import { useBusinessInventory } from '../hooks/useBusinessInventory.ts'
import { useBusinessMovements } from '../hooks/useBusinessMovements.ts'
import type { InventoryThresholds, ProductRecord } from '../types/inventory.ts'
import {
  buildRuleBasedInventoryInsights,
  computeInventoryOverviewStats,
  computeMovementSummary,
  computeSmartReorderRecommendations,
  getTopDeadStockProducts,
} from '../utils/inventoryAnalytics.ts'
import { getEffectiveReorderThreshold } from '../utils/inventoryStatus.ts'

export function RetailerDashboardPage() {
  const { business } = useBusiness()
  const {
    products,
    reorderItems,
    isLoading: isInventoryLoading,
    error: inventoryError,
    reloadProducts,
    queueReorder,
  } = useBusinessInventory()

  const {
    movements,
    isLoading: isMovementsLoading,
    error: movementsError,
    reloadMovements,
  } = useBusinessMovements({
    limit: 200,
    enabled: Boolean(business) && !isInventoryLoading && products.length > 0,
  })

  const [queueingProductId, setQueueingProductId] = useState<string | null>(
    null,
  )
  const [reorderFeedback, setReorderFeedback] = useState<{
    readonly tone: 'success' | 'info' | 'error'
    readonly text: string
  } | null>(null)

  const queueingRef = useRef(false)
  const isMountedRef = useRef(true)

  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
    }
  }, [])

  const thresholds: InventoryThresholds = useMemo(
    () =>
      business
        ? {
            defaultReorderThreshold: business.defaultReorderThreshold,
            deadStockMinDaysUnsold: business.deadStockMinDays,
            healthyBarMaxMultiplier: business.healthyBarMultiplier,
          }
        : DEFAULT_INVENTORY_THRESHOLDS,
    [business],
  )

  const overviewStats = useMemo(
    () => computeInventoryOverviewStats(products, thresholds),
    [products, thresholds],
  )

  const smartRecommendations = useMemo(
    () =>
      computeSmartReorderRecommendations(products, reorderItems, thresholds),
    [products, reorderItems, thresholds],
  )

  const topDeadStock = useMemo(
    () => getTopDeadStockProducts(products, thresholds, 4),
    [products, thresholds],
  )

  const movementSummary = useMemo(
    () => computeMovementSummary(movements),
    [movements],
  )

  const ruleInsights = useMemo(
    () =>
      buildRuleBasedInventoryInsights(
        products,
        reorderItems,
        thresholds,
        movements,
      ),
    [products, reorderItems, thresholds, movements],
  )

  const handleQueueReorder = async (
    item: ProductRecord,
    suggestedQuantityOverride?: number,
  ): Promise<{ error: string | null }> => {
    if (queueingRef.current) {
      return { error: 'Another reorder request is already in progress.' }
    }

    const effectiveThreshold = getEffectiveReorderThreshold(item, thresholds)
    const computedFallback = Math.max(
      1,
      Number(
        Math.max(
          effectiveThreshold * 2 - item.currentStock,
          effectiveThreshold,
          1,
        ).toFixed(3),
      ),
    )
    const suggestedQuantity =
      suggestedQuantityOverride !== undefined &&
      Number.isFinite(suggestedQuantityOverride) &&
      suggestedQuantityOverride > 0
        ? Number(suggestedQuantityOverride.toFixed(3))
        : computedFallback

    queueingRef.current = true
    setQueueingProductId(item.id)

    try {
      const res = await queueReorder({
        productId: item.id,
        suggestedQuantity,
        note: null,
      })

      if (!isMountedRef.current) return { error: res.error }

      if (res.error) {
        setReorderFeedback({
          tone: res.isDuplicateQueued ? 'info' : 'error',
          text: res.error,
        })
        return { error: res.error }
      }

      setReorderFeedback({
        tone: 'success',
        text: `Queued ${item.productName} (${item.sku}) in Supabase reorder queue (${suggestedQuantity} ${item.unitLabel} suggested).`,
      })
      return { error: null }
    } finally {
      queueingRef.current = false
      if (isMountedRef.current) {
        setQueueingProductId(null)
      }
    }
  }

  return (
    <div className="flex flex-col gap-gutter-xl min-w-0">
      {/* Verified Live Sales & POS Analytics (Stage 9) */}
      <DashboardLiveSalesSection
        businessId={business?.id ?? null}
        storeName={business?.storeName}
      />

      {/* Live Store Inventory Intelligence (Stage 8C, Supabase PostgreSQL) */}
      <DashboardLiveInventorySection
        storeName={business?.storeName ?? 'Your Store'}
        products={products}
        reorderItems={reorderItems}
        movements={movements}
        thresholds={thresholds}
        overview={overviewStats}
        recommendations={smartRecommendations}
        topDeadStock={topDeadStock}
        insights={ruleInsights}
        movementSummary={movementSummary}
        isInventoryLoading={isInventoryLoading}
        inventoryError={inventoryError}
        isMovementsLoading={isMovementsLoading}
        movementsError={movementsError}
        onRetryInventory={reloadProducts}
        onRetryMovements={reloadMovements}
        queueingProductId={queueingProductId}
        reorderFeedback={reorderFeedback}
        onDismissReorderFeedback={() => setReorderFeedback(null)}
        onQueueReorder={handleQueueReorder}
      />
    </div>
  )
}
