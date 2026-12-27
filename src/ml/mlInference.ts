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

export interface IntervalMetrics {
  readonly nominal_coverage_pct: number
  readonly empirical_coverage_pct: number
  readonly mean_interval_width_units: number
  readonly pinball_loss_p20: number
  readonly pinball_loss_p80: number
}

export interface QuantileHead {
  readonly quantile: number
  readonly target_transform?: 'none' | 'sqrt' | 'log1p'
  readonly zero_snap_threshold?: number
  readonly trees: readonly ExportedDecisionTree[]
}

export interface ClassificationMetrics {
  readonly accuracy: number
  readonly precision: number
  readonly recall: number
  readonly f1: number
  readonly roc_auc?: number
  readonly pr_auc?: number
  readonly brier_score?: number
  readonly log_loss?: number
  readonly balanced_accuracy?: number
  readonly mcc?: number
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
      readonly type: 'lgbm_regressor'
      readonly model_name: string
      readonly features?: readonly string[]
      readonly target_transform?: 'none' | 'sqrt' | 'log1p'
      readonly zero_snap_threshold?: number
      readonly trees: readonly ExportedDecisionTree[]
      readonly quantile_low?: QuantileHead
      readonly quantile_high?: QuantileHead
      readonly interval_metrics?: IntervalMetrics
      readonly test_metrics: RegressionMetrics
      readonly test_full_2yr_metrics?: RegressionMetrics
      readonly validation_metrics: RegressionMetrics
    }
  | {
      readonly type: 'gradient_boosting_regressor'
      readonly model_name: string
      readonly features?: readonly string[]
      readonly learning_rate: number
      readonly init_prediction: number
      readonly trees: readonly ExportedDecisionTree[]
      readonly test_metrics: RegressionMetrics
      readonly validation_metrics: RegressionMetrics
    }
  | {
      readonly type: 'random_forest_regressor'
      readonly model_name: string
      readonly features?: readonly string[]
      readonly trees: readonly ExportedDecisionTree[]
      readonly test_metrics: RegressionMetrics
      readonly validation_metrics: RegressionMetrics
    }
  | {
      readonly type: 'linear_regressor'
      readonly model_name: string
      readonly features?: readonly string[]
      readonly mean: readonly number[]
      readonly scale: readonly number[]
      readonly coef: readonly number[]
      readonly intercept: number
      readonly test_metrics: RegressionMetrics
      readonly validation_metrics: RegressionMetrics
    }

export type ExportedDeadStockModel =
  | {
      readonly type: 'lgbm_classifier'
      readonly model_name: string
      readonly features?: readonly string[]
      readonly trees: readonly ExportedDecisionTree[]
      readonly decision_threshold?: number
      readonly test_metrics: ClassificationMetrics
      readonly test_full_2yr_metrics?: ClassificationMetrics
      readonly validation_metrics: ClassificationMetrics
    }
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
  readonly expected_weekly_demand_low?: number
  readonly expected_weekly_demand_high?: number
  readonly expected_dead_stock_prob: number
  readonly expected_dead_stock_pred?: 0 | 1
}

export interface TrainedModelsBundle {
  readonly schema_version: number
  readonly generated_at_utc: string
  readonly split_methodology?: string
  readonly currency_invariant?: boolean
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

/**
 * Optional server-aggregated weekly sales bucket (returned by migration 015
 * `get_ml_weekly_sales_history` RPC) to bypass the 200-movement client cap.
 */
export interface WeeklySalesBucketRecord {
  readonly productId: string
  /** 0 = most recent 7 days, 1 = days 7..13 ago, ..., 25 = 26 weeks ago. */
  readonly weekOffset: number
  readonly qtySold: number
  readonly txCount: number
  readonly hadStockout: boolean
  readonly lastSaleAt: string | null
}

export interface ProductMlPrediction {
  readonly product: ProductRecord
  readonly predictedWeeklyDemand: number
  readonly predictedWeeklyDemandLow: number
  readonly predictedWeeklyDemandHigh: number
  readonly predicted4WeekDemand: number
  readonly predicted4WeekDemandLow: number
  readonly predicted4WeekDemandHigh: number
  readonly deadStockProbability: number
  readonly isPredictedDeadStock: boolean
  readonly isLikelyStockout: boolean
  readonly decisionThreshold: number
  readonly deadStockRiskTier: DeadStockRiskTier
  readonly riskReasons: readonly string[]
  readonly estimatedDaysOfCover: number | null
  readonly hasVerifiedSalesHistory: boolean
  readonly observedSaleEvents: number
  readonly observedHistoryWeeks: number
  readonly isHistoryTruncated: boolean
}

export interface StoreFeatureContext {
  /** Median selling price across active store products (currency-invariant denominator). */
  readonly storeMedianPrice: number
  /** Product's percentile rank (0..1) of unit price within the store. */
  readonly pricePctRankInStore: number
  /** Store-wide 4w vs 8w demand momentum. */
  readonly storeMomentum4wVs8w: number
  /** Product's percentile rank (0..1) of 4w mean demand within the store. */
  readonly skuVelocityPctRank4w: number
}

export interface FeatureExtractionOptions {
  /** Number of complete 7-day weeks covered by the loaded movement window (1..26). */
  readonly observedWindowWeeks?: number
  /** True when the movement feed hit its fetch limit before covering the full window. */
  readonly isHistoryTruncated?: boolean
  /** Optional historical selling price from 4 weeks ago; when unavailable, price_change_4w = 0. */
  readonly historicalPrice4wAgo?: number | null
  /** Optional cross-SKU store snapshot context (auto-computed in forecastProductsWithMl). */
  readonly storeContext?: StoreFeatureContext
  /** Optional pre-aggregated 26-week buckets from `get_ml_weekly_sales_history` RPC. */
  readonly weeklyBuckets?: readonly WeeklySalesBucketRecord[]
}

export interface ForecastMlOptions {
  /** Must match the limit passed to useBusinessMovements (default 200). */
  readonly movementFetchLimit?: number
  /** Optional pre-aggregated 26-week history from server RPC (eliminates 200-movement cap). */
  readonly weeklyHistory?: readonly WeeklySalesBucketRecord[]
}

function sigmoid(x: number): number {
  if (x >= 0) {
    const z = Math.exp(-x)
    return 1 / (1 + z)
  }
  const z = Math.exp(x)
  return z / (1 + z)
}

function median(values: readonly number[]): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2
}

function computeEwma(
  values: readonly number[],
  alpha: number,
  binary = false,
): number {
  let num = 0
  let den = 0
  for (let k = 0; k < values.length; k += 1) {
    const w = (1 - alpha) ** k
    const v = binary ? (values[k] > 0 ? 1 : 0) : values[k]
    num += w * v
    den += w
  }
  return den > 0 ? num / den : 0
}

function computePercentileRanks(values: readonly number[]): readonly number[] {
  if (values.length <= 1) return values.map(() => 0.5)
  return values.map((val) => {
    let less = 0
    let equal = 0
    for (const other of values) {
      if (other < val) less += 1
      else if (other === val) equal += 1
    }
    return (less + (equal + 1) / 2) / values.length
  })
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

function evaluateLgbmRegressionHead(
  trees: readonly ExportedDecisionTree[],
  features: readonly number[],
  targetTransform?: 'none' | 'sqrt' | 'log1p',
  zeroSnapThreshold?: number,
): number {
  let raw = 0
  for (const tree of trees) {
    raw += evaluateTree(tree, features)
  }
  let pred = Math.max(0, raw)
  if (targetTransform === 'sqrt') {
    pred = pred * pred
  } else if (targetTransform === 'log1p') {
    pred = Math.expm1(Math.min(12, pred))
  }
  const snap = zeroSnapThreshold ?? 0
  if (snap > 0 && pred < snap) {
    pred = 0
  }
  return Math.max(0, pred)
}

export function predictWeeklyDemandFromFeatures(
  model: ExportedDemandModel,
  features: readonly number[],
): number {
  if (model.type === 'lgbm_regressor') {
    return evaluateLgbmRegressionHead(
      model.trees,
      features,
      model.target_transform,
      model.zero_snap_threshold,
    )
  }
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

/**
 * Predicts point forecast plus P20–P80 weekly demand interval (enforcing low <= point <= high).
 */
export function predictWeeklyDemandIntervalFromFeatures(
  model: ExportedDemandModel,
  features: readonly number[],
): {
  readonly point: number
  readonly low: number
  readonly high: number
} {
  const point = predictWeeklyDemandFromFeatures(model, features)
  if (model.type !== 'lgbm_regressor') {
    return {
      point,
      low: Math.max(0, point * 0.7),
      high: point * 1.3,
    }
  }
  const rawLow = model.quantile_low
    ? evaluateLgbmRegressionHead(
        model.quantile_low.trees,
        features,
        model.quantile_low.target_transform,
        model.quantile_low.zero_snap_threshold,
      )
    : point * 0.7
  const rawHigh = model.quantile_high
    ? evaluateLgbmRegressionHead(
        model.quantile_high.trees,
        features,
        model.quantile_high.target_transform,
        model.quantile_high.zero_snap_threshold,
      )
    : point * 1.3

  return {
    point,
    low: Math.max(0, Math.min(point, rawLow)),
    high: Math.max(point, rawHigh),
  }
}

export function predictDeadStockProbFromFeatures(
  model: ExportedDeadStockModel,
  features: readonly number[],
): number {
  if (model.type === 'lgbm_classifier') {
    let logit = 0
    for (const tree of model.trees) {
      logit += evaluateTree(tree, features)
    }
    return sigmoid(logit)
  }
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
 * Generates concise, strictly factual plain-language explanation chips directly
 * from the extracted features and stock state (never invents metrics).
 */
export function buildRiskReasons(params: {
  readonly daysSinceLastSale: number
  readonly txCount4w: number
  readonly activeRate8w: number
  readonly observedNonzero8w: number
  readonly effectiveWeeks8w: number
  readonly txTrend4wVs8w: number
  readonly skuVelocityPctRank4w: number
  readonly isLikelyStockout: boolean
  readonly isPredictedDeadStock: boolean
}): readonly string[] {
  const reasons: string[] = []

  if (params.isLikelyStockout) {
    reasons.push('Out of stock recently — low sales likely due to stockout')
    if (params.txCount4w > 0) {
      reasons.push(
        `${Math.round(params.txCount4w)} ${Math.round(params.txCount4w) === 1 ? 'order' : 'orders'} in last 4 weeks before stockout`,
      )
    }
    return reasons.slice(0, 3)
  }

  const days = Math.round(params.daysSinceLastSale)
  if (params.isPredictedDeadStock) {
    if (days >= 14) {
      reasons.push(`No sales in ${days} days`)
    }
    if (params.txCount4w === 0) {
      reasons.push('0 orders in the last 4 weeks')
    } else if (params.txTrend4wVs8w <= -0.25) {
      const dropPct = Math.min(99, Math.round(Math.abs(params.txTrend4wVs8w) * 100))
      reasons.push(`Order frequency down ~${dropPct}% vs. prior 8w average`)
    }
    if (params.activeRate8w <= 0.25 && params.effectiveWeeks8w >= 4) {
      reasons.push(
        `Active in only ${params.observedNonzero8w} of last ${params.effectiveWeeks8w} weeks`,
      )
    }
    if (reasons.length < 3 && params.skuVelocityPctRank4w <= 0.25) {
      reasons.push('Bottom 25% sales velocity in your shop')
    }
  } else {
    if (params.txCount4w >= 3) {
      reasons.push(
        `Steady demand (${Math.round(params.txCount4w)} orders in last 4 weeks)`,
      )
    } else if (days <= 7) {
      reasons.push(days === 0 ? 'Sold today' : `Sold ${days}d ago`)
    }
    if (params.activeRate8w >= 0.6 && params.effectiveWeeks8w >= 2) {
      reasons.push(
        `Active in ${params.observedNonzero8w} of last ${params.effectiveWeeks8w} weeks`,
      )
    }
    if (params.skuVelocityPctRank4w >= 0.75) {
      reasons.push('Top 25% velocity in your shop')
    }
  }

  return reasons.slice(0, 3)
}

/**
 * Extracts all 56 strictly past-only, 100% CURRENCY-INVARIANT v4 features
 * from a live ProductRecord and either raw movements or server-aggregated 26w buckets.
 *
 * Scaling all prices in a store by any positive currency constant k (e.g. £1 -> ₹105)
 * produces EXACTLY 0.0 change in all 56 features.
 */
export function extractProductFeatures(
  product: ProductRecord,
  productMovements: readonly InventoryMovementRecord[],
  referenceDate: Date = new Date(),
  options?: FeatureExtractionOptions,
): {
  readonly features: readonly number[]
  readonly rawUnitPrice: number
  readonly rollMean4w: number
  readonly rollMean8w: number
  readonly daysSinceLastSale: number
  readonly txCount4w: number
  readonly activeRate8w: number
  readonly observedNonzero8w: number
  readonly txTrend4wVs8w: number
  readonly isLikelyStockout: boolean
  readonly hasVerifiedSalesHistory: boolean
  readonly observedSaleEvents: number
  readonly observedHistoryWeeks: number
  readonly isHistoryTruncated: boolean
} {
  const refMs = referenceDate.getTime()
  const weekBuckets = new Array<number>(26).fill(0)
  const txBuckets = new Array<number>(26).fill(0)
  const returnBuckets = new Array<number>(26).fill(0)
  let mostRecentSaleDays: number | null = null
  let earliestMovementMs: number | null = null
  let observedSaleEvents = 0
  let recentStockoutObserved = false

  if (options?.weeklyBuckets !== undefined) {
    for (const b of options.weeklyBuckets) {
      if (b.weekOffset >= 0 && b.weekOffset < 26) {
        weekBuckets[b.weekOffset] += Math.max(0, b.qtySold)
        txBuckets[b.weekOffset] += Math.max(0, b.txCount)
        observedSaleEvents += Math.max(0, b.txCount)
        if (b.weekOffset < 4 && b.hadStockout) {
          recentStockoutObserved = true
        }
        if (b.lastSaleAt) {
          const ts = Date.parse(b.lastSaleAt)
          if (!Number.isNaN(ts) && ts <= refMs) {
            const ageDays = (refMs - ts) / 86400000
            if (mostRecentSaleDays === null || ageDays < mostRecentSaleDays) {
              mostRecentSaleDays = ageDays
            }
            if (earliestMovementMs === null || ts < earliestMovementMs) {
              earliestMovementMs = ts
            }
          }
        }
      }
    }
  } else {
    for (const mv of productMovements) {
      const ts = Date.parse(mv.createdAt)
      if (Number.isNaN(ts) || ts > refMs) continue
      const ageDays = (refMs - ts) / 86400000
      if (ageDays <= 28 && mv.stockAfter <= 0) {
        recentStockoutObserved = true
      }
      if (mv.movementType === 'return') {
        const returnWeek = Math.floor(ageDays / 7)
        if (returnWeek >= 0 && returnWeek < 26) returnBuckets[returnWeek] += Math.abs(mv.quantityDelta)
        continue
      }
      if (mv.movementType !== 'sale') continue
      const soldQty = Math.abs(mv.quantityDelta)
      if (!(soldQty > 0)) continue

      observedSaleEvents += 1
      if (earliestMovementMs === null || ts < earliestMovementMs) {
        earliestMovementMs = ts
      }
      if (mostRecentSaleDays === null || ageDays < mostRecentSaleDays) {
        mostRecentSaleDays = ageDays
      }
      const weekIdx = Math.floor(ageDays / 7)
      if (weekIdx >= 0 && weekIdx < 26) {
        weekBuckets[weekIdx] += soldQty
        txBuckets[weekIdx] += 1
      }
    }
    // Returned goods were not demand. A week never goes below zero.
    for (let week = 0; week < 26; week += 1) {
      weekBuckets[week] = Math.max(0, weekBuckets[week] - returnBuckets[week])
    }
  }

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
  const skuAgeWeeksRaw = Math.max(
    1,
    Math.floor((refMs - firstObservedMs) / (7 * 86400000)),
  )
  const skuAgeWeeks = Math.min(104, skuAgeWeeksRaw)

  const maxWindowWeeks = Math.max(
    1,
    Math.min(26, Math.floor(options?.observedWindowWeeks ?? 26)),
  )
  const target8wHorizon = Math.min(8, skuAgeWeeksRaw)
  const target12wHorizon = Math.min(12, skuAgeWeeksRaw)
  const target26wHorizon = Math.min(26, skuAgeWeeksRaw)
  const isHistoryTruncated = Boolean(
    options?.isHistoryTruncated && maxWindowWeeks < target8wHorizon,
  )

  const effectiveWeeks2w = Math.max(1, Math.min(2, maxWindowWeeks))
  const effectiveWeeks4w = Math.max(1, Math.min(4, maxWindowWeeks))
  const effectiveWeeks8w = Math.max(1, Math.min(target8wHorizon, maxWindowWeeks))
  const effectiveWeeks12w = Math.max(1, Math.min(target12wHorizon, maxWindowWeeks))
  const effectiveWeeks26w = Math.max(1, Math.min(target26wHorizon, maxWindowWeeks))

  // 4-week stats
  const slice4w = weekBuckets.slice(0, effectiveWeeks4w)
  const txSlice4w = txBuckets.slice(0, effectiveWeeks4w)
  const lag1 = weekBuckets[0]
  const lag2 = weekBuckets[1]
  const lag3 = effectiveWeeks4w >= 3 ? weekBuckets[2] : slice4w[slice4w.length - 1]
  const lag4 = effectiveWeeks4w >= 4 ? weekBuckets[3] : slice4w[slice4w.length - 1]
  const rollMean4w =
    slice4w.reduce((sum, v) => sum + v, 0) / effectiveWeeks4w
  const variance4w =
    slice4w.reduce((acc, v) => acc + (v - rollMean4w) ** 2, 0) /
    effectiveWeeks4w
  const rollStd4w = Math.sqrt(variance4w)
  const rollMax4w = Math.max(...slice4w)
  const rollMin4w = Math.min(...slice4w)
  const rollMedian4w = median(slice4w)
  const observedNonzero4w = slice4w.filter((v) => v > 0).length
  const nonzeroWeeks4w =
    effectiveWeeks4w < 4 && options?.isHistoryTruncated
      ? Math.min(4, Math.round(observedNonzero4w * (4 / effectiveWeeks4w)))
      : observedNonzero4w

  // 8-week stats
  const slice8w = weekBuckets.slice(0, effectiveWeeks8w)
  const txSlice8w = txBuckets.slice(0, effectiveWeeks8w)
  const sumQty8wObserved = slice8w.reduce((sum, v) => sum + v, 0)
  const rollMean8w = sumQty8wObserved / effectiveWeeks8w
  const variance8w =
    slice8w.reduce((acc, v) => acc + (v - rollMean8w) ** 2, 0) /
    effectiveWeeks8w
  const rollStd8w = Math.sqrt(variance8w)
  const rollMedian8w = median(slice8w)
  const observedNonzero8w = slice8w.filter((v) => v > 0).length
  const activeRate8w = Math.min(
    1,
    Math.max(0, observedNonzero8w / effectiveWeeks8w),
  )
  const nonzeroWeeks8w = isHistoryTruncated
    ? Math.min(8, Math.round(observedNonzero8w * (target8wHorizon / effectiveWeeks8w)))
    : observedNonzero8w

  // 12-week & 26-week stats
  const slice12w = weekBuckets.slice(0, effectiveWeeks12w)
  const txSlice12w = txBuckets.slice(0, effectiveWeeks12w)
  const rollMean12w =
    slice12w.reduce((sum, v) => sum + v, 0) / effectiveWeeks12w
  const observedNonzero12w = slice12w.filter((v) => v > 0).length
  const activeRate12w = Math.min(
    1,
    Math.max(0, observedNonzero12w / effectiveWeeks12w),
  )

  const slice26w = weekBuckets.slice(0, effectiveWeeks26w)
  const txSlice26w = txBuckets.slice(0, effectiveWeeks26w)
  const rollMean26w =
    slice26w.reduce((sum, v) => sum + v, 0) / effectiveWeeks26w
  const observedNonzero26w = slice26w.filter((v) => v > 0).length
  const activeRate26w = Math.min(
    1,
    Math.max(0, observedNonzero26w / effectiveWeeks26w),
  )
  const cumActiveRate = activeRate26w
  const logCumMeanQty = Math.log1p(Math.max(0, rollMean26w))
  const txMean26w =
    txSlice26w.reduce((sum, v) => sum + v, 0) / effectiveWeeks26w
  const logCumMeanTx = Math.log1p(Math.max(0, txMean26w))

  const demandTrend4wVs8w = (rollMean4w - rollMean8w) / (rollMean8w + 1)
  const demandTrend4wVs12w = (rollMean4w - rollMean12w) / (rollMean12w + 1)
  const recentMomentum2wVs4w =
    (0.5 * (lag1 + lag2) - rollMean4w) / (rollMean4w + 1)
  const cv4w = rollStd4w / (rollMean4w + 1)

  const rawDaysSinceSale =
    mostRecentSaleDays !== null
      ? mostRecentSaleDays
      : Math.max(0, product.unsoldDays)
  const daysSinceLastSale = Math.min(365, Math.max(0, rawDaysSinceSale))
  const zeroStreakWeeks = Math.min(
    52,
    Math.max(0, Math.floor(daysSinceLastSale / 7) - 1),
  )

  const isoWeek = getIsoWeekOfYear(referenceDate)
  const angle = (2 * Math.PI * isoWeek) / 52
  const weekSin = Math.sin(angle)
  const weekCos = Math.cos(angle)
  const weekSin2 = Math.sin(2 * angle)
  const weekCos2 = Math.cos(2 * angle)

  const ewma4w = computeEwma(slice8w, 0.5, false)
  const ewma8w = computeEwma(slice8w, 0.25, false)
  const ewmaActive8w = computeEwma(slice8w, 0.35, true)
  const ewmaTx4w = computeEwma(txSlice8w, 0.5, false)
  const ewmaTx8w = computeEwma(txSlice8w, 0.25, false)

  // Transaction frequency features
  const txCount1w = txBuckets[0]
  const txObserved2w = txBuckets
    .slice(0, effectiveWeeks2w)
    .reduce((s, v) => s + v, 0)
  const txCount2w =
    effectiveWeeks2w < 2 && options?.isHistoryTruncated
      ? txObserved2w * (2 / effectiveWeeks2w)
      : txObserved2w
  const txObserved4w = txSlice4w.reduce((s, v) => s + v, 0)
  const txCount4w =
    effectiveWeeks4w < 4 && options?.isHistoryTruncated
      ? txObserved4w * (4 / effectiveWeeks4w)
      : txObserved4w
  const txObserved8w = txSlice8w.reduce((s, v) => s + v, 0)
  const txCount8w = isHistoryTruncated
    ? txObserved8w * (target8wHorizon / effectiveWeeks8w)
    : txObserved8w
  const txObserved12w = txSlice12w.reduce((s, v) => s + v, 0)
  const txCount12w =
    options?.isHistoryTruncated && effectiveWeeks12w < target12wHorizon
      ? txObserved12w * (target12wHorizon / effectiveWeeks12w)
      : txObserved12w
  const txMedian4w = median(txSlice4w)

  const txMean4w = txCount4w / 4
  const txMean8w = txCount8w / Math.max(1, target8wHorizon)
  const txMean12w = txCount12w / Math.max(1, target12wHorizon)
  const txTrend4wVs8w = (txMean4w - txMean8w) / (txMean8w + 1)
  const txTrend4wVs12w = (txMean4w - txMean12w) / (txMean12w + 1)

  const avgQtyPerTx8w =
    txObserved8w > 0 ? sumQty8wObserved / Math.max(1, txObserved8w) : 0
  const expectedQtyFromTx = ewmaTx4w * avgQtyPerTx8w

  const expectedInterSaleDays = 7 / Math.max(activeRate8w, 0.125)
  const ratioDaysSinceToCadence = Math.min(
    25,
    Math.max(0, daysSinceLastSale / (expectedInterSaleDays + 7)),
  )

  // Purely currency-invariant price & store-relative signals
  const rawUnitPrice = Math.max(
    0,
    product.sellingPrice > 0 ? product.sellingPrice : Math.max(0, product.unitCost),
  )
  const histPrice = options?.historicalPrice4wAgo
  const priceChange4w =
    typeof histPrice === 'number' && Number.isFinite(histPrice) && histPrice > 0
      ? Math.max(-1, Math.min(5, (rawUnitPrice - histPrice) / histPrice))
      : 0

  const storeMedPrice = options?.storeContext?.storeMedianPrice
  const priceRatioToStoreMedian =
    typeof storeMedPrice === 'number' &&
    Number.isFinite(storeMedPrice) &&
    storeMedPrice > 0
      ? Math.min(50, Math.max(0, rawUnitPrice / storeMedPrice))
      : 1
  const logPriceRatioToStoreMedian = Math.log1p(priceRatioToStoreMedian)
  const pricePctRankInStore = options?.storeContext?.pricePctRankInStore ?? 0.5
  const skuVelocityPctRank4w = options?.storeContext?.skuVelocityPctRank4w ?? 0.5
  const storeMomentum4wVs8w = Math.max(
    -1,
    Math.min(5, options?.storeContext?.storeMomentum4wVs8w ?? 0),
  )
  const relativeMomentumVsStore = Math.max(
    -5,
    Math.min(5, demandTrend4wVs8w - storeMomentum4wVs8w),
  )

  const hasVerifiedSalesHistory =
    observedSaleEvents > 0 || product.agingSource === 'verified_sale'
  // Stockout disambiguation: if out of stock now (or hit 0 stock recently) with prior demand,
  // zero recent sales indicates a stockout / lost sales rather than dead stock.
  const isLikelyStockout =
    (product.currentStock <= 0 && hasVerifiedSalesHistory) ||
    (recentStockoutObserved && product.currentStock <= 0)

  // Exact 56-feature v4 order matching ml/train_v4_models.py V4_FEATURES
  const features = [
    lag1,
    lag2,
    lag3,
    lag4,
    rollMean4w,
    rollStd4w,
    rollMax4w,
    rollMin4w,
    rollMedian4w,
    nonzeroWeeks4w,
    daysSinceLastSale,
    zeroStreakWeeks,
    weekSin,
    weekCos,
    weekSin2,
    weekCos2,
    rollMean8w,
    rollStd8w,
    rollMedian8w,
    nonzeroWeeks8w,
    demandTrend4wVs8w,
    recentMomentum2wVs4w,
    cv4w,
    activeRate8w,
    ewma4w,
    ewma8w,
    ewmaActive8w,
    txCount1w,
    txCount2w,
    txCount4w,
    txCount8w,
    txCount12w,
    ewmaTx4w,
    ewmaTx8w,
    txMedian4w,
    txTrend4wVs8w,
    txTrend4wVs12w,
    avgQtyPerTx8w,
    expectedQtyFromTx,
    ratioDaysSinceToCadence,
    skuAgeWeeks,
    rollMean12w,
    activeRate12w,
    demandTrend4wVs12w,
    rollMean26w,
    activeRate26w,
    cumActiveRate,
    logCumMeanQty,
    logCumMeanTx,
    priceChange4w,
    priceRatioToStoreMedian,
    logPriceRatioToStoreMedian,
    pricePctRankInStore,
    skuVelocityPctRank4w,
    storeMomentum4wVs8w,
    relativeMomentumVsStore,
  ] as const

  return {
    features,
    rawUnitPrice,
    rollMean4w,
    rollMean8w,
    daysSinceLastSale,
    txCount4w,
    activeRate8w,
    observedNonzero8w,
    txTrend4wVs8w,
    isLikelyStockout,
    hasVerifiedSalesHistory,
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
  const hasServerWeeklyHistory = Boolean(
    options?.weeklyHistory && options.weeklyHistory.length > 0,
  )

  const weeklyByProduct = new Map<string, WeeklySalesBucketRecord[]>()
  if (options?.weeklyHistory) {
    for (const row of options.weeklyHistory) {
      const list = weeklyByProduct.get(row.productId) ?? []
      list.push(row)
      weeklyByProduct.set(row.productId, list)
    }
  }

  let oldestLoadedMs: number | null = null
  const movementsByProduct = new Map<string, InventoryMovementRecord[]>()

  for (const mv of movements) {
    const ts = Date.parse(mv.createdAt)
    if (!Number.isNaN(ts) && ts <= refMs) {
      if (oldestLoadedMs === null || ts < oldestLoadedMs) {
        oldestLoadedMs = ts
      }
    }
    const list = movementsByProduct.get(mv.productId) ?? []
    list.push(mv)
    movementsByProduct.set(mv.productId, list)
  }

  let observedWindowWeeks = 26
  let feedTruncated = false
  if (
    !hasServerWeeklyHistory &&
    movements.length >= fetchLimit &&
    oldestLoadedMs !== null
  ) {
    const spanDays = Math.max(0, (refMs - oldestLoadedMs) / 86400000)
    const coveredWeeks = Math.max(1, Math.min(26, Math.floor(spanDays / 7)))
    if (coveredWeeks < 26) {
      observedWindowWeeks = coveredWeeks
      feedTruncated = true
    }
  }

  const eligibleProducts = products.filter(
    (p) => p.isActive && p.posEligible !== false,
  )

  // Pass 1: base per-SKU signals to compute currency-invariant cross-SKU store context
  const prelim = eligibleProducts.map((product) => {
    const prodMovements = movementsByProduct.get(product.id) ?? []
    const prodWeekly = hasServerWeeklyHistory
      ? (weeklyByProduct.get(product.id) ?? [])
      : undefined
    const base = extractProductFeatures(product, prodMovements, referenceDate, {
      observedWindowWeeks,
      isHistoryTruncated: feedTruncated,
      weeklyBuckets: prodWeekly,
    })
    return { product, prodMovements, prodWeekly, base }
  })

  const positivePrices = prelim
    .map((p) => p.base.rawUnitPrice)
    .filter((v) => v > 0)
  const storeMedianPrice = positivePrices.length > 0 ? median(positivePrices) : 0
  const priceRatiosRounded = prelim.map((p) => {
    const ratio =
      storeMedianPrice > 0
        ? Math.min(50, Math.max(0, p.base.rawUnitPrice / storeMedianPrice))
        : 1
    return Math.round(ratio * 1e6) / 1e6
  })
  const pricePctRanks = computePercentileRanks(priceRatiosRounded)
  const velocityPctRanks = computePercentileRanks(
    prelim.map((p) => p.base.rollMean4w),
  )

  const storeMean4w =
    prelim.length > 0
      ? prelim.reduce((s, p) => s + p.base.rollMean4w, 0) / prelim.length
      : 0
  const storeMean8w =
    prelim.length > 0
      ? prelim.reduce((s, p) => s + p.base.rollMean8w, 0) / prelim.length
      : 0
  const storeMomentum4wVs8w = Math.max(
    -1,
    Math.min(5, (storeMean4w - storeMean8w) / (storeMean8w + 1)),
  )

  const results: ProductMlPrediction[] = []
  for (let i = 0; i < prelim.length; i += 1) {
    const { product, prodMovements, prodWeekly } = prelim[i]
    const extracted = extractProductFeatures(
      product,
      prodMovements,
      referenceDate,
      {
        observedWindowWeeks,
        isHistoryTruncated: feedTruncated,
        weeklyBuckets: prodWeekly,
        storeContext: {
          storeMedianPrice,
          pricePctRankInStore: pricePctRanks[i],
          storeMomentum4wVs8w,
          skuVelocityPctRank4w: velocityPctRanks[i],
        },
      },
    )

    const demandInterval = predictWeeklyDemandIntervalFromFeatures(
      bundle.demand_model,
      extracted.features,
    )
    const round1 = (v: number) => Math.round(v * 10) / 10
    const roundedWeekly = round1(demandInterval.point)
    const roundedLow = round1(demandInterval.low)
    const roundedHigh = round1(demandInterval.high)

    const deadStockProb = predictDeadStockProbFromFeatures(
      bundle.dead_stock_model,
      extracted.features,
    )
    const decisionThreshold = getDeadStockDecisionThreshold(
      bundle.dead_stock_model,
    )
    // Stockout guard: never classify an out-of-stock item with prior sales as dead stock
    const isPredictedDeadStock =
      !extracted.isLikelyStockout &&
      classifyDeadStockProbability(deadStockProb, decisionThreshold) === 1
    const deadStockRiskTier: DeadStockRiskTier = isPredictedDeadStock
      ? 'high'
      : !extracted.isLikelyStockout && deadStockProb >= decisionThreshold * 0.6
        ? 'medium'
        : 'low'

    const riskReasons = buildRiskReasons({
      daysSinceLastSale: extracted.daysSinceLastSale,
      txCount4w: extracted.txCount4w,
      activeRate8w: extracted.activeRate8w,
      observedNonzero8w: extracted.observedNonzero8w,
      effectiveWeeks8w: extracted.observedHistoryWeeks,
      txTrend4wVs8w: extracted.txTrend4wVs8w,
      skuVelocityPctRank4w: velocityPctRanks[i],
      isLikelyStockout: extracted.isLikelyStockout,
      isPredictedDeadStock,
    })

    const dailyDemand = demandInterval.point / 7
    const estimatedDaysOfCover =
      dailyDemand > 0.05
        ? Math.min(999, Math.round(product.currentStock / dailyDemand))
        : null

    results.push({
      product,
      predictedWeeklyDemand: roundedWeekly,
      predictedWeeklyDemandLow: roundedLow,
      predictedWeeklyDemandHigh: roundedHigh,
      predicted4WeekDemand: round1(demandInterval.point * 4),
      predicted4WeekDemandLow: round1(demandInterval.low * 4),
      predicted4WeekDemandHigh: round1(demandInterval.high * 4),
      deadStockProbability: Math.round(deadStockProb * 1000) / 1000,
      isPredictedDeadStock,
      isLikelyStockout: extracted.isLikelyStockout,
      decisionThreshold,
      deadStockRiskTier,
      riskReasons,
      estimatedDaysOfCover,
      hasVerifiedSalesHistory: extracted.hasVerifiedSalesHistory,
      observedSaleEvents: extracted.observedSaleEvents,
      observedHistoryWeeks: extracted.observedHistoryWeeks,
      isHistoryTruncated: extracted.isHistoryTruncated,
    })
  }

  return results.sort(
    (a, b) =>
      Number(b.isPredictedDeadStock) - Number(a.isPredictedDeadStock) ||
      b.deadStockProbability - a.deadStockProbability ||
      b.predictedWeeklyDemand - a.predictedWeeklyDemand ||
      a.product.productName.localeCompare(b.product.productName),
  )
}
