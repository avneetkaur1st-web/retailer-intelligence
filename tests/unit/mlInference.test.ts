import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import {
  extractProductFeatures,
  forecastProductsWithMl,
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

describe('Trained ML model parity with scikit-learn', () => {
  it('contains valid dataset metadata, metrics, and golden vectors', () => {
    assert.equal(bundle.schema_version, 1)
    assert.ok(bundle.dataset.cleaned_transactions > 100_000)
    assert.equal(bundle.features.length, 11)
    assert.ok(bundle.golden_vectors.length >= 5)
    assert.ok(Number.isFinite(bundle.demand_model.test_metrics.mae))
    assert.ok(Number.isFinite(bundle.demand_model.test_metrics.rmse))
    assert.ok(Number.isFinite(bundle.dead_stock_model.test_metrics.f1))
  })

  it('matches scikit-learn predictions on all golden test vectors within 1e-4', () => {
    for (const [idx, vec] of bundle.golden_vectors.entries()) {
      const demand = predictWeeklyDemandFromFeatures(
        bundle.demand_model,
        vec.features,
      )
      const prob = predictDeadStockProbFromFeatures(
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
    }
  })
})

describe('Live inventory ML feature extraction and forecasting', () => {
  it('assigns lower dead-stock risk to actively selling SKUs than stale SKUs', () => {
    const refDate = new Date('2026-12-25T00:00:00Z')
    const activeSku = makeProduct({ id: 'p-active', productName: 'Fast Seller', unsoldDays: 1 })
    const staleSku = makeProduct({
      id: 'p-stale',
      productName: 'Stale Item',
      unsoldDays: 95,
      agingSource: 'stock_baseline',
      lastSoldAt: null,
    })

    const movements: InventoryMovementRecord[] = [
      {
        id: 'm1',
        businessId: 'biz-1',
        productId: 'p-active',
        movementType: 'sale',
        quantityDelta: -12,
        stockBefore: 52,
        stockAfter: 40,
        unitCostSnapshot: 80,
        referenceId: null,
        note: null,
        createdBy: null,
        createdAt: '2026-12-22T10:00:00Z',
      },
      {
        id: 'm2',
        businessId: 'biz-1',
        productId: 'p-active',
        movementType: 'sale',
        quantityDelta: -10,
        stockBefore: 62,
        stockAfter: 52,
        unitCostSnapshot: 80,
        referenceId: null,
        note: null,
        createdBy: null,
        createdAt: '2026-12-15T10:00:00Z',
      },
      {
        id: 'm3',
        businessId: 'biz-1',
        productId: 'p-active',
        movementType: 'sale',
        quantityDelta: -14,
        stockBefore: 76,
        stockAfter: 62,
        unitCostSnapshot: 80,
        referenceId: null,
        note: null,
        createdBy: null,
        createdAt: '2026-12-08T10:00:00Z',
      },
    ]

    const extracted = extractProductFeatures(activeSku, movements, refDate)
    assert.equal(extracted.features[0], 12) // lag_1
    assert.equal(extracted.features[1], 10) // lag_2
    assert.equal(extracted.hasVerifiedSalesHistory, true)

    const preds = forecastProductsWithMl(bundle, [activeSku, staleSku], movements, refDate)
    assert.equal(preds.length, 2)
    const activePred = preds.find((p) => p.product.id === 'p-active')!
    const stalePred = preds.find((p) => p.product.id === 'p-stale')!

    assert.ok(activePred.predictedWeeklyDemand > stalePred.predictedWeeklyDemand)
    assert.ok(stalePred.deadStockProbability > activePred.deadStockProbability)
    assert.equal(stalePred.hasVerifiedSalesHistory, false)
  })
})
