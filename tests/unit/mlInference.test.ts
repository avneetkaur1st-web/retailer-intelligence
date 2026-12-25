import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import {
  classifyDeadStockProbability,
  extractProductFeatures,
  forecastProductsWithMl,
  getDeadStockDecisionThreshold,
  predictDeadStockClassFromFeatures,
  predictDeadStockProbFromFeatures,
  predictWeeklyDemandFromFeatures,
  predictWeeklyDemandIntervalFromFeatures,
  type TrainedModelsBundle,
  type WeeklySalesBucketRecord,
} from '../../src/ml/mlInference.ts'
import type {
  InventoryMovementRecord,
  ProductRecord,
} from '../../src/types/inventory.ts'

const bundle = JSON.parse(
  readFileSync(
    new URL('../../src/ml/models/trainedModels.json', import.meta.url),
    'utf8',
  ),
) as TrainedModelsBundle

const v4Report = JSON.parse(
  readFileSync(
    new URL('../../ml/artifacts/evaluation_report_v4.json', import.meta.url),
    'utf8',
  ),
) as {
  readonly schema_version: number
  readonly methodology: string
  readonly leakage_check: {
    readonly passed: boolean
    readonly max_abs_feature_diff: number
  }
  readonly currency_invariance_check: {
    readonly passed: boolean
    readonly max_abs_feature_diff: number
  }
  readonly parity_check: {
    readonly max_reg_abs_diff: number
    readonly max_p20_abs_diff: number
    readonly max_p80_abs_diff: number
    readonly max_cls_abs_diff: number
  }
  readonly dead_stock_classification: {
    readonly model_id: string
    readonly decision_threshold: number
    readonly official_split: {
      readonly purge_applied: boolean
      readonly train_label_end_max: string
      readonly val_range: readonly [string, string]
      readonly val_label_end_max: string
      readonly test_range: readonly [string, string]
    }
    readonly test_y2: unknown
  }
}

function makeProduct(overrides: Partial<ProductRecord> = {}): ProductRecord {
  return {
    id: 'prod-1',
    businessId: 'biz-1',
    sku: 'SKU-001',
    productName: 'Test Tea Pack',
    category: 'Beverages',
    unitLabel: 'packs',
    unitCost: 80,
    sellingPrice: 120,
    currentStock: 40,
    unsoldDays: 2,
    isActive: true,
    isSampleData: false,
    agingSource: 'verified_sale',
    lastSoldAt: '2026-12-23T10:00:00Z',
    importedUnsoldDays: null,
    importedAgingRecordedAt: null,
    baselineStockAt: '2026-01-01T00:00:00Z',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-12-23T10:00:00Z',
    posEligible: true,
    ...overrides,
  }
}

function makeSaleMovement(
  id: string,
  productId: string,
  qty: number,
  createdAt: string,
  stockAfter = 50,
): InventoryMovementRecord {
  return {
    id,
    businessId: 'biz-1',
    productId,
    movementType: 'sale',
    quantityDelta: -qty,
    stockBefore: stockAfter + qty,
    stockAfter,
    unitCostSnapshot: 80,
    referenceId: null,
    note: null,
    createdBy: null,
    createdAt,
  }
}

describe('Trained ML v4 Currency-Invariant LightGBM parity with Python', () => {
  it('contains valid 56-feature v4 metadata with zero leakage and verified currency invariance', () => {
    assert.equal(bundle.schema_version, 4)
    assert.equal(bundle.currency_invariant, true)
    assert.equal(bundle.features.length, 56)
    assert.equal(bundle.dead_stock_features?.length, 56)
    assert.equal(bundle.demand_model.type, 'lgbm_regressor')
    assert.equal(bundle.dead_stock_model.type, 'lgbm_classifier')
    assert.equal(bundle.golden_vectors.length, 12)
    assert.equal(v4Report.leakage_check.passed, true)
    assert.equal(v4Report.leakage_check.max_abs_feature_diff, 0)
    assert.equal(v4Report.currency_invariance_check.passed, true)
    assert.ok(v4Report.currency_invariance_check.max_abs_feature_diff < 1e-12)
    assert.ok(v4Report.parity_check.max_reg_abs_diff < 1e-3)
    assert.ok(v4Report.parity_check.max_cls_abs_diff < 1e-4)

    const clsSplit = v4Report.dead_stock_classification.official_split
    assert.equal(clsSplit.purge_applied, true)
    assert.ok(clsSplit.train_label_end_max < clsSplit.val_range[0])
    assert.ok(clsSplit.val_label_end_max < clsSplit.test_range[0])

    assert.equal(
      bundle.dead_stock_model.model_name,
      v4Report.dead_stock_classification.model_id,
    )
    assert.equal(
      getDeadStockDecisionThreshold(bundle.dead_stock_model),
      v4Report.dead_stock_classification.decision_threshold,
    )
    assert.deepEqual(
      bundle.dead_stock_model.test_metrics,
      v4Report.dead_stock_classification.test_y2,
    )
    assert.ok((bundle.dead_stock_model.test_metrics.roc_auc ?? 0) > 0.94)
    assert.ok((bundle.dead_stock_model.test_metrics.pr_auc ?? 0) > 0.80)
  })

  it('matches Python LightGBM point, P20/P80 intervals, probabilities, and classes on all 12 golden vectors', () => {
    const thr = getDeadStockDecisionThreshold(bundle.dead_stock_model)
    for (const [idx, vec] of bundle.golden_vectors.entries()) {
      assert.equal(vec.features.length, 56)
      const demand = predictWeeklyDemandFromFeatures(
        bundle.demand_model,
        vec.features,
      )
      const interval = predictWeeklyDemandIntervalFromFeatures(
        bundle.demand_model,
        vec.features,
      )
      const prob = predictDeadStockProbFromFeatures(
        bundle.dead_stock_model,
        vec.features,
      )
      const predClass = predictDeadStockClassFromFeatures(
        bundle.dead_stock_model,
        vec.features,
      )
      assert.ok(
        Math.abs(demand - vec.expected_weekly_demand) < 1e-3,
        `Vector ${idx} demand mismatch: got ${demand}, expected ${vec.expected_weekly_demand}`,
      )
      assert.ok(interval.low <= interval.point + 1e-9)
      assert.ok(interval.high >= interval.point - 1e-9)
      if (typeof vec.expected_weekly_demand_low === 'number') {
        assert.ok(
          Math.abs(interval.low - vec.expected_weekly_demand_low) < 1e-3,
          `Vector ${idx} P20 mismatch: got ${interval.low}, expected ${vec.expected_weekly_demand_low}`,
        )
      }
      if (typeof vec.expected_weekly_demand_high === 'number') {
        assert.ok(
          Math.abs(interval.high - vec.expected_weekly_demand_high) < 1e-3,
          `Vector ${idx} P80 mismatch: got ${interval.high}, expected ${vec.expected_weekly_demand_high}`,
        )
      }
      assert.ok(
        Math.abs(prob - vec.expected_dead_stock_prob) < 1e-4,
        `Vector ${idx} dead-stock prob mismatch: got ${prob}, expected ${vec.expected_dead_stock_prob}`,
      )
      assert.equal(
        predClass,
        vec.expected_dead_stock_pred,
        `Vector ${idx} class mismatch at threshold ${thr} (prob=${prob})`,
      )
    }
  })

  it('applies the exported decision threshold accurately at boundary values', () => {
    const thr = getDeadStockDecisionThreshold(bundle.dead_stock_model)
    assert.ok(thr > 0 && thr < 1)
    assert.equal(classifyDeadStockProbability(thr - 1e-6, thr), 0)
    assert.equal(classifyDeadStockProbability(thr, thr), 1)
    assert.equal(classifyDeadStockProbability(thr + 1e-6, thr), 1)
  })
})

describe('Live inventory v4: currency invariance, stockout guard, explainability, intervals & server 26w history', () => {
  const refDate = new Date('2026-12-25T00:00:00Z')

  it('is strictly currency-invariant: scaling all store prices 105x (GBP -> INR) produces 0.0 prediction change', () => {
    const gbpProducts = [
      makeProduct({ id: 'p1', productName: 'Staple', sellingPrice: 2.0, unitCost: 1.4, unsoldDays: 2 }),
      makeProduct({ id: 'p2', productName: 'Mid', sellingPrice: 5.5, unitCost: 3.5, unsoldDays: 12 }),
      makeProduct({ id: 'p3', productName: 'Premium', sellingPrice: 18.0, unitCost: 12.0, unsoldDays: 75 }),
    ]
    const inrProducts = gbpProducts.map((p) => ({
      ...p,
      sellingPrice: p.sellingPrice * 105,
      unitCost: p.unitCost * 105,
    }))
    const movements: InventoryMovementRecord[] = [
      makeSaleMovement('m1', 'p1', 10, '2026-12-22T10:00:00Z'),
      makeSaleMovement('m2', 'p1', 8, '2026-12-15T10:00:00Z'),
      makeSaleMovement('m3', 'p2', 3, '2026-12-13T10:00:00Z'),
    ]

    const gbpPreds = forecastProductsWithMl(bundle, gbpProducts, movements, refDate)
    const inrPreds = forecastProductsWithMl(bundle, inrProducts, movements, refDate)
    assert.equal(gbpPreds.length, inrPreds.length)
    for (let i = 0; i < gbpPreds.length; i += 1) {
      assert.equal(gbpPreds[i].product.id, inrPreds[i].product.id)
      assert.equal(gbpPreds[i].predictedWeeklyDemand, inrPreds[i].predictedWeeklyDemand)
      assert.equal(gbpPreds[i].predictedWeeklyDemandLow, inrPreds[i].predictedWeeklyDemandLow)
      assert.equal(gbpPreds[i].predictedWeeklyDemandHigh, inrPreds[i].predictedWeeklyDemandHigh)
      assert.equal(gbpPreds[i].deadStockProbability, inrPreds[i].deadStockProbability)
    }
  })

  it('assigns lower dead-stock risk, higher demand, valid intervals, and factual reasons to active vs stale SKUs', () => {
    const activeSku = makeProduct({ id: 'p-active', productName: 'Fast Seller', unsoldDays: 1 })
    const staleSku = makeProduct({
      id: 'p-stale',
      productName: 'Stale Item',
      unsoldDays: 95,
      agingSource: 'stock_baseline',
      lastSoldAt: null,
    })

    const movements: InventoryMovementRecord[] = [
      makeSaleMovement('m1', 'p-active', 12, '2026-12-22T10:00:00Z'),
      makeSaleMovement('m1b', 'p-active', 6, '2026-12-21T10:00:00Z'),
      makeSaleMovement('m2', 'p-active', 10, '2026-12-15T10:00:00Z'),
      makeSaleMovement('m3', 'p-active', 14, '2026-12-08T10:00:00Z'),
    ]

    const extracted = extractProductFeatures(activeSku, movements, refDate)
    assert.equal(extracted.features.length, 56)
    assert.equal(extracted.features[0], 18) // lag_1
    assert.equal(extracted.features[1], 10) // lag_2
    assert.equal(extracted.features[27], 2) // tx_count_1w
    assert.equal(extracted.hasVerifiedSalesHistory, true)

    const preds = forecastProductsWithMl(bundle, [activeSku, staleSku], movements, refDate)
    const activePred = preds.find((p) => p.product.id === 'p-active')!
    const stalePred = preds.find((p) => p.product.id === 'p-stale')!

    assert.ok(activePred.predictedWeeklyDemand > stalePred.predictedWeeklyDemand)
    assert.ok(activePred.predictedWeeklyDemandLow <= activePred.predictedWeeklyDemand)
    assert.ok(activePred.predictedWeeklyDemandHigh >= activePred.predictedWeeklyDemand)
    assert.ok(stalePred.deadStockProbability > activePred.deadStockProbability)
    assert.ok(stalePred.riskReasons.length > 0)
    assert.ok(activePred.riskReasons.length > 0)
    assert.equal(stalePred.isLikelyStockout, false)
  })

  it('disambiguates stockout from dead stock when an item with sales history hits 0 stock', () => {
    const soldOutSku = makeProduct({
      id: 'p-stockout',
      productName: 'Popular Oil 1L',
      currentStock: 0,
      unsoldDays: 25,
      agingSource: 'verified_sale',
    })
    const movements = [
      makeSaleMovement('so-1', 'p-stockout', 5, '2026-12-05T10:00:00Z', 0),
    ]

    const preds = forecastProductsWithMl(bundle, [soldOutSku], movements, refDate)
    assert.equal(preds.length, 1)
    assert.equal(preds[0].isLikelyStockout, true)
    assert.equal(preds[0].isPredictedDeadStock, false)
    assert.equal(preds[0].deadStockRiskTier, 'low')
    assert.match(preds[0].riskReasons[0] ?? '', /out of stock/i)
  })

  it('uses server-aggregated 26-week history cleanly without 200-movement truncation', () => {
    const sku = makeProduct({ id: 'p-rpc', productName: 'Rice 5kg', unsoldDays: 2 })
    const weeklyHistory: WeeklySalesBucketRecord[] = Array.from({ length: 12 }, (_, w) => ({
      productId: 'p-rpc',
      weekOffset: w,
      qtySold: 20,
      txCount: 4,
      hadStockout: false,
      lastSaleAt: w === 0 ? '2026-12-23T10:00:00Z' : null,
    }))

    const preds = forecastProductsWithMl(bundle, [sku], [], refDate, { weeklyHistory })
    assert.equal(preds.length, 1)
    assert.equal(preds[0].isHistoryTruncated, false)
    assert.equal(preds[0].hasVerifiedSalesHistory, true)
    assert.equal(preds[0].observedSaleEvents, 48)
    assert.ok(preds[0].predictedWeeklyDemand > 5)
    assert.equal(preds[0].isPredictedDeadStock, false)
  })

  it('handles empty movements, missing prices, new SKUs, and 200-movement truncation safely', () => {
    const zeroPriceSku = makeProduct({
      id: 'p-zero',
      unitCost: 0,
      sellingPrice: 0,
      unsoldDays: 10,
      agingSource: 'stock_baseline',
      lastSoldAt: null,
    })
    const extracted = extractProductFeatures(zeroPriceSku, [], refDate)
    assert.equal(extracted.features.every((v) => Number.isFinite(v)), true)

    const highVolSku = makeProduct({ id: 'p-highvol', unsoldDays: 1 })
    const movements: InventoryMovementRecord[] = [
      makeSaleMovement('hv-w1', 'p-highvol', 8, '2026-12-23T10:00:00Z'),
      makeSaleMovement('hv-w2', 'p-highvol', 8, '2026-12-16T10:00:00Z'),
    ]
    for (let i = 0; i < 198; i += 1) {
      const dayOffset = (i / 197) * 14.5
      const ts = new Date(refDate.getTime() - (dayOffset + 0.25) * 86400000).toISOString()
      movements.push(makeSaleMovement(`other-${i}`, 'p-other', 1, ts))
    }
    const preds = forecastProductsWithMl(bundle, [highVolSku], movements, refDate, {
      movementFetchLimit: 200,
    })
    assert.equal(preds[0].isHistoryTruncated, true)
    assert.equal(preds[0].observedHistoryWeeks, 2)
  })
})
