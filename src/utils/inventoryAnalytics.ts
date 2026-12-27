import type {
  CategoryInventoryBreakdown,
  DeadStockProductSummary,
  InventoryAgingBreakdown,
  InventoryInsightRecord,
  InventoryMovementRecord,
  InventoryMovementSummary,
  InventoryOverviewStats,
  InventoryThresholds,
  ProductRecord,
  ReorderQueueItemRecord,
  ReorderUrgencyTier,
  SmartReorderRecommendation,
} from '../types/inventory.ts'
import {
  calculateProfitMarginPercent,
  formatInr,
  formatMarginPercent,
} from './formatCurrency.ts'
import {
  evaluateStockStatus,
  getEffectiveReorderThreshold,
} from './inventoryStatus.ts'
import { plural, unitFor } from './plural.ts'

function roundTo3Decimals(value: number): number {
  return Math.round(value * 1000) / 1000
}

function roundTo2Decimals(value: number): number {
  return Math.round(value * 100) / 100
}

function safeMultiplier(thresholds: InventoryThresholds): number {
  if (
    Number.isFinite(thresholds.healthyBarMaxMultiplier) &&
    thresholds.healthyBarMaxMultiplier >= 1
  ) {
    return thresholds.healthyBarMaxMultiplier
  }
  return 1
}

/**
 * Computes store-wide inventory valuation, stock health counts, margin averages,
 * dead-stock locked capital, and aging-source distribution for active SKUs.
 * Gross profit returned here is explicitly unrealized (potential retail minus cost).
 */
export function computeInventoryOverviewStats(
  products: readonly ProductRecord[],
  thresholds: InventoryThresholds,
): InventoryOverviewStats {
  let totalSkus = 0
  let archivedSkus = 0
  let totalUnits = 0
  let totalCostValue = 0
  let potentialRetailValue = 0
  let sellableCostValue = 0
  let marginSum = 0
  let marginEligibleCount = 0
  let healthyCount = 0
  let lowStockCount = 0
  let deadStockCount = 0
  let deadStockValue = 0
  let deadStockRetailValue = 0

  let verifiedSaleCount = 0
  let importedEstimateCount = 0
  let stockBaselineCount = 0
  let deadStockVerifiedSaleCount = 0
  let deadStockImportedEstimateCount = 0
  let deadStockStockBaselineCount = 0

  const activeCategories = new Set<string>()

  for (const item of products) {
    if (!item.isActive) {
      archivedSkus += 1
      continue
    }

    totalSkus += 1
    activeCategories.add(item.category.trim() || item.category)

    const costValue = item.currentStock * item.unitCost
    const retailValue = item.posEligible === false ? 0 : item.currentStock * item.sellingPrice
    totalUnits += item.currentStock
    totalCostValue += costValue
    potentialRetailValue += retailValue
    if (item.posEligible !== false) sellableCostValue += costValue

    if (item.posEligible !== false && item.sellingPrice > 0) {
      marginSum += calculateProfitMarginPercent(item.unitCost, item.sellingPrice)
      marginEligibleCount += 1
    }

    if (item.agingSource === 'verified_sale') {
      verifiedSaleCount += 1
    } else if (item.agingSource === 'imported_estimate') {
      importedEstimateCount += 1
    } else {
      stockBaselineCount += 1
    }

    const status = evaluateStockStatus(item, thresholds)
    if (status === 'dead_stock') {
      deadStockCount += 1
      deadStockValue += costValue
      deadStockRetailValue += retailValue

      if (item.agingSource === 'verified_sale') {
        deadStockVerifiedSaleCount += 1
      } else if (item.agingSource === 'imported_estimate') {
        deadStockImportedEstimateCount += 1
      } else {
        deadStockStockBaselineCount += 1
      }
    } else if (status === 'low_stock') {
      lowStockCount += 1
    } else {
      healthyCount += 1
    }
  }

  const roundedCostValue = roundTo2Decimals(totalCostValue)
  const roundedRetailValue = roundTo2Decimals(potentialRetailValue)
  const potentialUnrealizedGrossProfit = roundTo2Decimals(
    roundedRetailValue - roundTo2Decimals(sellableCostValue),
  )
  const averageMarginPercent =
    marginEligibleCount > 0 ? marginSum / marginEligibleCount : 0
  const weightedMarginPercent =
    roundedRetailValue > 0
      ? ((roundedRetailValue - roundTo2Decimals(sellableCostValue)) / roundedRetailValue) * 100
      : 0

  const agingBreakdown: InventoryAgingBreakdown = {
    verifiedSaleCount,
    importedEstimateCount,
    stockBaselineCount,
    deadStockVerifiedSaleCount,
    deadStockImportedEstimateCount,
    deadStockStockBaselineCount,
  }

  return {
    totalSkus,
    archivedSkus,
    categoryCount: activeCategories.size,
    totalUnits: roundTo3Decimals(totalUnits),
    totalCostValue: roundedCostValue,
    potentialRetailValue: roundedRetailValue,
    potentialUnrealizedGrossProfit,
    averageMarginPercent,
    weightedMarginPercent,
    healthyCount,
    lowStockCount,
    deadStockCount,
    deadStockValue: roundTo2Decimals(deadStockValue),
    deadStockRetailValue: roundTo2Decimals(deadStockRetailValue),
    agingBreakdown,
  }
}

/**
 * Aggregates valuation, unrealized gross profit, and stock health across active SKU categories,
 * sorted descending by inventory cost value.
 */
export function computeCategoryBreakdown(
  products: readonly ProductRecord[],
  thresholds: InventoryThresholds,
): readonly CategoryInventoryBreakdown[] {
  const buckets = new Map<
    string,
    {
      skuCount: number
      totalUnits: number
      totalCostValue: number
      potentialRetailValue: number
      sellableCostValue: number
      healthyCount: number
      lowStockCount: number
      deadStockCount: number
      deadStockCostValue: number
    }
  >()

  for (const item of products) {
    if (!item.isActive) continue

    const category = item.category.trim() || 'Uncategorized'
    const bucket = buckets.get(category) ?? {
      skuCount: 0,
      totalUnits: 0,
      totalCostValue: 0,
      potentialRetailValue: 0,
      sellableCostValue: 0,
      healthyCount: 0,
      lowStockCount: 0,
      deadStockCount: 0,
      deadStockCostValue: 0,
    }

    const costValue = item.currentStock * item.unitCost
    const retailValue = item.posEligible === false ? 0 : item.currentStock * item.sellingPrice

    bucket.skuCount += 1
    bucket.totalUnits += item.currentStock
    bucket.totalCostValue += costValue
    bucket.potentialRetailValue += retailValue
    if (item.posEligible !== false) bucket.sellableCostValue += costValue

    const status = evaluateStockStatus(item, thresholds)
    if (status === 'dead_stock') {
      bucket.deadStockCount += 1
      bucket.deadStockCostValue += costValue
    } else if (status === 'low_stock') {
      bucket.lowStockCount += 1
    } else {
      bucket.healthyCount += 1
    }

    buckets.set(category, bucket)
  }

  return Array.from(buckets.entries())
    .map(([category, b]) => {
      const totalCostValue = roundTo2Decimals(b.totalCostValue)
      const potentialRetailValue = roundTo2Decimals(b.potentialRetailValue)
      return {
        category,
        skuCount: b.skuCount,
        totalUnits: roundTo3Decimals(b.totalUnits),
        totalCostValue,
        potentialRetailValue,
        potentialUnrealizedGrossProfit: roundTo2Decimals(
          // Raw materials are not sold, so their cost is not a loss.
          potentialRetailValue - roundTo2Decimals(b.sellableCostValue),
        ),
        healthyCount: b.healthyCount,
        lowStockCount: b.lowStockCount,
        deadStockCount: b.deadStockCount,
        deadStockCostValue: roundTo2Decimals(b.deadStockCostValue),
      }
    })
    .sort(
      (a, b) =>
        b.totalCostValue - a.totalCostValue ||
        a.category.localeCompare(b.category),
    )
}

/** What is still expected for a reorder; null when it has no quantity. */
export function remainingReorderQuantity(
  item: Pick<ReorderQueueItemRecord, 'suggestedQuantity' | 'receivedQuantity' | 'receivedQuantityKnown'>,
): number | null {
  return item.suggestedQuantity === null || item.receivedQuantityKnown === false
    ? null
    : roundTo3Decimals(item.suggestedQuantity - item.receivedQuantity)
}

interface ProductReorderSummary {
  hasQueued: boolean
  orderedQuantity: number
  orderedCount: number
}

function summarizeActiveReordersByProduct(
  reorderItems: readonly ReorderQueueItemRecord[],
): Map<string, ProductReorderSummary> {
  const map = new Map<string, ProductReorderSummary>()

  for (const entry of reorderItems) {
    if (entry.status !== 'queued' && entry.status !== 'ordered') continue

    const summary = map.get(entry.productId) ?? {
      hasQueued: false,
      orderedQuantity: 0,
      orderedCount: 0,
    }

    if (entry.status === 'queued') {
      summary.hasQueued = true
    } else if (entry.status === 'ordered') {
      summary.orderedCount += 1
      // Received stock is already part of the current stock, so count only the rest.
      const remaining = remainingReorderQuantity(entry)
      if (remaining !== null && Number.isFinite(remaining) && remaining > 0) {
        summary.orderedQuantity += remaining
      }
    }

    map.set(entry.productId, summary)
  }

  return map
}

const URGENCY_RANK: Record<ReorderUrgencyTier, number> = {
  out_of_stock: 0,
  critical: 1,
  replenish: 2,
}

/** Weeks of forecast demand bought on top of the reorder level. */
export const REORDER_COVER_WEEKS = 4

/** The parts of an ML prediction a reorder quantity depends on. */
export interface ReorderForecastSignal {
  readonly predictedWeeklyDemand: number
  readonly isPredictedDeadStock: boolean
  readonly isLikelyStockout: boolean
  readonly hasVerifiedSalesHistory: boolean
}

/**
 * How much stock to aim for. A larger order is suggested only when verified
 * sales give a forecast of demand; otherwise it is the smallest top-up that
 * takes the product back above its reorder level.
 */
function reorderTarget(
  reorderThreshold: number,
  unitLabel: string,
  forecast: ReorderForecastSignal | undefined,
): { readonly target: number; readonly basis: string } {
  const minimum = roundTo3Decimals(reorderThreshold + 1)
  const topUp = `Smallest top-up above the reorder level of ${reorderThreshold} ${unitLabel}`
  if (!forecast || !forecast.hasVerifiedSalesHistory) {
    return { target: minimum, basis: `${topUp}. Not enough sales history to forecast demand.` }
  }
  if (forecast.isPredictedDeadStock && !forecast.isLikelyStockout) {
    return {
      target: minimum,
      basis: `${topUp}. Warning: high dead-stock risk, so buy only if you know it is selling.`,
    }
  }
  const cover = Math.ceil(Math.max(0, forecast.predictedWeeklyDemand) * REORDER_COVER_WEEKS)
  if (cover <= 0) {
    return { target: minimum, basis: `${topUp}. The forecast shows no demand, so no extra stock is added.` }
  }
  return {
    target: roundTo3Decimals(reorderThreshold + cover),
    basis: `Reorder level ${reorderThreshold} plus ${REORDER_COVER_WEEKS} weeks of forecast sales (${cover} ${unitLabel})`,
  }
}

/**
 * Generates deterministic, threshold-based reorder recommendations for active low-stock SKUs.
 * - Excludes archived products, dead-stock products, and SKUs already queued.
 * - Excludes finished goods, which the store makes itself instead of ordering.
 * - Sums all active 'ordered' entries per SKU and deducts them from target shortfall.
 * - Buys beyond the reorder level only for demand a forecast actually supports.
 * - Never fabricates sales velocity, demand forecasts, or days-of-cover.
 */
export function computeSmartReorderRecommendations(
  products: readonly ProductRecord[],
  reorderItems: readonly ReorderQueueItemRecord[],
  thresholds: InventoryThresholds,
  forecasts?: ReadonlyMap<string, ReorderForecastSignal>,
): readonly SmartReorderRecommendation[] {
  if (products.length === 0) return []

  const reorderMap = summarizeActiveReordersByProduct(reorderItems)
  const recommendations: SmartReorderRecommendation[] = []

  for (const product of products) {
    if (!product.isActive || product.productClassification === 'finished_good') continue

    const status = evaluateStockStatus(product, thresholds)
    if (status !== 'low_stock') continue

    const reorderSummary = reorderMap.get(product.id)
    if (reorderSummary?.hasQueued) continue

    const reorderThreshold = getEffectiveReorderThreshold(product, thresholds)
    const orderedQuantity = roundTo3Decimals(reorderSummary?.orderedQuantity ?? 0)
    const orderedCount = reorderSummary?.orderedCount ?? 0

    // When a SKU has a zero threshold and zero stock, ensure target covers at least 1 unit
    // only if threshold > 0; threshold === 0 implies zero replenishment target.
    const plan = reorderTarget(reorderThreshold, product.unitLabel, forecasts?.get(product.id))
    const targetStockLevel = reorderThreshold > 0 ? plan.target : 0

    const projectedStock = roundTo3Decimals(product.currentStock + orderedQuantity)
    const uncoveredDeficit = roundTo3Decimals(
      Math.max(0, targetStockLevel - projectedStock),
    )

    if (uncoveredDeficit <= 0) continue

    const thresholdDeficit = roundTo3Decimals(
      Math.max(0, reorderThreshold - product.currentStock),
    )
    const uncoveredThresholdDeficit = roundTo3Decimals(
      Math.max(0, reorderThreshold - projectedStock),
    )

    const urgency: ReorderUrgencyTier =
      product.currentStock <= 0
        ? 'out_of_stock'
        : uncoveredThresholdDeficit > 0 || projectedStock <= reorderThreshold
          ? 'critical'
          : 'replenish'

    const suggestedQuantity = uncoveredDeficit
    const estimatedCost = roundTo2Decimals(suggestedQuantity * product.unitCost)
    const unitMarginPercent = calculateProfitMarginPercent(
      product.unitCost,
      product.sellingPrice,
    )

    const calculationBasis =
      `${plan.basis.replace(/\.$/, '')}; ${roundTo3Decimals(product.currentStock)} on hand` +
      (orderedQuantity > 0 ? `, ${orderedQuantity} already ordered` : '') +
      '.'

    recommendations.push({
      product,
      reorderThreshold,
      targetStockLevel,
      currentStock: roundTo3Decimals(product.currentStock),
      orderedQuantity,
      orderedCount,
      projectedStock,
      thresholdDeficit,
      uncoveredThresholdDeficit,
      uncoveredDeficit,
      suggestedQuantity,
      estimatedCost,
      unitMarginPercent,
      urgency,
      calculationBasis,
    })
  }

  return recommendations.sort((a, b) => {
    const urgencyDiff = URGENCY_RANK[a.urgency] - URGENCY_RANK[b.urgency]
    if (urgencyDiff !== 0) return urgencyDiff

    const deficitDiff =
      b.uncoveredThresholdDeficit - a.uncoveredThresholdDeficit
    if (deficitDiff !== 0) return deficitDiff

    const qtyDiff = b.uncoveredDeficit - a.uncoveredDeficit
    if (qtyDiff !== 0) return qtyDiff

    return a.product.productName.localeCompare(b.product.productName)
  })
}

function formatAgingBasisTag(product: ProductRecord): string {
  if (product.agingSource === 'verified_sale') return 'verified sales timestamp'
  if (product.agingSource === 'imported_estimate') return 'imported unsold-days estimate'
  return 'stock baseline timestamp'
}

/**
 * Produces deterministic, rule-based inventory diagnostics grounded strictly in live store records.
 * Shrinkage insights are emitted only when actual 'shrinkage' movement records are supplied.
 * Never describes heuristics as AI predictions or forecasts.
 */
export function buildRuleBasedInventoryInsights(
  products: readonly ProductRecord[],
  reorderItems: readonly ReorderQueueItemRecord[],
  thresholds: InventoryThresholds,
  movements?: readonly InventoryMovementRecord[],
  forecasts?: ReadonlyMap<string, ReorderForecastSignal>,
): readonly InventoryInsightRecord[] {
  const activeProducts = products.filter((item) => item.isActive)
  if (activeProducts.length === 0) return []

  const overview = computeInventoryOverviewStats(products, thresholds)
  const recommendations = computeSmartReorderRecommendations(
    products,
    reorderItems,
    thresholds,
    forecasts,
  )
  const reorderMap = summarizeActiveReordersByProduct(reorderItems)
  const insights: InventoryInsightRecord[] = []

  // 1. Uncovered low-stock deficits
  if (recommendations.length > 0) {
    const outOfStockCount = recommendations.filter(
      (r) => r.urgency === 'out_of_stock',
    ).length
    const totalEstimatedCost = roundTo2Decimals(
      recommendations.reduce((sum, r) => sum + r.estimatedCost, 0),
    )
    const topUrgent = recommendations[0]

    insights.push({
      id: 'rule-low-stock-deficit',
      kind: 'low_stock_deficit',
      categoryLabel: 'Threshold Replenishment Rule',
      title: `${recommendations.length} low-stock ${
        recommendations.length === 1 ? 'SKU has' : 'SKUs have'
      } uncovered stock deficits`,
      summary:
        `${
          outOfStockCount > 0 ? `${outOfStockCount} out of stock. ` : ''
        }Top priority: ${topUrgent.product.productName} (${topUrgent.currentStock} ${topUrgent.product.unitLabel} on hand, ` +
        `threshold ${topUrgent.reorderThreshold}${
          topUrgent.orderedQuantity > 0
            ? `, ${topUrgent.orderedQuantity} ordered`
            : ''
        }; suggested order: ${topUrgent.suggestedQuantity} ${unitFor(topUrgent.suggestedQuantity, topUrgent.product.unitLabel)}).`,
      metricLabel: `${formatInr(totalEstimatedCost)} est. restock cost`,
      tone: outOfStockCount > 0 ? 'error' : 'warning',
      isRuleBased: true,
    })
  }

  // 2. Dead-stock capital recovery candidates
  if (overview.deadStockCount > 0) {
    const deadStockCandidates = activeProducts
      .filter((p) => evaluateStockStatus(p, thresholds) === 'dead_stock')
      .map((p) => ({
        product: p,
        costValue: roundTo2Decimals(p.currentStock * p.unitCost),
      }))
      .sort((a, b) => b.costValue - a.costValue)

    const topCandidate = deadStockCandidates[0]
    if (topCandidate) {
      insights.push({
        id: 'rule-dead-stock-capital',
        kind: 'dead_stock_capital',
        categoryLabel: 'Dead-Stock Aging Rule',
        title: `${formatInr(overview.deadStockValue)} cost locked across ${overview.deadStockCount} slow-moving ${
          overview.deadStockCount === 1 ? 'SKU' : 'SKUs'
        }`,
        summary:
          `Largest capital lock: ${topCandidate.product.productName} (${formatInr(topCandidate.costValue)} at cost, ` +
          `${topCandidate.product.unsoldDays} days based on ${formatAgingBasisTag(topCandidate.product)}). ` +
          (topCandidate.product.recoveryTip
            ? topCandidate.product.recoveryTip
            : 'Review markdown, bundle clearance, or supplier return options in Inventory.'),
        metricLabel: `${thresholds.deadStockMinDaysUnsold}d+ threshold`,
        tone: 'error',
        isRuleBased: true,
      })
    }
  }

  // 3. Negative or zero-margin active SKUs
  const lowOrNegativeMarginProducts = activeProducts
    .filter((p) => p.posEligible !== false && p.sellingPrice <= p.unitCost)
    .sort(
      (a, b) =>
        a.sellingPrice - a.unitCost - (b.sellingPrice - b.unitCost) ||
        a.productName.localeCompare(b.productName),
    )

  if (lowOrNegativeMarginProducts.length > 0) {
    const worstSku = lowOrNegativeMarginProducts[0]
    const hasNegative = lowOrNegativeMarginProducts.some(
      (p) => p.sellingPrice < p.unitCost,
    )
    const worstSpread = roundTo2Decimals(worstSku.sellingPrice - worstSku.unitCost)
    const worstMargin = calculateProfitMarginPercent(
      worstSku.unitCost,
      worstSku.sellingPrice,
    )

    insights.push({
      id: 'rule-margin-alert',
      kind: 'margin_alert',
      categoryLabel: 'Unit Margin Rule',
      title: `${lowOrNegativeMarginProducts.length} active ${
        lowOrNegativeMarginProducts.length === 1 ? 'SKU has' : 'SKUs have'
      } zero or negative unit margin`,
      summary:
        `${worstSku.productName} is priced at ${formatInr(worstSku.sellingPrice)} vs. cost ${formatInr(worstSku.unitCost)} ` +
        `(${formatMarginPercent(worstMargin)}, ${worstSpread < 0 ? `${formatInr(Math.abs(worstSpread))}/unit loss` : '₹0/unit spread'}). Review pricing or supplier cost.`,
      metricLabel: `${lowOrNegativeMarginProducts.length} ${
        lowOrNegativeMarginProducts.length === 1 ? 'SKU' : 'SKUs'
      } flagged`,
      tone: hasNegative ? 'error' : 'warning',
      isRuleBased: true,
    })
  }

  // 4. Incoming open order coverage
  let openOrderedEntries = 0
  let skusWithOpenOrders = 0
  let totalIncomingUnits = 0
  let lowStockCoveredFully = 0
  let lowStockPartiallyCovered = 0

  for (const product of activeProducts) {
    const summary = reorderMap.get(product.id)
    if (!summary || summary.orderedCount === 0) continue

    openOrderedEntries += summary.orderedCount
    skusWithOpenOrders += 1
    totalIncomingUnits += summary.orderedQuantity

    if (evaluateStockStatus(product, thresholds) === 'low_stock') {
      const reorderThreshold = getEffectiveReorderThreshold(product, thresholds)
      const targetStockLevel = Math.max(
        reorderThreshold * safeMultiplier(thresholds),
        reorderThreshold,
      )
      const projected = product.currentStock + summary.orderedQuantity
      if (projected >= targetStockLevel) {
        lowStockCoveredFully += 1
      } else if (summary.orderedQuantity > 0) {
        lowStockPartiallyCovered += 1
      }
    }
  }

  if (openOrderedEntries > 0) {
    insights.push({
      id: 'rule-incoming-order-coverage',
      kind: 'incoming_order_coverage',
      categoryLabel: 'Open Reorder Coverage Rule',
      title: `${openOrderedEntries} open supplier ${
        openOrderedEntries === 1 ? 'order covers' : 'orders cover'
      } ${skusWithOpenOrders} ${skusWithOpenOrders === 1 ? 'SKU' : 'SKUs'}`,
      summary:
        `${roundTo3Decimals(totalIncomingUnits)} incoming units in 'ordered' status. ` +
        `${lowStockCoveredFully} low-stock ${
          lowStockCoveredFully === 1 ? 'SKU reaches' : 'SKUs reach'
        } healthy threshold target once received` +
        (lowStockPartiallyCovered > 0
          ? `, and ${lowStockPartiallyCovered} partially covered.`
          : '.'),
      metricLabel: `${plural(roundTo3Decimals(totalIncomingUnits), 'unit')} incoming`,
      tone: 'accent',
      isRuleBased: true,
    })
  }

  // 5. Shrinkage observation (strictly gated on actual movement records)
  if (movements && movements.length > 0) {
    const activeProductIds = new Set(activeProducts.map((p) => p.id))
    const shrinkageRows = movements.filter(
      (m) =>
        m.movementType === 'shrinkage' &&
        m.quantityDelta < 0 &&
        activeProductIds.has(m.productId),
    )

    if (shrinkageRows.length > 0) {
      const totalLostUnits = roundTo3Decimals(
        shrinkageRows.reduce((sum, m) => sum + Math.abs(m.quantityDelta), 0),
      )
      const totalShrinkageCost = roundTo2Decimals(
        shrinkageRows.reduce(
          (sum, m) => sum + Math.abs(m.quantityDelta) * m.unitCostSnapshot,
          0,
        ),
      )

      insights.push({
        id: 'rule-shrinkage-observation',
        kind: 'shrinkage_observation',
        categoryLabel: 'Stock Movement Audit Rule',
        title: `${shrinkageRows.length} shrinkage ${
          shrinkageRows.length === 1 ? 'entry' : 'entries'
        } recorded in stock ledger`,
        summary: `Observed ${plural(totalLostUnits, 'unit')} deducted via shrinkage movements across audited active SKUs (${formatInr(totalShrinkageCost)} cost snapshot).`,
        metricLabel: `${formatInr(totalShrinkageCost)} cost impact`,
        tone: 'warning',
        isRuleBased: true,
      })
    }
  }

  return insights
}

/**
 * Returns active dead-stock SKUs sorted descending by locked cost capital.
 */
export function getTopDeadStockProducts(
  products: readonly ProductRecord[],
  thresholds: InventoryThresholds,
  limit = 6,
): readonly DeadStockProductSummary[] {
  if (products.length === 0 || limit <= 0) return []

  return products
    .filter(
      (item) =>
        item.isActive && evaluateStockStatus(item, thresholds) === 'dead_stock',
    )
    .map((product) => ({
      product,
      lockedCostValue: roundTo2Decimals(product.currentStock * product.unitCost),
      unrealizedRetailValue: roundTo2Decimals(
        product.currentStock * product.sellingPrice,
      ),
    }))
    .sort(
      (a, b) =>
        b.lockedCostValue - a.lockedCostValue ||
        b.product.unsoldDays - a.product.unsoldDays ||
        a.product.productName.localeCompare(b.product.productName),
    )
    .slice(0, limit)
}

/**
 * Aggregates read-only inventory_movements rows into auditable movement totals.
 * Shrinkage counts, units, and cost impact strictly reflect actual 'shrinkage' rows.
 */
export function computeMovementSummary(
  movements: readonly InventoryMovementRecord[],
): InventoryMovementSummary {
  if (movements.length === 0) {
    return {
      totalMovements: 0,
      restockCount: 0,
      restockUnits: 0,
      manualAdjustmentCount: 0,
      importEventCount: 0,
      returnCount: 0,
      returnUnits: 0,
      shrinkageCount: 0,
      shrinkageUnits: 0,
      shrinkageCostImpact: 0,
      netUnitsDelta: 0,
    }
  }

  let restockCount = 0
  let restockUnits = 0
  let manualAdjustmentCount = 0
  let importEventCount = 0
  let returnCount = 0
  let returnUnits = 0
  let shrinkageCount = 0
  let shrinkageUnits = 0
  let shrinkageCostImpact = 0
  let netUnitsDelta = 0

  for (const row of movements) {
    netUnitsDelta += row.quantityDelta

    if (row.movementType === 'restock') {
      restockCount += 1
      restockUnits += row.quantityDelta
    } else if (row.movementType === 'manual_adjustment') {
      manualAdjustmentCount += 1
    } else if (
      row.movementType === 'initial_import' ||
      row.movementType === 'import_overwrite'
    ) {
      importEventCount += 1
    } else if (row.movementType === 'return') {
      returnCount += 1
      returnUnits += row.quantityDelta
    } else if (row.movementType === 'shrinkage') {
      shrinkageCount += 1
      const absUnits = Math.abs(row.quantityDelta)
      shrinkageUnits += absUnits
      shrinkageCostImpact += absUnits * row.unitCostSnapshot
    }
  }

  return {
    totalMovements: movements.length,
    restockCount,
    restockUnits: roundTo3Decimals(restockUnits),
    manualAdjustmentCount,
    importEventCount,
    returnCount,
    returnUnits: roundTo3Decimals(returnUnits),
    shrinkageCount,
    shrinkageUnits: roundTo3Decimals(shrinkageUnits),
    shrinkageCostImpact: roundTo2Decimals(shrinkageCostImpact),
    netUnitsDelta: roundTo3Decimals(netUnitsDelta),
  }
}
