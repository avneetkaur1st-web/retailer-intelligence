import { useEffect, useMemo, useRef, useState } from 'react'
import {
  DashboardLiveInventorySection,
  DashboardLowStockPanel,
} from '../components/dashboard/DashboardLiveInventorySection.tsx'
import {
  DashboardLiveSalesSection,
  type DashboardReminder,
} from '../components/dashboard/DashboardLiveSalesSection.tsx'
import { FigureTile } from '../components/dashboard/FigureTile.tsx'
import { DEFAULT_INVENTORY_THRESHOLDS } from '../data/inventoryData.ts'
import { useBusiness } from '../hooks/useBusiness.ts'
import { useBusinessInventory } from '../hooks/useBusinessInventory.ts'
import { useBusinessMovements } from '../hooks/useBusinessMovements.ts'
import { useReorderForecasts } from '../hooks/useReorderForecasts.ts'
import type { InventoryThresholds, ProductRecord } from '../types/inventory.ts'
import {
  buildRuleBasedInventoryInsights,
  computeInventoryOverviewStats,
  computeMovementSummary,
  computeSmartReorderRecommendations,
  getTopDeadStockProducts,
} from '../utils/inventoryAnalytics.ts'
import { formatInr } from '../utils/formatCurrency.ts'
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

  const { predictionsByProductId, isReady: isForecastReady } = useReorderForecasts({
    businessId: business?.id ?? null,
    products,
    isProductsLoading: isInventoryLoading,
    movements,
    isMovementsLoading,
  })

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
      computeSmartReorderRecommendations(products, reorderItems, thresholds, predictionsByProductId),
    [products, reorderItems, thresholds, predictionsByProductId],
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
        predictionsByProductId,
      ),
    [products, reorderItems, thresholds, movements, predictionsByProductId],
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
        text: `Queued ${item.productName} (${item.sku}) for reorder (${suggestedQuantity} ${item.unitLabel} suggested).`,
      })
      return { error: null }
    } finally {
      queueingRef.current = false
      if (isMountedRef.current) {
        setQueueingProductId(null)
      }
    }
  }

  const hasInventory =
    !isInventoryLoading && !inventoryError && products.length > 0
  const ordersToReceive = reorderItems.filter(
    (item) => item.status === 'ordered',
  ).length

  const stockReminders: DashboardReminder[] = []
  if (hasInventory && overviewStats.deadStockCount > 0) {
    stockReminders.push({
      id: 'dead-stock',
      text: `${formatInr(overviewStats.deadStockValue)} of stock has not sold in ${thresholds.deadStockMinDaysUnsold} days`,
      actionLabel: 'Review',
      to: '/inventory',
    })
  }
  if (hasInventory && ordersToReceive > 0) {
    stockReminders.push({
      id: 'orders',
      text:
        ordersToReceive === 1
          ? '1 order is waiting to be received'
          : `${ordersToReceive} orders are waiting to be received`,
      actionLabel: 'Receive',
      to: '/inventory',
    })
  }

  return (
    <div className="flex flex-col gap-gutter-lg min-w-0">
      <DashboardLiveSalesSection
        businessId={business?.id ?? null}
        lowStockPanel={
          <DashboardLowStockPanel
            storeName={business?.storeName ?? 'Your Store'}
            products={products}
            reorderItems={reorderItems}
            thresholds={thresholds}
            recommendations={smartRecommendations}
            isInventoryLoading={isInventoryLoading || !isForecastReady}
            inventoryError={inventoryError}
            onRetryInventory={reloadProducts}
            queueingProductId={queueingProductId}
            reorderFeedback={reorderFeedback}
            onDismissReorderFeedback={() => setReorderFeedback(null)}
            onQueueReorder={handleQueueReorder}
          />
        }
        stockValueTile={
          <FigureTile
            tone="golden"
            label="Stock, at cost"
            value={
              isInventoryLoading || inventoryError
                ? '—'
                : formatInr(overviewStats.totalCostValue)
            }
            note={
              isInventoryLoading
                ? 'Loading your stock'
                : inventoryError
                  ? 'Stock could not be loaded'
                  : `${overviewStats.totalSkus.toLocaleString('en-IN')} active ${overviewStats.totalSkus === 1 ? 'product' : 'products'}`
            }
          />
        }
        stockReminders={stockReminders}
      />

      {hasInventory && !isForecastReady ? (
        <p role="status" className="font-body text-body-md text-on-surface-variant">
          Working out reorder quantities…
        </p>
      ) : null}

      {hasInventory && isForecastReady ? (
        <DashboardLiveInventorySection
          products={products}
          movements={movements}
          thresholds={thresholds}
          overview={overviewStats}
          topDeadStock={topDeadStock}
          insights={ruleInsights}
          movementSummary={movementSummary}
          isMovementsLoading={isMovementsLoading}
          movementsError={movementsError}
          onRetryMovements={reloadMovements}
        />
      ) : null}
    </div>
  )
}
