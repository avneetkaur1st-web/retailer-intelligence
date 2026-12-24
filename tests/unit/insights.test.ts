// AI Market Insights (MI-4): verified-data rules, period comparisons,
// fact/suggestion separation, privacy, and responsive layout. Made-up data only.

import '../fixtures/tsxLoader.ts'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { createPartitionedProvider } from '../../src/marketIntelligence/provider.ts'
import { summarizeSales } from '../../src/services/salesAnalyticsService.ts'
import type { InventoryMovementRecord, InventoryThresholds, ProductRecord } from '../../src/types/inventory.ts'
import type { SaleRecord } from '../../src/types/sales.ts'
import { isPathAllowedForRole, resolveSafePostLoginPath } from '../../src/utils/authValidation.ts'
import {
  buildInsightsPeriodWindow,
  buildMarketInsightsReport,
  type InsightsPeriodWindow,
} from '../../src/utils/marketInsights.ts'
import {
  buildRelease, memorySource, TEST_CENTER, TEST_RELEASE, testRow,
} from '../fixtures/marketRelease.ts'

const { InsightsView } = await import('../../src/components/market/InsightsView.tsx')
const { MarketIntelligenceTabs } = await import('../../src/components/market/MarketIntelligenceTabs.tsx')

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')
const THRESHOLDS: InventoryThresholds = {
  defaultReorderThreshold: 10,
  deadStockMinDaysUnsold: 60,
  healthyBarMaxMultiplier: 4,
}
const NOW_MS = Date.parse('2026-12-23T12:00:00+05:30')

function makeProduct(overrides: Partial<ProductRecord> & { id: string; productName: string }): ProductRecord {
  return {
    businessId: '11111111-1111-4111-8111-111111111111',
    sku: `SKU-${overrides.id}`,
    category: 'Groceries',
    currentStock: 25,
    unitLabel: 'units',
    unitCost: 80,
    sellingPrice: 100,
    reorderThreshold: 10,
    unsoldDays: 2,
    isActive: true,
    isSampleData: false,
    agingSource: 'verified_sale',
    lastSoldAt: '2026-12-22T10:00:00+05:30',
    importedUnsoldDays: null,
    importedAgingRecordedAt: null,
    baselineStockAt: '2026-11-01T00:00:00+05:30',
    createdAt: '2026-11-01T00:00:00+05:30',
    updatedAt: '2026-12-22T10:00:00+05:30',
    ...overrides,
  }
}

function makeSale(overrides: Partial<SaleRecord> & { id: string }): SaleRecord {
  return {
    businessId: '11111111-1111-4111-8111-111111111111',
    invoiceSeq: 1,
    invoiceNumber: 'INV-000001',
    idempotencyKey: `key-${overrides.id}`,
    paymentMethod: 'cash',
    paymentStatus: 'paid',
    totalPaise: 100_00n,
    amountPaidPaise: 100_00n,
    totalCostPaise: 80_00n,
    lineCount: 1,
    customerName: null,
    customerPhone: null,
    note: null,
    createdBy: null,
    createdAt: '2026-12-22T11:00:00+05:30',
    ...overrides,
  }
}

function makeSaleMovement(productId: string, units: number): InventoryMovementRecord {
  return {
    id: `mv-${productId}-${units}`,
    businessId: '11111111-1111-4111-8111-111111111111',
    productId,
    movementType: 'sale',
    quantityDelta: -units,
    stockBefore: 30,
    stockAfter: 30 - units,
    unitCostSnapshot: 80,
    referenceId: null,
    note: null,
    createdBy: null,
    createdAt: '2026-12-22T11:00:00+05:30',
  }
}

const PERIOD_30 = buildInsightsPeriodWindow('30d', NOW_MS) as InsightsPeriodWindow

describe('reporting periods and equivalent comparisons', () => {
  it('builds IST 7d, 30d, 90d, and custom windows with equivalent previous periods', () => {
    const p7 = buildInsightsPeriodWindow('7d', NOW_MS) as InsightsPeriodWindow
    assert.equal(p7.days, 7)
    assert.equal(p7.fromDate, '2026-12-17')
    assert.equal(p7.toDate, '2026-12-23')
    assert.equal(p7.previousFromDate, '2026-12-10')
    assert.equal(p7.previousToDate, '2026-12-16')

    const p90 = buildInsightsPeriodWindow('90d', NOW_MS) as InsightsPeriodWindow
    assert.equal(p90.days, 90)

    const custom = buildInsightsPeriodWindow('custom', NOW_MS, {
      fromDate: '2026-12-01',
      toDate: '2026-12-10',
    }) as InsightsPeriodWindow
    assert.equal(custom.days, 10)
    assert.equal(custom.previousFromDate, '2026-11-21')
    assert.equal(custom.previousToDate, '2026-11-30')

    assert.ok('error' in buildInsightsPeriodWindow('custom', NOW_MS, { fromDate: '2026-12-10', toDate: '2026-12-01' }))
  })
})

describe('verified data, calculations, and demo exclusion', () => {
  it('excludes demo/sample products and calculates sales, profit, movement, and categories', () => {
    const rice = makeProduct({ id: 'p1', productName: 'Basmati Rice', category: 'Staples', currentStock: 8, reorderThreshold: 10 })
    const oil = makeProduct({ id: 'p2', productName: 'Mustard Oil', category: 'Staples', currentStock: 40, unsoldDays: 75 })
    const demo = makeProduct({ id: 'p3', productName: 'DEMO Sample Item', isSampleData: true, currentStock: 5, reorderThreshold: 10 })

    const currentRows = [
      makeSale({ id: 's1', totalPaise: 500_00n, amountPaidPaise: 500_00n, totalCostPaise: 380_00n }),
      makeSale({ id: 's2', paymentMethod: 'credit', paymentStatus: 'unpaid', totalPaise: 300_00n, amountPaidPaise: 0n, totalCostPaise: 220_00n }),
    ]
    const prevRows = [
      makeSale({ id: 's0', totalPaise: 1000_00n, amountPaidPaise: 1000_00n, totalCostPaise: 750_00n, createdAt: '2026-11-10T10:00:00+05:30' }),
    ]

    const report = buildMarketInsightsReport({
      period: PERIOD_30,
      currentSales: summarizeSales(currentRows),
      currentSalesRows: currentRows,
      currentSalesComplete: true,
      previousSales: summarizeSales(prevRows),
      previousSalesComplete: true,
      products: [rice, oil, demo],
      thresholds: THRESHOLDS,
      saleMovements: [makeSaleMovement('p1', 12)],
      ownKind: 'fmcg_kirana',
      marketResult: null,
      hasLocation: false,
    })

    assert.equal(report.excludedSampleCount, 1)
    assert.equal(report.verifiedProductCount, 2)
    assert.equal(report.grossSalesPaise, 800_00n)
    assert.equal(report.collectedSalesPaise, 500_00n)
    assert.equal(report.unpaidKhataPaise, 300_00n)
    assert.equal(report.grossProfitPaise, 200_00n)
    assert.equal(report.revenueDeltaPaise, -200_00n)
    assert.equal(report.bestSellingProducts[0]?.product.id, 'p1')
    assert.equal(report.fastMovingProducts[0]?.unitsSold, 12)
    assert.deepEqual(report.slowMovingProducts.map((p) => p.id), ['p2'])
    assert.deepEqual(report.lowStockProducts.map((p) => p.id), ['p1'])
    assert.deepEqual(report.categorySales.map((c) => [c.category, c.unitsSold]), [['Staples', 12]])

    assert.ok(report.verifiedFacts.some((f) => f.id === 'fact-sales-totals'))
    assert.ok(report.verifiedFacts.some((f) => f.id === 'fact-period-comparison'))
    assert.ok(report.suggestions.some((s) => s.id === 'sug-review-decline'))
    assert.ok(report.suggestions.some((s) => s.id === 'sug-khata-followup'))
    assert.ok(report.suggestions.some((s) => s.id === 'sug-low-stock-reorder'))
    assert.ok(report.suggestions.some((s) => s.id === 'sug-slow-moving'))
  })

  it('handles missing cost snapshots and missing unitCost without inventing profit', () => {
    const noCost = makeProduct({ id: 'p1', productName: 'Loose Sugar', unitCost: 0 })
    const rows = [makeSale({ id: 's1', totalPaise: 400_00n, amountPaidPaise: 400_00n, totalCostPaise: 0n })]

    const report = buildMarketInsightsReport({
      period: PERIOD_30,
      currentSales: summarizeSales(rows),
      currentSalesRows: rows,
      currentSalesComplete: true,
      previousSales: null,
      previousSalesComplete: false,
      products: [noCost],
      thresholds: THRESHOLDS,
      saleMovements: [],
      ownKind: 'fmcg_kirana',
      marketResult: null,
      hasLocation: false,
    })

    assert.equal(report.costDataMissing, true)
    assert.equal(report.grossProfitPaise, null)
    assert.equal(report.missingCostCount, 1)
    assert.equal(report.verifiedInventoryCostValue, null)
    assert.ok(report.verifiedFacts.some((f) => f.id === 'fact-cost-missing'))
    assert.ok(report.verifiedFacts.some((f) => f.id === 'fact-missing-unit-cost'))
  })

  it('detects mixed cost snapshots in one period and withholds gross profit', () => {
    const rows = [
      makeSale({ id: 's1', totalPaise: 500_00n, amountPaidPaise: 500_00n, totalCostPaise: 300_00n }),
      makeSale({ id: 's2', totalPaise: 200_00n, amountPaidPaise: 200_00n, totalCostPaise: 0n }),
    ]

    const report = buildMarketInsightsReport({
      period: PERIOD_30,
      currentSales: summarizeSales(rows),
      currentSalesRows: rows,
      currentSalesComplete: true,
      previousSales: null,
      previousSalesComplete: false,
      products: [],
      thresholds: THRESHOLDS,
      saleMovements: [],
      ownKind: 'fmcg_kirana',
      marketResult: null,
      hasLocation: false,
    })

    assert.equal(report.costDataMissing, true)
    assert.equal(report.missingCostSalesCount, 1)
    assert.equal(report.grossProfitPaise, null)
    const fact = report.verifiedFacts.find((f) => f.id === 'fact-cost-missing')
    assert.ok(fact && fact.detail.includes('1 of 2 verified sales'))
  })

  it('nets valid customer return movements against sales in movement calculations', () => {
    const rice = makeProduct({ id: 'p1', productName: 'Basmati Rice', category: 'Staples' })
    const dal = makeProduct({ id: 'p2', productName: 'Toor Dal', category: 'Staples' })
    const returnMv: InventoryMovementRecord = {
      id: 'mv-ret-1',
      businessId: '11111111-1111-4111-8111-111111111111',
      productId: 'p1',
      movementType: 'return',
      quantityDelta: 4,
      stockBefore: 20,
      stockAfter: 24,
      unitCostSnapshot: 80,
      referenceId: null,
      note: 'Customer return',
      createdBy: null,
      createdAt: '2026-12-22T12:00:00+05:30',
    }
    const fullReturnMv: InventoryMovementRecord = { ...returnMv, id: 'mv-ret-2', productId: 'p2', quantityDelta: 3 }

    const report = buildMarketInsightsReport({
      period: PERIOD_30,
      currentSales: null,
      currentSalesRows: [],
      currentSalesComplete: false,
      previousSales: null,
      previousSalesComplete: false,
      products: [rice, dal],
      thresholds: THRESHOLDS,
      saleMovements: [makeSaleMovement('p1', 10), makeSaleMovement('p2', 3), returnMv, fullReturnMv],
      ownKind: 'fmcg_kirana',
      marketResult: null,
      hasLocation: false,
    })

    assert.equal(report.bestSellingProducts.length, 1)
    assert.equal(report.bestSellingProducts[0]?.product.id, 'p1')
    assert.equal(report.bestSellingProducts[0]?.unitsSold, 6)
    assert.deepEqual(report.categorySales.map((c) => [c.category, c.unitsSold]), [['Staples', 6]])
    const bestFact = report.verifiedFacts.find((f) => f.id === 'fact-best-sellers')
    assert.ok(bestFact?.completenessNote?.includes('Customer return movements'))
  })

  it('suppresses incomplete insights when movementsCapped is true and surfaces warnings in UI', () => {
    const rice = makeProduct({ id: 'p1', productName: 'Basmati Rice', category: 'Staples' })
    const oil = makeProduct({ id: 'p2', productName: 'Mustard Oil', category: 'Oils' })

    const cappedReport = buildMarketInsightsReport({
      period: PERIOD_30,
      currentSales: summarizeSales([makeSale({ id: 's1' })]),
      currentSalesRows: [makeSale({ id: 's1' })],
      currentSalesComplete: true,
      previousSales: null,
      previousSalesComplete: false,
      products: [rice, oil],
      thresholds: THRESHOLDS,
      saleMovements: [makeSaleMovement('p1', 10)],
      movementsAvailable: true,
      movementsCapped: true,
      ownKind: 'fmcg_kirana',
      marketResult: null,
      hasLocation: false,
    })

    assert.equal(cappedReport.movementsCapped, true)
    assert.deepEqual(cappedReport.categorySales, [])
    assert.deepEqual(cappedReport.noRecentSalesProducts, [])
    assert.deepEqual(cappedReport.fastMovingProducts, [])

    const html = renderToStaticMarkup(
      h(
        MemoryRouter,
        null,
        h(InsightsView, {
          preset: '30d',
          customFromDate: '2026-11-24',
          customToDate: '2026-12-23',
          customError: null,
          isLoading: false,
          salesError: null,
          previousSalesError: 'Previous period failed.',
          inventoryError: null,
          movementsError: 'Movement query failed.',
          report: cappedReport,
          onPresetChange: () => {},
          onCustomFromChange: () => {},
          onCustomToChange: () => {},
          onRetry: () => {},
        }),
      ),
    )

    assert.ok(html.includes('Collected sales'))
    assert.ok(!html.includes('Net collected sales'))
    assert.ok(html.includes('Product movement data unavailable'))
    assert.ok(html.includes('Movement query failed.'))
    assert.ok(html.includes('Product movement history is incomplete'))
    assert.ok(html.includes('Previous-period comparison omitted'))
  })

  it('retains current-period KPIs and omits comparisons when previous period is incomplete', () => {
    const rows = [makeSale({ id: 's1', totalPaise: 500_00n, amountPaidPaise: 500_00n, totalCostPaise: 300_00n })]
    const report = buildMarketInsightsReport({
      period: PERIOD_30,
      currentSales: summarizeSales(rows),
      currentSalesRows: rows,
      currentSalesComplete: true,
      previousSales: null,
      previousSalesComplete: false,
      products: [],
      thresholds: THRESHOLDS,
      saleMovements: [],
      ownKind: 'fmcg_kirana',
      marketResult: null,
      hasLocation: false,
    })

    assert.equal(report.salesAvailable, true)
    assert.equal(report.previousSalesAvailable, false)
    assert.equal(report.grossSalesPaise, 500_00n)
    assert.equal(report.revenueDeltaPaise, null)
    assert.ok(report.verifiedFacts.some((f) => f.id === 'fact-sales-totals'))
    assert.ok(!report.verifiedFacts.some((f) => f.id === 'fact-period-comparison'))
  })
})

describe('market directory integration and empty states', () => {
  it('summarizes business counts and release date when a connected dataset is provided', async () => {
    const files = buildRelease([
      testRow('Spice Cafe', 'b_restaurant', 1),
      testRow('Kirana Store', 'fmcg_kirana', 2),
    ])
    const provider = createPartitionedProvider({
      source: memorySource(files).source,
      approvals: [{ release: TEST_RELEASE, reviewedOn: '2000-01-02' }],
      removals: async () => new Set(),
    })
    const marketResult = await provider.search({
      center: TEST_CENTER,
      radiusKm: 10,
      categories: ['food', 'shopping'],
    })

    const report = buildMarketInsightsReport({
      period: PERIOD_30,
      currentSales: null,
      currentSalesRows: [],
      currentSalesComplete: false,
      previousSales: null,
      previousSalesComplete: false,
      products: [],
      thresholds: THRESHOLDS,
      saleMovements: [],
      ownKind: 'fmcg_kirana',
      marketResult,
      hasLocation: true,
    })

    assert.equal(report.marketDirectory.available, true)
    if (report.marketDirectory.available) {
      assert.equal(report.marketDirectory.release, TEST_RELEASE)
      assert.equal(report.marketDirectory.totalBusinesses, 2)
      assert.equal(report.marketDirectory.buyerFitCount, 2)
      assert.equal(report.marketDirectory.competitorCount, 1)
    }
    assert.equal(report.suggestions.length, 0)
  })

  it('renders empty, unavailable market data, loading, and error states cleanly', () => {
    const emptyReport = buildMarketInsightsReport({
      period: PERIOD_30,
      currentSales: summarizeSales([]),
      currentSalesRows: [],
      currentSalesComplete: true,
      previousSales: summarizeSales([]),
      previousSalesComplete: true,
      products: [],
      thresholds: THRESHOLDS,
      saleMovements: [],
      ownKind: 'fmcg_kirana',
      marketResult: { status: 'unavailable', reason: 'not_connected', problems: [] },
      hasLocation: true,
    })

    const html = renderToStaticMarkup(
      h(
        MemoryRouter,
        null,
        h(InsightsView, {
          preset: '30d',
          customFromDate: '2026-11-24',
          customToDate: '2026-12-23',
          customError: null,
          isLoading: false,
          salesError: null,
          inventoryError: null,
          report: emptyReport,
          onPresetChange: () => {},
          onCustomFromChange: () => {},
          onCustomToChange: () => {},
          onRetry: () => {},
        }),
      ),
    )

    assert.ok(html.includes('No verified sales in this period'))
    assert.ok(html.includes('Market data unavailable'))
    assert.ok(html.includes('Verified facts'))
    assert.ok(html.includes('Business suggestions'))
    assert.ok(html.includes('Insufficient verified data to make rule-based suggestions'))
    assert.ok(html.includes('grid-cols-1 sm:grid-cols-2 xl:grid-cols-4'))
    assert.ok(html.includes('grid-cols-1 lg:grid-cols-2'))

    const loadingHtml = renderToStaticMarkup(
      h(
        MemoryRouter,
        null,
        h(InsightsView, {
          preset: '30d',
          customFromDate: '2026-11-24',
          customToDate: '2026-12-23',
          customError: null,
          isLoading: true,
          salesError: 'Sales totals could not be loaded.',
          inventoryError: null,
          report: null,
          onPresetChange: () => {},
          onCustomFromChange: () => {},
          onCustomToChange: () => {},
          onRetry: () => {},
        }),
      ),
    )
    assert.ok(loadingHtml.includes('Calculating verified insights…'))
    assert.ok(loadingHtml.includes('Sales data incomplete or unavailable'))
  })
})

describe('privacy, access, and 3-tab navigation', () => {
  it('restricts /market/insights to retailers and keeps external AI APIs out', () => {
    assert.equal(isPathAllowedForRole('/market/insights', 'retailer'), true)
    assert.equal(isPathAllowedForRole('/market/insights', 'investor'), false)
    assert.equal(resolveSafePostLoginPath('/market/insights', 'retailer'), '/market/insights')
    assert.equal(resolveSafePostLoginPath('/market/insights', 'investor'), '/marketplace')
    assert.ok(!read('src/components/layout/InvestorHeader.tsx').includes('/market/insights'))

    for (const path of [
      'src/utils/marketInsights.ts',
      'src/hooks/useMarketInsights.ts',
      'src/components/market/InsightsView.tsx',
      'src/pages/InsightsPage.tsx',
    ]) {
      assert.ok(!/openai|anthropic|gemini|localStorage|sessionStorage|fetch\(/i.test(read(path)), path)
    }

    const tabsHtml = renderToStaticMarkup(h(MemoryRouter, null, h(MarketIntelligenceTabs, { active: 'insights' })))
    assert.ok(tabsHtml.includes('Potential Buyers'))
    assert.ok(tabsHtml.includes('Potential Competitors'))
    assert.ok(tabsHtml.includes('AI Market Insights'))
    assert.ok(tabsHtml.includes('href="/market/insights"'))
  })
})
