import type { ProductRecord } from '../types/inventory.ts'
import type {
  DeadStockRiskTier,
  ProductMlPrediction,
} from './mlInference.ts'

/**
 * UI risk bands built around the frozen Dead-Stock v4 currency-invariant classifier threshold (0.34):
 * - high:   probability >= threshold (classifier positive class = 1)
 * - medium: probability >= 0.6 * threshold and < threshold (approaching threshold)
 * - low:    probability < 0.6 * threshold
 */
export const ML_UI_RISK_BANDS_NOTE =
  'Model threshold: 0.34 (High risk >= 34%, Moderate risk 20%–33%, Low risk < 20%).'

export interface SmartClearanceRecommendation {
  readonly product: ProductRecord
  readonly prediction: ProductMlPrediction
  /** Actual on-hand inventory value (currentStock * unitCost), or null if cost is missing/zero. */
  readonly inventoryCostValue: number | null
  readonly hasMissingValuation: boolean
  /** Honest, non-prescriptive review prompt (never invents discount percentages). */
  readonly recommendationText: string
  readonly historyCaveat: string | null
}

export type PurchaseCautionLevel = 'high' | 'medium' | 'low' | 'unavailable'

export interface PurchaseDecisionGuidance {
  readonly available: boolean
  readonly cautionLevel: PurchaseCautionLevel
  readonly riskTier: DeadStockRiskTier | null
  readonly probabilityPercent: number | null
  readonly predictedWeeklyDemand: number | null
  readonly headline: string
  readonly detail: string
  readonly historyCaveat: string | null
  readonly shortHistoryBadge: string | null
}

export interface InventoryRiskSummary {
  readonly totalActiveProducts: number
  readonly evaluatedCount: number
  readonly unavailableCount: number
  readonly highRiskCount: number
  readonly mediumRiskCount: number
  readonly lowRiskCount: number
  readonly stockoutCount: number
  readonly highRiskPct: number
  readonly mediumRiskPct: number
  readonly lowRiskPct: number
  /** Sum of (currentStock * unitCost) across high-risk products with valid positive cost. Never uses predicted sales. */
  readonly highRiskInventoryCostValue: number
  readonly totalEvaluatedInventoryCostValue: number
  readonly highRiskValueSharePct: number | null
  readonly highRiskMissingValuationCount: number
  readonly limitedHistoryCount: number
  readonly truncatedHistoryCount: number
}

function roundTo2(value: number): number {
  return Math.round(value * 100) / 100
}

function computeActualStockCostValue(product: ProductRecord): {
  readonly value: number | null
  readonly missing: boolean
} {
  if (
    !Number.isFinite(product.currentStock) ||
    product.currentStock < 0 ||
    !Number.isFinite(product.unitCost) ||
    product.unitCost <= 0
  ) {
    return { value: null, missing: true }
  }
  return {
    value: roundTo2(product.currentStock * product.unitCost),
    missing: false,
  }
}

export function formatPredictionHistoryCaveat(
  prediction: ProductMlPrediction,
): string | null {
  if (!prediction.hasVerifiedSalesHistory) {
    return 'Limited POS sales history; verify recent offline or manual sales.'
  }
  if (prediction.isHistoryTruncated) {
    return `Based on latest ${prediction.observedHistoryWeeks}w loaded movement window (200-movement cap).`
  }
  return null
}

/**
 * Feature 1: Smart Clearance Recommendations
 * - Reuses Dead-Stock v2 predictions (threshold 0.33, isPredictedDeadStock === true).
 * - Deduplicates by product.id and excludes zero-stock products.
 * - Never invents discount percentages or claims optimal pricing.
 */
export function formatShortHistoryBadge(
  prediction: ProductMlPrediction,
): string | null {
  if (!prediction.hasVerifiedSalesHistory) {
    return 'Limited POS history'
  }
  if (prediction.isHistoryTruncated) {
    return `${prediction.observedHistoryWeeks}w window`
  }
  return null
}

/**
 * Largest-remainder (Hamilton) integer percentages summing strictly to 100
 * whenever total > 0, and guaranteeing 0% for any zero-count bucket.
 */
function computeReconciledPercentages(
  counts: readonly [number, number, number],
): readonly [number, number, number] {
  const total = counts[0] + counts[1] + counts[2]
  if (total <= 0) return [0, 0, 0]

  const exact = counts.map((c) => (c / total) * 100)
  const floors = exact.map((v) => Math.floor(v))
  let remainder = 100 - (floors[0] + floors[1] + floors[2])

  const order = [0, 1, 2]
    .filter((i) => counts[i] > 0)
    .sort((a, b) => exact[b] - floors[b] - (exact[a] - floors[a]))

  for (let k = 0; k < order.length && remainder > 0; k += 1) {
    floors[order[k]] += 1
    remainder -= 1
  }

  return [floors[0], floors[1], floors[2]]
}

export function buildSmartClearanceRecommendations(
  predictions: readonly ProductMlPrediction[],
): readonly SmartClearanceRecommendation[] {
  const seen = new Set<string>()
  const items: SmartClearanceRecommendation[] = []

  for (const pred of predictions) {
    if (!pred.isPredictedDeadStock || pred.isLikelyStockout) continue
    if (!(pred.product.currentStock > 0)) continue
    if (seen.has(pred.product.id)) continue
    seen.add(pred.product.id)

    const valuation = computeActualStockCostValue(pred.product)
    items.push({
      product: pred.product,
      prediction: pred,
      inventoryCostValue: valuation.value,
      hasMissingValuation: valuation.missing,
      recommendationText:
        'Review for promotions, bundle offers, or clearance liquidation.',
      historyCaveat: formatPredictionHistoryCaveat(pred),
    })
  }

  return items.sort(
    (a, b) =>
      (b.inventoryCostValue ?? -1) - (a.inventoryCostValue ?? -1) ||
      b.prediction.deadStockProbability - a.prediction.deadStockProbability ||
      a.product.productName.localeCompare(b.product.productName),
  )
}

/**
 * Feature 2: Purchase Decision Support
 * - Non-blocking decision support for reorder & purchase workflows.
 * - Highlights products where ordering more stock may increase slow-moving inventory risk.
 */
export function buildPurchaseDecisionGuidance(
  prediction: ProductMlPrediction | null | undefined,
): PurchaseDecisionGuidance {
  if (!prediction) {
    return {
      available: false,
      cautionLevel: 'unavailable',
      riskTier: null,
      probabilityPercent: null,
      predictedWeeklyDemand: null,
      headline: 'ML risk unavailable',
      detail:
        'No Dead-Stock ML prediction is available for this item (archived or non-POS SKU).',
      historyCaveat: null,
      shortHistoryBadge: null,
    }
  }

  const probPct = Math.round(prediction.deadStockProbability * 100)
  const caveat = formatPredictionHistoryCaveat(prediction)
  const shortHistoryBadge = formatShortHistoryBadge(prediction)

  if (prediction.isLikelyStockout) {
    return {
      available: true,
      cautionLevel: 'low',
      riskTier: 'low',
      probabilityPercent: probPct,
      predictedWeeklyDemand: prediction.predictedWeeklyDemand,
      headline: 'Out of stock — replenishment needed',
      detail:
        'Recent zero sales are likely caused by a stockout rather than weak demand. Replenishing helps prevent lost sales.',
      historyCaveat: caveat,
      shortHistoryBadge,
    }
  }

  if (prediction.isPredictedDeadStock) {
    return {
      available: true,
      cautionLevel: 'high',
      riskTier: prediction.deadStockRiskTier,
      probabilityPercent: probPct,
      predictedWeeklyDemand: prediction.predictedWeeklyDemand,
      headline: `High dead-stock risk (${probPct}%)`,
      detail:
        'Purchasing more stock may increase slow-moving inventory risk. Review recent sell-through before confirming.',
      historyCaveat: caveat,
      shortHistoryBadge,
    }
  }

  if (prediction.deadStockRiskTier === 'medium') {
    const thresholdPct = Math.round(prediction.decisionThreshold * 100)
    return {
      available: true,
      cautionLevel: 'medium',
      riskTier: prediction.deadStockRiskTier,
      probabilityPercent: probPct,
      predictedWeeklyDemand: prediction.predictedWeeklyDemand,
      headline: `Moderate dead-stock risk (${probPct}%)`,
      detail:
        `Approaching the ${thresholdPct}% dead-stock threshold. Consider smaller reorder quantities until demand stabilizes.`,
      historyCaveat: caveat,
      shortHistoryBadge,
    }
  }

  return {
    available: true,
    cautionLevel: 'low',
    riskTier: prediction.deadStockRiskTier,
    probabilityPercent: probPct,
    predictedWeeklyDemand: prediction.predictedWeeklyDemand,
    headline: `Low dead-stock risk (${probPct}%)`,
    detail: 'Active demand signal based on recent movement history.',
    historyCaveat: caveat,
    shortHistoryBadge,
  }
}

/**
 * Feature 3: Inventory Risk Summary and Distribution
 * - Computes risk counts, shares, and actual on-hand cost value at high risk.
 * - Inventory value is calculated strictly from (currentStock * unitCost), never predicted sales.
 */
export function computeInventoryRiskSummary(
  activeProducts: readonly ProductRecord[],
  predictions: readonly ProductMlPrediction[],
): InventoryRiskSummary {
  const activeProductIds = new Set<string>()
  for (const p of activeProducts) {
    if (p.isActive) activeProductIds.add(p.id)
  }

  const seen = new Set<string>()
  let highRiskCount = 0
  let mediumRiskCount = 0
  let lowRiskCount = 0
  let stockoutCount = 0
  let highRiskCostSum = 0
  let totalEvaluatedCostSum = 0
  let highRiskMissingValuationCount = 0
  let limitedHistoryCount = 0
  let truncatedHistoryCount = 0

  for (const pred of predictions) {
    if (!pred.product.isActive) continue
    if (seen.has(pred.product.id)) continue
    seen.add(pred.product.id)

    if (!pred.hasVerifiedSalesHistory) limitedHistoryCount += 1
    if (pred.isHistoryTruncated) truncatedHistoryCount += 1
    if (pred.isLikelyStockout) stockoutCount += 1

    const valuation = computeActualStockCostValue(pred.product)
    if (valuation.value !== null) {
      totalEvaluatedCostSum += valuation.value
    }

    if (pred.isPredictedDeadStock) {
      highRiskCount += 1
      if (valuation.value !== null) {
        highRiskCostSum += valuation.value
      } else if (pred.product.currentStock !== 0) {
        highRiskMissingValuationCount += 1
      }
    } else if (pred.deadStockRiskTier === 'medium') {
      mediumRiskCount += 1
    } else {
      lowRiskCount += 1
    }
  }

  const totalActiveProducts = activeProductIds.size
  const evaluatedCount = seen.size
  const unavailableCount = Math.max(0, totalActiveProducts - evaluatedCount)

  const [highRiskPct, mediumRiskPct, lowRiskPct] =
    computeReconciledPercentages([highRiskCount, mediumRiskCount, lowRiskCount])

  const roundedHighCost = roundTo2(highRiskCostSum)
  const roundedTotalCost = roundTo2(totalEvaluatedCostSum)
  const highRiskValueSharePct =
    roundedTotalCost > 0
      ? Math.round((roundedHighCost / roundedTotalCost) * 1000) / 10
      : null

  return {
    totalActiveProducts,
    evaluatedCount,
    unavailableCount,
    highRiskCount,
    mediumRiskCount,
    lowRiskCount,
    stockoutCount,
    highRiskPct,
    mediumRiskPct,
    lowRiskPct,
    highRiskInventoryCostValue: roundedHighCost,
    totalEvaluatedInventoryCostValue: roundedTotalCost,
    highRiskValueSharePct,
    highRiskMissingValuationCount,
    limitedHistoryCount,
    truncatedHistoryCount,
  }
}
