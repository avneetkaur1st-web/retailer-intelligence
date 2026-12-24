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
      readonly learning_rate: number
      readonly init_logit: number
      readonly trees: readonly ExportedDecisionTree[]
      readonly test_metrics: ClassificationMetrics
      readonly validation_metrics: ClassificationMetrics
    }
  | {
      readonly type: 'random_forest_classifier'
      readonly model_name: string
      readonly trees: readonly ExportedDecisionTree[]
      readonly test_metrics: ClassificationMetrics
      readonly validation_metrics: ClassificationMetrics
    }
  | {
      readonly type: 'logistic_classifier'
      readonly model_name: string
      readonly mean: readonly number[]
      readonly scale: readonly number[]
      readonly coef: readonly number[]
      readonly intercept: number
      readonly test_metrics: ClassificationMetrics
      readonly validation_metrics: ClassificationMetrics
    }

export interface GoldenTestVector {
  readonly features: readonly number[]
  readonly expected_weekly_demand: number
  readonly expected_dead_stock_prob: number
}

export interface TrainedModelsBundle {
  readonly schema_version: number
  readonly generated_at_utc: string
  readonly dataset: {
    readonly name: string
    readonly source_url: string
    readonly cleaned_transactions: number
    readonly eligible_skus: number
    readonly date_range: readonly [string, string]
  }
  readonly features: readonly string[]
  readonly demand_model: ExportedDemandModel
  readonly dead_stock_model: ExportedDeadStockModel
  readonly golden_vectors: readonly GoldenTestVector[]
}

export type DeadStockRiskTier = 'high' | 'medium' | 'low'

export interface ProductMlPrediction {
  readonly product: ProductRecord
  readonly predictedWeeklyDemand: number
  readonly predicted4WeekDemand: number
  readonly deadStockProbability: number
  readonly deadStockRiskTier: DeadStockRiskTier
  readonly estimatedDaysOfCover: number | null
  readonly hasVerifiedSalesHistory: boolean
  readonly observedSaleEvents: number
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
 * Extracts the 11 features expected by the trained UCI Online Retail models
 * from a live store ProductRecord and its audited 'sale' inventory movements.
 */
export function extractProductFeatures(
  product: ProductRecord,
  productSaleMovements: readonly InventoryMovementRecord[],
  referenceDate: Date = new Date(),
): {
  readonly features: readonly number[]
  readonly hasVerifiedSalesHistory: boolean
  readonly observedSaleEvents: number
} {
  const refMs = referenceDate.getTime()
  const weekBuckets = [0, 0, 0, 0] // index 0 = lag_1 (last 7d), ..., index 3 = lag_4 (22-28d ago)
  let mostRecentSaleDays: number | null = null

  for (const mv of productSaleMovements) {
    if (mv.movementType !== 'sale') continue
    const soldQty = Math.abs(mv.quantityDelta)
    if (!(soldQty > 0)) continue

    const ts = Date.parse(mv.createdAt)
    if (Number.isNaN(ts) || ts > refMs) continue

    const ageDays = (refMs - ts) / 86400000
    if (mostRecentSaleDays === null || ageDays < mostRecentSaleDays) {
      mostRecentSaleDays = ageDays
    }

    const weekIdx = Math.floor(ageDays / 7)
    if (weekIdx >= 0 && weekIdx < 4) {
      weekBuckets[weekIdx] += soldQty
    }
  }

  const lag1 = weekBuckets[0]
  const lag2 = weekBuckets[1]
  const lag4 = weekBuckets[3]
  const rollMean4w =
    (weekBuckets[0] + weekBuckets[1] + weekBuckets[2] + weekBuckets[3]) / 4
  const variance =
    weekBuckets.reduce((acc, v) => acc + (v - rollMean4w) ** 2, 0) / 4
  const rollStd4w = Math.sqrt(variance)
  const rollMax4w = Math.max(...weekBuckets)
  const nonzeroWeeks4w = weekBuckets.filter((v) => v > 0).length

  const rawDaysSinceSale =
    mostRecentSaleDays !== null
      ? mostRecentSaleDays
      : Math.max(0, product.unsoldDays)
  const daysSinceLastSale = Math.min(365, Math.max(0, rawDaysSinceSale))

  const unitPrice = Math.max(
    0,
    product.sellingPrice > 0 ? product.sellingPrice : product.unitCost,
  )

  const isoWeek = getIsoWeekOfYear(referenceDate)
  const angle = (2 * Math.PI * isoWeek) / 52
  const weekSin = Math.sin(angle)
  const weekCos = Math.cos(angle)

  const features = [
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

  const observedSaleEvents = productSaleMovements.filter(
    (m) => m.movementType === 'sale' && Math.abs(m.quantityDelta) > 0,
  ).length

  return {
    features,
    hasVerifiedSalesHistory:
      observedSaleEvents > 0 || product.agingSource === 'verified_sale',
    observedSaleEvents,
  }
}

export function forecastProductsWithMl(
  bundle: TrainedModelsBundle,
  products: readonly ProductRecord[],
  movements: readonly InventoryMovementRecord[],
  referenceDate: Date = new Date(),
): readonly ProductMlPrediction[] {
  const salesByProduct = new Map<string, InventoryMovementRecord[]>()
  for (const mv of movements) {
    if (mv.movementType !== 'sale') continue
    const list = salesByProduct.get(mv.productId) ?? []
    list.push(mv)
    salesByProduct.set(mv.productId, list)
  }

  const results: ProductMlPrediction[] = []
  for (const product of products) {
    if (!product.isActive || product.posEligible === false) continue

    const productSales = salesByProduct.get(product.id) ?? []
    const { features, hasVerifiedSalesHistory, observedSaleEvents } =
      extractProductFeatures(product, productSales, referenceDate)

    const weeklyDemand = predictWeeklyDemandFromFeatures(
      bundle.demand_model,
      features,
    )
    const roundedWeekly = Math.round(weeklyDemand * 10) / 10
    const rounded4Week = Math.round(weeklyDemand * 4 * 10) / 10
    const deadStockProb = predictDeadStockProbFromFeatures(
      bundle.dead_stock_model,
      features,
    )
    const deadStockRiskTier: DeadStockRiskTier =
      deadStockProb >= 0.65 ? 'high' : deadStockProb >= 0.35 ? 'medium' : 'low'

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
      deadStockRiskTier,
      estimatedDaysOfCover,
      hasVerifiedSalesHistory,
      observedSaleEvents,
    })
  }

  return results.sort(
    (a, b) =>
      b.deadStockProbability - a.deadStockProbability ||
      b.predictedWeeklyDemand - a.predictedWeeklyDemand ||
      a.product.productName.localeCompare(b.product.productName),
  )
}
