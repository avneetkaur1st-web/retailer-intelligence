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
  type TrainedModelsBundle,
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

const v2Report = JSON.parse(
  readFileSync(
    new URL('../../ml/artifacts/experiment_deadstock_v2_report.json', import.meta.url),
    'utf8',
  ),
) as {
  readonly leakage_check: {
    readonly passed: boolean
    readonly max_abs_feature_diff: number
  }
  readonly official_split: {
    readonly purge_applied: boolean
    readonly train_label_end_max: string
    readonly val_range: readonly [string, string]
    readonly val_label_end_max: string
    readonly test_range: readonly [string, string]
  }
  readonly selected_v2_candidate: {
    readonly id: string
    readonly selected_threshold_3fold_median: number
    readonly test_at_median_threshold: unknown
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
): InventoryMovementRecord {
  return {
    id,
    businessId: 'biz-1',
    productId,
    movementType: 'sale',
    quantityDelta: -qty,
    stockBefore: 100,
    stockAfter: 100 - qty,
    unitCostSnapshot: 80,
    referenceId: null,
    note: null,
    createdBy: null,
    createdAt,
  }
}

describe('Trained ML v2 model parity with scikit-learn', () => {
  it('contains valid 11-feature demand & 19-feature v2 dead-stock metadata matching the v2 report', () => {
    assert.equal(bundle.schema_version, 2)
    assert.equal(bundle.split_methodology, 'purged_chronological_4w_horizon_v2_19f')
    assert.equal(bundle.features.length, 11)
    assert.equal(bundle.dead_stock_features?.length, 19)
    assert.equal(bundle.dead_stock_model.features?.length, 19)
    assert.equal(bundle.golden_vectors.length, 10)
    assert.equal(v2Report.leakage_check.passed, true)
    assert.equal(v2Report.leakage_check.max_abs_feature_diff, 0)

    const clsSplit = v2Report.official_split
    assert.equal(clsSplit.purge_applied, true)
    assert.ok(clsSplit.train_label_end_max < clsSplit.val_range[0])
    assert.ok(clsSplit.val_label_end_max < clsSplit.test_range[0])

    assert.equal(
      bundle.dead_stock_model.model_name,
      v2Report.selected_v2_candidate.id,
    )
    assert.equal(
      getDeadStockDecisionThreshold(bundle.dead_stock_model),
      0.33,
    )
    assert.equal(
      getDeadStockDecisionThreshold(bundle.dead_stock_model),
      v2Report.selected_v2_candidate.selected_threshold_3fold_median,
    )
    assert.deepEqual(
      bundle.dead_stock_model.test_metrics,
      v2Report.selected_v2_candidate.test_at_median_threshold,
    )
  })

  it('matches scikit-learn probabilities within 1e-4 and exact 0.33 classes on all 10 golden vectors', () => {
    for (const [idx, vec] of bundle.golden_vectors.entries()) {
      assert.equal(vec.features.length, 19)
      const demand = predictWeeklyDemandFromFeatures(
        bundle.demand_model,
        vec.features.slice(0, 11),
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
      assert.ok(
        Math.abs(prob - vec.expected_dead_stock_prob) < 1e-4,
        `Vector ${idx} dead-stock prob mismatch: got ${prob}, expected ${vec.expected_dead_stock_prob}`,
      )
      assert.equal(
        predClass,
        vec.expected_dead_stock_pred,
        `Vector ${idx} class mismatch at threshold 0.33 (prob=${prob})`,
      )
    }
  })

  it('applies the exported 0.33 decision threshold accurately at boundary values', () => {
    const thr = getDeadStockDecisionThreshold(bundle.dead_stock_model)
    assert.equal(thr, 0.33)
    assert.equal(classifyDeadStockProbability(thr - 1e-6, thr), 0)
    assert.equal(classifyDeadStockProbability(thr, thr), 1)
    assert.equal(classifyDeadStockProbability(thr + 1e-6, thr), 1)
  })
})

describe('Live inventory 19-feature extraction, fallbacks, and 200-movement truncation safety', () => {
  const refDate = new Date('2026-12-25T00:00:00Z')

  it('assigns lower dead-stock risk to actively selling SKUs than stale SKUs', () => {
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
      makeSaleMovement('m2', 'p-active', 10, '2026-12-15T10:00:00Z'),
      makeSaleMovement('m3', 'p-active', 14, '2026-12-08T10:00:00Z'),
    ]

    const extracted = extractProductFeatures(activeSku, movements, refDate)
    assert.equal(extracted.features.length, 19)
    assert.equal(extracted.demandFeatures.length, 11)
    assert.equal(extracted.features[0], 12) // lag_1
    assert.equal(extracted.features[1], 10) // lag_2
    assert.equal(extracted.features[18], 0) // price_change_4w fallback = 0
    assert.equal(extracted.hasVerifiedSalesHistory, true)

    const preds = forecastProductsWithMl(bundle, [activeSku, staleSku], movements, refDate)
    assert.equal(preds.length, 2)
    const activePred = preds.find((p) => p.product.id === 'p-active')!
    const stalePred = preds.find((p) => p.product.id === 'p-stale')!

    assert.ok(activePred.predictedWeeklyDemand > stalePred.predictedWeeklyDemand)
    assert.ok(stalePred.deadStockProbability > activePred.deadStockProbability)
    assert.equal(stalePred.hasVerifiedSalesHistory, false)
    assert.equal(activePred.isHistoryTruncated, false)
  })

  it('handles empty movements and missing prices safely without NaN or invented prices', () => {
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
    assert.equal(extracted.features[8], 0) // unit_price
    assert.equal(extracted.features[17], 0) // log_unit_price
    assert.equal(extracted.features[18], 0) // price_change_4w = 0
    assert.equal(extracted.hasVerifiedSalesHistory, false)

    const preds = forecastProductsWithMl(bundle, [zeroPriceSku], [], refDate)
    assert.equal(preds.length, 1)
    assert.ok(Number.isFinite(preds[0].predictedWeeklyDemand))
    assert.ok(preds[0].deadStockProbability >= 0 && preds[0].deadStockProbability <= 1)
    assert.equal(preds[0].isHistoryTruncated, false)
  })

  it('uses min_periods=1 semantics for newly added SKUs with < 8 weeks of history', () => {
    // SKU created 2 weeks ago (14 days), sold 10 units in each of those 2 weeks
    const newSku = makeProduct({
      id: 'p-new',
      createdAt: '2026-12-11T00:00:00Z',
      baselineStockAt: '2026-12-11T00:00:00Z',
      unsoldDays: 1,
    })
    const moves = [
      makeSaleMovement('n1', 'p-new', 10, '2026-12-23T10:00:00Z'),
      makeSaleMovement('n2', 'p-new', 10, '2026-12-16T10:00:00Z'),
    ]

    const extracted = extractProductFeatures(newSku, moves, refDate)
    assert.equal(extracted.observedHistoryWeeks, 2)
    assert.equal(extracted.features[11], 10) // roll_mean_8w = (10+10)/2 = 10, NOT 20/8 = 2.5
    assert.equal(extracted.features[16], 1) // active_rate_8w = 2/2 = 1.0, NOT 2/8 = 0.25
  })

  it('does NOT interpret unloaded weeks beyond the 200-movement cap as zero sales', () => {
    // High-volume store: 200 movements covering only the last 14 days (2 full weeks).
    // Product sold 8 units in week 1 and 8 units in week 2; weeks 3..8 are UNLOADED.
    const highVolSku = makeProduct({
      id: 'p-highvol',
      createdAt: '2026-01-01T00:00:00Z',
      baselineStockAt: '2026-01-01T00:00:00Z',
      unsoldDays: 1,
    })

    const movements: InventoryMovementRecord[] = [
      makeSaleMovement('hv-w1', 'p-highvol', 8, '2026-12-23T10:00:00Z'),
      makeSaleMovement('hv-w2', 'p-highvol', 8, '2026-12-16T10:00:00Z'),
    ]
    // Fill remaining 198 movements with other products spanning 14.5 days (2 complete 7-day weeks)
    for (let i = 0; i < 198; i += 1) {
      const dayOffset = (i / 197) * 14.5
      const ts = new Date(refDate.getTime() - (dayOffset + 0.25) * 86400000).toISOString()
      movements.push(makeSaleMovement(`other-${i}`, 'p-other', 1, ts))
    }
    assert.equal(movements.length, 200)

    const preds = forecastProductsWithMl(bundle, [highVolSku], movements, refDate, {
      movementFetchLimit: 200,
    })
    assert.equal(preds.length, 1)
    assert.equal(preds[0].isHistoryTruncated, true)
    assert.equal(preds[0].observedHistoryWeeks, 2)

    // Verify directly that truncated extraction averages over the 2 observed weeks (mean=8, active_rate=1.0)
    const extracted = extractProductFeatures(
      highVolSku,
      movements.filter((m) => m.productId === 'p-highvol'),
      refDate,
      { observedWindowWeeks: 2, isHistoryTruncated: true },
    )
    assert.equal(extracted.features[11], 8) // roll_mean_8w = 8, NOT 16/8 = 2
    assert.equal(extracted.features[16], 1) // active_rate_8w = 1.0, NOT 2/8 = 0.25
    assert.equal(extracted.features[13], 8) // nonzero_weeks_8w scaled from 2/2 observed weeks -> 8
  })
})
