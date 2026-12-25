import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { ProductMlPrediction } from '../../src/ml/mlInference.ts'
import {
  buildPurchaseDecisionGuidance,
  buildSmartClearanceRecommendations,
  computeInventoryRiskSummary,
} from '../../src/ml/mlInventoryIntelligence.ts'
import type { ProductRecord } from '../../src/types/inventory.ts'

function makeProduct(overrides: Partial<ProductRecord> = {}): ProductRecord {
  return {
    id: 'p-1',
    businessId: 'b-1',
    sku: 'SKU-1',
    productName: 'Sample Item',
    category: 'Grocery',
    unitLabel: 'units',
    unitCost: 100,
    sellingPrice: 150,
    currentStock: 10,
    unsoldDays: 45,
    isActive: true,
    isSampleData: false,
    agingSource: 'verified_sale',
    lastSoldAt: '2026-11-10T00:00:00Z',
    importedUnsoldDays: null,
    importedAgingRecordedAt: null,
    baselineStockAt: '2026-01-01T00:00:00Z',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-12-20T00:00:00Z',
    posEligible: true,
    ...overrides,
  }
}

function makePred(
  product: ProductRecord,
  overrides: Partial<ProductMlPrediction> = {},
): ProductMlPrediction {
  const prob = overrides.deadStockProbability ?? 0.5
  const thr = overrides.decisionThreshold ?? 0.33
  const isPredictedDeadStock = overrides.isPredictedDeadStock ?? prob >= thr
  const deadStockRiskTier =
    overrides.deadStockRiskTier ??
    (isPredictedDeadStock ? 'high' : prob >= thr * 0.6 ? 'medium' : 'low')
  return {
    product,
    predictedWeeklyDemand: 2.5,
    predictedWeeklyDemandLow: 1.5,
    predictedWeeklyDemandHigh: 4.0,
    predicted4WeekDemand: 10,
    predicted4WeekDemandLow: 6,
    predicted4WeekDemandHigh: 16,
    deadStockProbability: prob,
    isPredictedDeadStock,
    isLikelyStockout: false,
    decisionThreshold: thr,
    deadStockRiskTier,
    riskReasons: [],
    estimatedDaysOfCover: 28,
    hasVerifiedSalesHistory: true,
    observedSaleEvents: 4,
    observedHistoryWeeks: 8,
    isHistoryTruncated: false,
    ...overrides,
  }
}

describe('Feature 1: Smart Clearance Recommendations', () => {
  it('selects only high-risk (>=0.33) in-stock items, deduplicates, uses actual cost, and never invents discounts', () => {
    const pHighA = makeProduct({ id: 'a', productName: 'High A', currentStock: 20, unitCost: 50 }) // cost 1000
    const pHighB = makeProduct({ id: 'b', productName: 'High B', currentStock: 5, unitCost: 500 }) // cost 2500
    const pZeroStock = makeProduct({ id: 'z', productName: 'Zero Stock', currentStock: 0, unitCost: 100 })
    const pLowRisk = makeProduct({ id: 'l', productName: 'Active Item', currentStock: 30, unitCost: 200 })

    const preds = [
      makePred(pHighA, { deadStockProbability: 0.45 }),
      makePred(pHighA, { deadStockProbability: 0.45 }), // duplicate
      makePred(pHighB, { deadStockProbability: 0.62, isHistoryTruncated: true, observedHistoryWeeks: 3 }),
      makePred(pZeroStock, { deadStockProbability: 0.8 }),
      makePred(pLowRisk, { deadStockProbability: 0.12 }),
    ]

    const recs = buildSmartClearanceRecommendations(preds)
    assert.equal(recs.length, 2)
    assert.equal(recs[0].product.id, 'b') // sorted by actual cost value desc (2500 > 1000)
    assert.equal(recs[0].inventoryCostValue, 2500)
    assert.match(recs[0].historyCaveat ?? '', /3w loaded movement window/i)
    assert.equal(recs[1].product.id, 'a')
    assert.equal(recs[1].inventoryCostValue, 1000)
    // Must not fabricate discount percentages
    for (const r of recs) {
      assert.doesNotMatch(r.recommendationText, /\d+%/)
    }
  })

  it('handles missing unitCost transparently as null valuation', () => {
    const pNoCost = makeProduct({ id: 'nc', currentStock: 10, unitCost: 0 })
    const recs = buildSmartClearanceRecommendations([
      makePred(pNoCost, { deadStockProbability: 0.55, hasVerifiedSalesHistory: false }),
    ])
    assert.equal(recs.length, 1)
    assert.equal(recs[0].inventoryCostValue, null)
    assert.equal(recs[0].hasMissingValuation, true)
    assert.match(recs[0].historyCaveat ?? '', /Limited POS sales history/i)
  })
})

describe('Feature 2: Purchase Decision Support', () => {
  it('returns clear non-blocking guidance for high, medium, low, and unavailable predictions', () => {
    const p = makeProduct()
    const high = buildPurchaseDecisionGuidance(makePred(p, { deadStockProbability: 0.41 }))
    assert.equal(high.available, true)
    assert.equal(high.cautionLevel, 'high')
    assert.equal(high.probabilityPercent, 41)
    assert.match(high.detail, /increase slow-moving inventory risk/i)

    const med = buildPurchaseDecisionGuidance(makePred(p, { deadStockProbability: 0.25 }))
    assert.equal(med.cautionLevel, 'medium')

    const low = buildPurchaseDecisionGuidance(makePred(p, { deadStockProbability: 0.08 }))
    assert.equal(low.cautionLevel, 'low')

    const unavail = buildPurchaseDecisionGuidance(undefined)
    assert.equal(unavail.available, false)
    assert.equal(unavail.cautionLevel, 'unavailable')

    const stockout = buildPurchaseDecisionGuidance(
      makePred(makeProduct({ currentStock: 0 }), {
        isLikelyStockout: true,
        isPredictedDeadStock: false,
        deadStockProbability: 0.72,
      }),
    )
    assert.equal(stockout.cautionLevel, 'low')
    assert.match(stockout.headline, /out of stock/i)
  })
})

describe('Feature 3: Inventory Risk Summary and Distribution', () => {
  it('computes risk distribution and actual on-hand cost value (never predicted sales)', () => {
    const pHigh = makeProduct({ id: '1', currentStock: 10, unitCost: 100, sellingPrice: 250 }) // cost = 1000
    const pHighNoCost = makeProduct({ id: '2', currentStock: 5, unitCost: 0 })
    const pMed = makeProduct({ id: '3', currentStock: 20, unitCost: 50 }) // cost = 1000
    const pLow = makeProduct({ id: '4', currentStock: 40, unitCost: 50 }) // cost = 2000
    const pRawMat = makeProduct({ id: '5', posEligible: false, currentStock: 50, unitCost: 20 })

    const activeProducts = [pHigh, pHighNoCost, pMed, pLow, pRawMat]
    const preds = [
      makePred(pHigh, { deadStockProbability: 0.55, predictedWeeklyDemand: 999 }), // predicted sales must NOT affect valuation
      makePred(pHighNoCost, { deadStockProbability: 0.4, hasVerifiedSalesHistory: false }),
      makePred(pMed, { deadStockProbability: 0.25, isHistoryTruncated: true, observedHistoryWeeks: 2 }),
      makePred(pLow, { deadStockProbability: 0.1 }),
    ]

    const summary = computeInventoryRiskSummary(activeProducts, preds)
    assert.equal(summary.totalActiveProducts, 5)
    assert.equal(summary.evaluatedCount, 4)
    assert.equal(summary.unavailableCount, 1)
    assert.equal(summary.highRiskCount, 2)
    assert.equal(summary.mediumRiskCount, 1)
    assert.equal(summary.lowRiskCount, 1)
    assert.equal(summary.highRiskPct + summary.mediumRiskPct + summary.lowRiskPct, 100)
    // Strictly 10 * 100 = 1000 (ignores pHighNoCost and ignores predictedWeeklyDemand=999)
    assert.equal(summary.highRiskInventoryCostValue, 1000)
    assert.equal(summary.totalEvaluatedInventoryCostValue, 4000)
    assert.equal(summary.highRiskValueSharePct, 25)
    assert.equal(summary.highRiskMissingValuationCount, 1)
    assert.equal(summary.limitedHistoryCount, 1)
    assert.equal(summary.truncatedHistoryCount, 1)
  })

  it('reconciles percentages strictly to 100% even when rounding ties occur with zero low-risk SKUs, and prevents duplicate counting', () => {
    const products: ProductRecord[] = []
    const preds: ProductMlPrediction[] = []
    // 101 high + 99 medium + 0 low = 200 evaluated (50.5% and 49.5% would round to 51% + 50% = 101% naively)
    for (let i = 0; i < 101; i += 1) {
      const p = makeProduct({ id: `h-${i}`, currentStock: 2, unitCost: 10 })
      products.push(p)
      preds.push(makePred(p, { deadStockProbability: 0.45 }))
    }
    for (let i = 0; i < 99; i += 1) {
      const p = makeProduct({ id: `m-${i}`, currentStock: 2, unitCost: 10 })
      products.push(p)
      preds.push(makePred(p, { deadStockProbability: 0.25 }))
    }
    // Inject duplicate active product and duplicate high-risk prediction + negative cost product
    products.push(products[0])
    preds.push(preds[0])
    const negCost = makeProduct({ id: 'neg', currentStock: 5, unitCost: -25 })
    products.push(negCost)
    preds.push(makePred(negCost, { deadStockProbability: 0.6 }))

    const summary = computeInventoryRiskSummary(products, preds)
    assert.equal(summary.totalActiveProducts, 201)
    assert.equal(summary.evaluatedCount, 201)
    assert.equal(summary.highRiskCount + summary.mediumRiskCount + summary.lowRiskCount, 201)
    assert.equal(summary.lowRiskCount, 0)
    assert.equal(summary.lowRiskPct, 0)
    assert.equal(summary.highRiskPct + summary.mediumRiskPct + summary.lowRiskPct, 100)
    // Negative cost must not reduce or distort valuation (101 * 2 * 10 = 2020)
    assert.equal(summary.highRiskInventoryCostValue, 2020)
    assert.equal(summary.highRiskMissingValuationCount, 1)
  })
})
