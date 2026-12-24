import type {
  InventoryMovementRecord,
  ProductRecord,
} from '../types/inventory.ts'

export interface ExportedDecisionTree {
  readonly children_left: readonly number[]
  readonly children_right: readonly number[]
  readonly feature: readonly number[]
  readonly threshold: readonly number[]
  readonly value: readonly number[]
}

export interface RegressionMetrics {
  readonly mae: number
  readonly rmse: number
  readonly mape_nonzero_pct: number
  readonly wape_pct: number
  readonly smape_pct: number
  readonly n_samples: number
  readonly n_nonzero_actuals: number
  readonly n_zero_actuals_excluded_from_mape: number
}

export interface ClassificationMetrics {
  readonly accuracy: number
  readonly precision: number
  readonly recall: number
  readonly f1: number
  readonly confusion_matrix: {
    readonly tn: number
    readonly fp: number
    readonly fn: number
    readonly tp: number
  }
  readonly n_samples: number
  readonly positive_rate_pct: number
}

export type ExportedDemandModel =
  | {
      readonly type: 'gradient_boosting_regressor'
      readonly model_name: string
      readonly learning_rate: number
      readonly init_prediction: number
      readonly trees: readonly ExportedDecisionTree[]
      readonly test_metrics: RegressionMetrics
      readonly validation_metrics: RegressionMetrics
    }
  | {
      readonly type: 'random_forest_regressor'
      readonly model_name: string
      readonly trees: readonly ExportedDecisionTree[]
      readonly test_metrics: RegressionMetrics
      readonly validation_metrics: RegressionMetrics
    }
  | {
      readonly type: 'linear_regressor'
      readonly model_name: string
      readonly mean: readonly number[]
      readonly scale: readonly number[]
      readonly coef: readonly number[]
      readonly intercept: number
      readonly test_metrics: RegressionMetrics
      readonly validation_metrics: RegressionMetrics
    }

export type ExportedDeadStockModel =
  | {
      readonly type: 'gradient_boosting_classifier'
      readonly model_name: string
      readonly features?: readonly string[]
      readonly learning_rate: number
      readonly init_logit: number
      readonly trees: readonly ExportedDecisionTree[]
      readonly decision_threshold?: number
      readonly test_metrics: ClassificationMetrics
      readonly validation_metrics: ClassificationMetrics
    }
  | {
      readonly type: 'random_forest_classifier'
      readonly model_name: string
      readonly features?: readonly string[]
      readonly trees: readonly ExportedDecisionTree[]
      readonly decision_threshold?: number
      readonly test_metrics: ClassificationMetrics
      readonly validation_metrics: ClassificationMetrics
    }
  | {
      readonly type: 'logistic_classifier'
      readonly model_name: string
      readonly features?: readonly string[]
      readonly mean: readonly number[]
      readonly scale: readonly number[]
      readonly coef: readonly number[]
      readonly intercept: number
      readonly decision_threshold?: number
      readonly test_metrics: ClassificationMetrics
      readonly validation_metrics: ClassificationMetrics
    }

export interface GoldenTestVector {
  readonly features: readonly number[]
  readonly expected_weekly_demand: number
  readonly expected_dead_stock_prob: number
  readonly expected_dead_stock_pred?: 0 | 1
}

export interface TrainedModelsBundle {
  readonly schema_version: number
  readonly generated_at_utc: string
  readonly split_methodology?: string
  readonly dataset: {
    readonly name: string
    readonly source_url: string
    readonly cleaned_transactions: number
    readonly eligible_skus: number
    readonly date_range: readonly [string, string]
  }
  readonly features: readonly string[]
  readonly dead_stock_features?: readonly string[]
  readonly demand_model: ExportedDemandModel
  readonly dead_stock_model: ExportedDeadStockModel
  readonly golden_vectors: readonly GoldenTestVector[]
}

export const DEFAULT_MOVEMENT_FETCH_LIMIT = 200

export type DeadStockRiskTier = 'high' | 'medium' | 'low'

export interface ProductMlPrediction {
  readonly product: ProductRecord
  readonly predictedWeeklyDemand: number
  readonly predicted4WeekDemand: number
  readonly deadStockProbability: number
  readonly isPredictedDeadStock: boolean
  readonly decisionThreshold: number
  readonly deadStockRiskTier: DeadStockRiskTier
  readonly estimatedDaysOfCover: number | null
  readonly hasVerifiedSalesHistory: boolean
  readonly observedSaleEvents: number
  readonly observedHistoryWeeks: number
  readonly isHistoryTruncated: boolean
}

export interface FeatureExtractionOptions {
  /** Number of complete 7-day weeks covered by the loaded movement window (1..8). */
  readonly observedWindowWeeks?: number
  /** True when the movement feed hit its fetch limit before covering 8 full weeks. */
  readonly isHistoryTruncated?: boolean
  /** Optional historical selling price from 4 weeks ago; when unavailable, price_change_4w = 0. */
  readonly historicalPrice4wAgo?: number | null
}

export interface ForecastMlOptions {
  /** Must match the limit passed to useBusinessMovements (default 200). */
  readonly movementFetchLimit?: number
}

function sigmoid(x: number): number {
  if (x >= 0) {
    const z = Math.exp(-x)
    return 1 / (1 + z)
  }
  const z = Math.exp(x)
  return z / (1 + z)
}

function evaluateTree(
  tree: ExportedDecisionTree,
  features: readonly number[],
): number {
  let node = 0
  while (tree.children_left[node] !== -1) {
    const featIdx = tree.feature[node]
    const thresh = tree.threshold[node]
    node =
      features[featIdx] <= thresh
        ? tree.children_left[node]
        : tree.children_right[node]
  }
  return tree.value[node]
}

export function predictWeeklyDemandFromFeatures(
  model: ExportedDemandModel,
  features: readonly number[],
): number {
  let raw = 0
  if (model.type === 'gradient_boosting_regressor') {
    raw = model.init_prediction
    for (const tree of model.trees) {
      raw += model.learning_rate * evaluateTree(tree, features)
    }
  } else if (model.type === 'random_forest_regressor') {
    for (const tree of model.trees) {
      raw += evaluateTree(tree, features)
    }
    raw /= Math.max(1, model.trees.length)
  } else {
    raw = model.intercept
    for (let i = 0; i < model.coef.length; i += 1) {
      const scaled =
        model.scale[i] > 0
          ? (features[i] - model.mean[i]) / model.scale[i]
          : 0
      raw += model.coef[i] * scaled
    }
  }
  return Math.max(0, raw)
}

export function predictDeadStockProbFromFeatures(
  model: ExportedDeadStockModel,
  features: readonly number[],
): number {
  if (model.type === 'gradient_boosting_classifier') {
    let logit = model.init_logit
    for (const tree of model.trees) {
      logit += model.learning_rate * evaluateTree(tree, features)
    }
    return sigmoid(logit)
  }
  if (model.type === 'random_forest_classifier') {
    let probSum = 0
    for (const tree of model.trees) {
      probSum += evaluateTree(tree, features)
    }
    return probSum / Math.max(1, model.trees.length)
  }
  let logit = model.intercept
  for (let i = 0; i < model.coef.length; i += 1) {
    const scaled =
      model.scale[i] > 0 ? (features[i] - model.mean[i]) / model.scale[i] : 0
    logit += model.coef[i] * scaled
  }
  return sigmoid(logit)
}

export function getDeadStockDecisionThreshold(
  model: ExportedDeadStockModel,
): number {
  const raw = model.decision_threshold
  return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 && raw < 1
    ? raw
    : 0.5
}

export function classifyDeadStockProbability(
  probability: number,
  threshold: number,
): 0 | 1 {
  return probability >= threshold ? 1 : 0
}

export function predictDeadStockClassFromFeatures(
  model: ExportedDeadStockModel,
  features: readonly number[],
): 0 | 1 {
  const prob = predictDeadStockProbFromFeatures(model, features)
  return classifyDeadStockProbability(prob, getDeadStockDecisionThreshold(model))
}

function getIsoWeekOfYear(date: Date): number {
  const target = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  )
  const dayNum = target.getUTCDay() || 7
  target.setUTCDate(target.getUTCDate() + 4 - dayNum)
  const yearStart = new Date(Date.UTC(target.getUTCFullYear(), 0, 1))
  return Math.ceil(((target.getTime() - yearStart.getTime()) / 86400000 + 1) / 7)
}

/**
 * Extracts the 19 past-only features for the v2 dead-stock classifier (whose
 * first 11 elements are the exact features expected by the demand model) from
 * a live ProductRecord and its audited 'sale' movements.
 *
 * Unloaded history beyond `observedWindowWeeks` is never treated as zero sales.
 * When historical selling-price snapshots are unavailable, `price_change_4w = 0`.
 */
export function extractProductFeatures(
  product: ProductRecord,
  productSaleMovements: readonly InventoryMovementRecord[],
  referenceDate: Date = new Date(),
  options?: FeatureExtractionOptions,
): {
  readonly features: readonly number[]
  readonly demandFeatures: readonly number[]
  readonly hasVerifiedSalesHistory: boolean
  readonly observedSaleEvents: number
  readonly observedHistoryWeeks: number
  readonly isHistoryTruncated: boolean
} {
  const refMs = referenceDate.getTime()
  const weekBuckets = [0, 0, 0, 0, 0, 0, 0, 0] // 0 = last 7d (lag_1) .. 7 = days 49..55 ago
  let mostRecentSaleDays: number | null = null
  let earliestMovementMs: number | null = null
  let observedSaleEvents = 0

  for (const mv of productSaleMovements) {
    if (mv.movementType !== 'sale') continue
    const soldQty = Math.abs(mv.quantityDelta)
    if (!(soldQty > 0)) continue

    const ts = Date.parse(mv.createdAt)
    if (Number.isNaN(ts) || ts > refMs) continue

    observedSaleEvents += 1
    if (earliestMovementMs === null || ts < earliestMovementMs) {
      earliestMovementMs = ts
    }

    const ageDays = (refMs - ts) / 86400000
    if (mostRecentSaleDays === null || ageDays < mostRecentSaleDays) {
      mostRecentSaleDays = ageDays
    }

    const weekIdx = Math.floor(ageDays / 7)
    if (weekIdx >= 0 && weekIdx < 8) {
      weekBuckets[weekIdx] += soldQty
    }
  }

  // Estimate SKU age in weeks from earliest known timestamp (never inventing earlier dates)
  const candidateStarts: number[] = []
  const createdMs = Date.parse(product.createdAt)
  if (!Number.isNaN(createdMs) && createdMs <= refMs) {
    candidateStarts.push(createdMs)
  }
  const baselineMs = Date.parse(product.baselineStockAt)
  if (!Number.isNaN(baselineMs) && baselineMs <= refMs) {
    candidateStarts.push(baselineMs)
  }
  if (earliestMovementMs !== null) {
    candidateStarts.push(earliestMovementMs)
  }
  const firstObservedMs =
    candidateStarts.length > 0 ? Math.min(...candidateStarts) : refMs
  const skuAgeWeeks = Math.max(
    1,
    Math.floor((refMs - firstObservedMs) / (7 * 86400000)),
  )

  const maxWindowWeeks = Math.max(
    1,
    Math.min(8, Math.floor(options?.observedWindowWeeks ?? 8)),
  )
  const target8wHorizon = Math.min(8, skuAgeWeeks)
  const isHistoryTruncated = Boolean(
    options?.isHistoryTruncated && maxWindowWeeks < target8wHorizon,
  )
  const effectiveWeeks8w = Math.max(
    1,
    Math.min(target8wHorizon, maxWindowWeeks),
  )

  // 4-week stats (if truncated below 4 weeks, average only over observed weeks)
  const effectiveWeeks4w = Math.max(1, Math.min(4, maxWindowWeeks))
  const slice4w = weekBuckets.slice(0, effectiveWeeks4w)
  const lag1 = weekBuckets[0]
  const lag2 = weekBuckets[1]
  const lag4 = effectiveWeeks4w >= 4 ? weekBuckets[3] : slice4w[slice4w.length - 1]
  const rollMean4w =
    slice4w.reduce((sum, v) => sum + v, 0) / effectiveWeeks4w
  const variance4w =
    slice4w.reduce((acc, v) => acc + (v - rollMean4w) ** 2, 0) /
    effectiveWeeks4w
  const rollStd4w = Math.sqrt(variance4w)
  const rollMax4w = Math.max(...slice4w)
  const observedNonzero4w = slice4w.filter((v) => v > 0).length
  const nonzeroWeeks4w =
    effectiveWeeks4w < 4 && options?.isHistoryTruncated
      ? Math.min(4, Math.round(observedNonzero4w * (4 / effectiveWeeks4w)))
      : observedNonzero4w

  // 8-week stats over genuinely observed weeks only (Python rolling(8, min_periods=1) semantics)
  const slice8w = weekBuckets.slice(0, effectiveWeeks8w)
  const rollMean8w =
    slice8w.reduce((sum, v) => sum + v, 0) / effectiveWeeks8w
  const variance8w =
    slice8w.reduce((acc, v) => acc + (v - rollMean8w) ** 2, 0) /
    effectiveWeeks8w
  const rollStd8w = Math.sqrt(variance8w)
  const observedNonzero8w = slice8w.filter((v) => v > 0).length
  const activeRate8w = Math.min(
    1,
    Math.max(0, observedNonzero8w / effectiveWeeks8w),
  )
  const nonzeroWeeks8w = isHistoryTruncated
    ? Math.min(8, Math.round(observedNonzero8w * (target8wHorizon / effectiveWeeks8w)))
    : observedNonzero8w

  const demandTrend4wVs8w = (rollMean4w - rollMean8w) / (rollMean8w + 1)
  const cv4w = rollStd4w / (rollMean4w + 1)

  const rawDaysSinceSale =
    mostRecentSaleDays !== null
      ? mostRecentSaleDays
      : Math.max(0, product.unsoldDays)
  const daysSinceLastSale = Math.min(365, Math.max(0, rawDaysSinceSale))

  const unitPrice = Math.max(
    0,
    product.sellingPrice > 0 ? product.sellingPrice : Math.max(0, product.unitCost),
  )
  const logUnitPrice = Math.log1p(unitPrice)

  // Preserve price_change_4w = 0 when historical selling prices are unavailable
  const histPrice = options?.historicalPrice4wAgo
  const priceChange4w =
    typeof histPrice === 'number' && Number.isFinite(histPrice) && histPrice >= 0
      ? Math.max(-1, Math.min(5, (unitPrice - histPrice) / (histPrice + 1)))
      : 0

  const isoWeek = getIsoWeekOfYear(referenceDate)
  const angle = (2 * Math.PI * isoWeek) / 52
  const weekSin = Math.sin(angle)
  const weekCos = Math.cos(angle)

  const demandFeatures = [
    lag1,
    lag2,
    lag4,
    rollMean4w,
    rollStd4w,
    rollMax4w,
    nonzeroWeeks4w,
    daysSinceLastSale,
    unitPrice,
    weekSin,
    weekCos,
  ] as const

  const features = [
    ...demandFeatures,
    rollMean8w,
    rollStd8w,
    nonzeroWeeks8w,
    demandTrend4wVs8w,
    cv4w,
    activeRate8w,
    logUnitPrice,
    priceChange4w,
  ] as const

  return {
    features,
    demandFeatures,
    hasVerifiedSalesHistory:
      observedSaleEvents > 0 || product.agingSource === 'verified_sale',
    observedSaleEvents,
    observedHistoryWeeks: effectiveWeeks8w,
    isHistoryTruncated,
  }
}

export function forecastProductsWithMl(
  bundle: TrainedModelsBundle,
  products: readonly ProductRecord[],
  movements: readonly InventoryMovementRecord[],
  referenceDate: Date = new Date(),
  options?: ForecastMlOptions,
): readonly ProductMlPrediction[] {
  const refMs = referenceDate.getTime()
  const fetchLimit = options?.movementFetchLimit ?? DEFAULT_MOVEMENT_FETCH_LIMIT

  // Detect whether the store-wide movement feed hit its fetch cap before covering 8 weeks.
  let oldestLoadedMs: number | null = null
  const salesByProduct = new Map<string, InventoryMovementRecord[]>()

  for (const mv of movements) {
    const ts = Date.parse(mv.createdAt)
    if (!Number.isNaN(ts) && ts <= refMs) {
      if (oldestLoadedMs === null || ts < oldestLoadedMs) {
        oldestLoadedMs = ts
      }
    }
    if (mv.movementType !== 'sale') continue
    const list = salesByProduct.get(mv.productId) ?? []
    list.push(mv)
    salesByProduct.set(mv.productId, list)
  }

  let observedWindowWeeks = 8
  let feedTruncated = false
  if (movements.length >= fetchLimit && oldestLoadedMs !== null) {
    const spanDays = Math.max(0, (refMs - oldestLoadedMs) / 86400000)
    const coveredWeeks = Math.max(1, Math.min(8, Math.floor(spanDays / 7)))
    if (coveredWeeks < 8) {
      observedWindowWeeks = coveredWeeks
      feedTruncated = true
    }
  }

  const deadStockUses19 =
    (bundle.dead_stock_model.features?.length ??
      bundle.dead_stock_features?.length ??
      bundle.features.length) >= 19

  const results: ProductMlPrediction[] = []
  for (const product of products) {
    if (!product.isActive || product.posEligible === false) continue

    const productSales = salesByProduct.get(product.id) ?? []
    const {
      features,
      demandFeatures,
      hasVerifiedSalesHistory,
      observedSaleEvents,
      observedHistoryWeeks,
      isHistoryTruncated,
    } = extractProductFeatures(product, productSales, referenceDate, {
      observedWindowWeeks,
      isHistoryTruncated: feedTruncated,
    })

    const weeklyDemand = predictWeeklyDemandFromFeatures(
      bundle.demand_model,
      demandFeatures,
    )
    const roundedWeekly = Math.round(weeklyDemand * 10) / 10
    const rounded4Week = Math.round(weeklyDemand * 4 * 10) / 10
    const deadStockProb = predictDeadStockProbFromFeatures(
      bundle.dead_stock_model,
      deadStockUses19 ? features : demandFeatures,
    )
    const decisionThreshold = getDeadStockDecisionThreshold(
      bundle.dead_stock_model,
    )
    const isPredictedDeadStock =
      classifyDeadStockProbability(deadStockProb, decisionThreshold) === 1
    const deadStockRiskTier: DeadStockRiskTier = isPredictedDeadStock
      ? 'high'
      : deadStockProb >= decisionThreshold * 0.6
        ? 'medium'
        : 'low'

    const dailyDemand = weeklyDemand / 7
    const estimatedDaysOfCover =
      dailyDemand > 0.05
        ? Math.min(999, Math.round(product.currentStock / dailyDemand))
        : null

    results.push({
      product,
      predictedWeeklyDemand: roundedWeekly,
      predicted4WeekDemand: rounded4Week,
      deadStockProbability: Math.round(deadStockProb * 1000) / 1000,
      isPredictedDeadStock,
      decisionThreshold,
      deadStockRiskTier,
      estimatedDaysOfCover,
      hasVerifiedSalesHistory,
      observedSaleEvents,
      observedHistoryWeeks,
      isHistoryTruncated,
    })
  }

  return results.sort(
    (a, b) =>
      b.deadStockProbability - a.deadStockProbability ||
      b.predictedWeeklyDemand - a.predictedWeeklyDemand ||
      a.product.productName.localeCompare(b.product.productName),
  )
}
