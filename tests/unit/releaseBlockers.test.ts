import '../fixtures/tsxLoader.ts'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { fetchSalesPage, normalizeFilters } from '../../src/hooks/useSalesHistory.ts'
import { forecastProductsWithMl, type TrainedModelsBundle } from '../../src/ml/mlInference.ts'
import type { InventoryMovementRecord, ProductRecord } from '../../src/types/inventory.ts'
import { buildRuleBasedInventoryInsights, computeSmartReorderRecommendations } from '../../src/utils/inventoryAnalytics.ts'
import { plural, unitFor } from '../../src/utils/plural.ts'
import { cartLineProblem } from '../../src/utils/posCart.ts'

// After the loader above, so Node can read the component.
const { SaleBill } = await import('../../src/components/sales/SaleBill.tsx')

const BUSINESS = 'b0b0b0b0-0000-4000-8000-000000000001'
const OTHER_BUSINESS = 'b0b0b0b0-0000-4000-8000-000000000002'
const source = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')

type Row = Record<string, unknown>

let nextSale = 0
const saleRow = (name: string | null, over: Row = {}): Row => {
  nextSale += 1
  const tail = String(nextSale).padStart(12, '0')
  return {
    id: `a0000000-0000-4000-8000-${tail}`, business_id: BUSINESS, invoice_seq: nextSale,
    invoice_number: `INV-${String(nextSale).padStart(6, '0')}`,
    idempotency_key: `c0000000-0000-4000-8000-${tail}`, status: 'completed',
    payment_method: 'cash', payment_status: 'paid', total_amount: 100, amount_paid: 100, total_cost: 60,
    line_count: 1, customer_name: name, customer_phone: null, note: null, created_by: null,
    created_at: `2026-12-24T10:${String(nextSale).padStart(2, '0')}:00.000000+00:00`, ...over,
  }
}

/** Stands in for the database: it really applies eq, ilike and or() to the rows. */
function fakeSales(rows: readonly Row[]) {
  const ilike = (value: unknown, pattern: string) =>
    typeof value === 'string' && value.toLowerCase().includes(pattern.replace(/^[%*]|[%*]$/g, '').toLowerCase())
  const condition = (text: string) => {
    const [, column, op, raw] = /^(\w+)\.(is|eq|ilike)\.(.*)$/.exec(text)!
    const value = raw.replace(/^"|"$/g, '')
    return (row: Row) =>
      op === 'is' ? row[column] === null : op === 'eq' ? row[column] === value : ilike(row[column], value)
  }
  return {
    from: () => {
      const tests: ((row: Row) => boolean)[] = []
      let limit = Infinity
      const query = {
        select: () => query,
        eq: (column: string, value: unknown) => (tests.push((row) => String(row[column]) === String(value)), query),
        ilike: (column: string, pattern: string) => (tests.push((row) => ilike(row[column], pattern)), query),
        or: (list: string) => {
          const any = list.split(',').map(condition)
          tests.push((row) => any.some((test) => test(row)))
          return query
        },
        order: () => query,
        limit: (count: number) => ((limit = count), query),
        then: (resolve: (value: unknown) => void) =>
          resolve({
            data: rows
              .filter((row) => tests.every((test) => test(row)))
              .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
              .slice(0, limit),
            error: null,
          }),
      }
      return query
    },
  }
}

async function search(rows: readonly Row[], text: string) {
  const filters = normalizeFilters({ search: { kind: 'customer', text } })
  assert.ok(filters.ok)
  const page = await fetchSalesPage(fakeSales(rows) as never, BUSINESS, filters.value, null, 25)
  assert.ok(page.ok, page.ok ? '' : page.problem)
  return page.sales
}

describe('RI-019 walk-in search', () => {
  const rows = [
    saleRow(null),
    saleRow(''),
    saleRow('   ', { customer_name: '' }),
    saleRow('Ramesh'),
    saleRow('Walk-in wholesale'),
    saleRow(null, { business_id: OTHER_BUSINESS }),
  ]

  for (const text of ['Walk-in', 'Walk-in customer', 'walk']) {
    it(`"${text}" loads bills with a null or empty name`, async () => {
      const found = await search(rows, text)
      assert.equal(found.filter((sale) => sale.customerName === null).length, 3)
      assert.ok(!found.some((sale) => sale.customerName === 'Ramesh'))
      assert.ok(found.every((sale) => sale.businessId === BUSINESS))
    })
  }

  it('still finds named customers only', async () => {
    assert.deepEqual((await search(rows, 'rame')).map((sale) => sale.customerName), ['Ramesh'])
    assert.deepEqual((await search(rows, 'wholesale')).map((sale) => sale.customerName), ['Walk-in wholesale'])
  })

  it('loads an unfiltered list holding a blank name', async () => {
    const page = await fetchSalesPage(fakeSales([saleRow('')]) as never, BUSINESS, (normalizeFilters({}) as { value: never }).value, null, 25)
    assert.ok(page.ok && page.sales[0].customerName === null)
  })
})

const billMarkup = (quantityMilli: bigint, unit: string) =>
  renderToStaticMarkup(
    h(SaleBill, {
      onRetry: () => {},
      detail: {
        status: 'loaded',
        saleId: 's1',
        sale: {
          invoiceNumber: 'INV-000001', createdAt: '2026-12-24T10:00:00Z', customerName: null, customerPhone: null,
          note: null, paymentMethod: 'cash', paymentStatus: 'paid', totalPaise: 100n, amountPaidPaise: 100n, totalCostPaise: 60n,
        },
        items: [{ id: 'i1', productNameSnapshot: 'Item', skuSnapshot: 'S', unitLabelSnapshot: unit, quantityMilli, unitPricePaise: 100n, lineTotalPaise: 100n }],
      } as never,
    }),
  ).replace(/<!-- -->/g, '')

describe('RI-026 unit labels', () => {
  it('writes one and several', () => {
    assert.match(billMarkup(1000n, 'units'), /1 unit ×/)
    assert.match(billMarkup(2000n, 'units'), /2 units ×/)
    assert.match(billMarkup(1500n, 'units'), /1\.5 units ×/)
  })

  it('leaves measures as typed', () => {
    for (const unit of ['kg', 'g', 'litre', 'L', 'mL', 'dozen']) {
      for (const quantity of [1, 2]) assert.equal(unitFor(quantity, unit), unit)
    }
  })

  it('treats a movement of -1 as one', () => {
    assert.equal(unitFor(-1, 'units'), 'unit')
    assert.equal(unitFor(-2, 'units'), 'units')
    assert.equal(plural(1, 'unit'), '1 unit')
    assert.equal(plural(2, 'unit'), '2 units')
  })

  it('uses the singular in the stock warning', () => {
    const problem = cartLineProblem('2', { unitLabel: 'units', stockMilli: 1000n } as never)
    assert.match(String(problem), /Only 1 unit in stock/)
  })

  it('is applied wherever a movement or bill quantity is shown', () => {
    for (const path of [
      'src/components/dashboard/DashboardLiveInventorySection.tsx',
      'src/components/inventory/InventoryIntelligenceSection.tsx',
      'src/components/inventory/StockMovementsPanel.tsx',
    ]) assert.match(source(path), /unitFor\((mv|movement)\.quantityDelta/, path)
    assert.match(source('src/components/pos/PosReceiptCard.tsx'), /unitFor\(Number\(item\.quantityMilli\)/)
  })
})

describe('Market Intelligence location wording', () => {
  it('says the location is used to search, and never that it is not sent', () => {
    for (const name of ['BuyersView', 'CompetitorsView', 'ShopLocationForm']) {
      const text = source(`src/components/market/${name}.tsx`).replace(/\s+/g, ' ')
      assert.doesNotMatch(text, /sent anywhere|stays on this page/i, name)
      assert.match(text, /OpenStreetMap \(Overpass\)/, name)
      assert.doesNotMatch(text, /Google/i, name)
    }
  })
})

describe('RI-010 one reorder calculation', () => {
  const now = new Date('2026-12-27T10:00:00Z')
  const bundle = JSON.parse(source('src/ml/models/trainedModels.json')) as TrainedModelsBundle
  const thresholds = { defaultReorderThreshold: 15, deadStockMinDaysUnsold: 60, healthyBarMaxMultiplier: 4 }
  const oil = {
    id: 'oil', businessId: BUSINESS, sku: 'OIL', productName: 'Groundnut Oil 1L', category: 'Cooking Oils', unitLabel: 'units',
    currentStock: 6, unitCost: 165, sellingPrice: 210, reorderThreshold: 15, unsoldDays: 3, importedUnsoldDays: null,
    lastSaleAt: '2026-12-24T15:50:00Z', lastSoldDate: '2026-12-24', isActive: true, isSampleData: false, posEligible: true,
    createdAt: '2026-12-24T15:50:00Z', updatedAt: '2026-12-24T15:50:00Z',
  } as unknown as ProductRecord
  const movement = (id: string, type: string, delta: number, before: number) =>
    ({
      id, businessId: BUSINESS, productId: 'oil', movementType: type, quantityDelta: delta, stockBefore: before,
      stockAfter: before + delta, unitCostSnapshot: 165, referenceId: null, note: null, createdBy: null,
      createdAt: '2026-12-24T15:50:00Z',
    }) as InventoryMovementRecord
  const movements = [movement('m2', 'sale', -2, 8), movement('m1', 'initial_import', 8, 0)]

  const advice = (moves: readonly InventoryMovementRecord[]) => {
    const forecasts = new Map(forecastProductsWithMl(bundle, [oil], moves, now).map((p) => [p.product.id, p]))
    return {
      list: computeSmartReorderRecommendations([oil], [], thresholds, forecasts)[0],
      insight: buildRuleBasedInventoryInsights([oil], [], thresholds, moves, forecasts)[0],
    }
  }

  it('gives the list and the insight the same quantity and cost', () => {
    for (const moves of [movements, []]) {
      const { list, insight } = advice(moves)
      assert.match(insight.summary, new RegExp(`suggested order: ${list.suggestedQuantity} units\\)`))
      assert.match(insight.metricLabel ?? '', new RegExp(list.estimatedCost.toLocaleString('en-IN')))
      assert.equal(advice(moves).list.suggestedQuantity, list.suggestedQuantity)
    }
  })

  it('never suggests less than the top-up that clears the reorder level', () => {
    assert.ok(advice(movements).list.suggestedQuantity >= 10)
    assert.equal(advice([]).list.suggestedQuantity, 10)
  })

  it('is read by Dashboard and Inventory from the same place', () => {
    for (const name of ['RetailerDashboardPage', 'InventoryManagementPage']) {
      const text = source(`src/pages/${name}.tsx`)
      assert.match(text, /useReorderForecasts\(\{/, name)
      assert.match(text, /computeSmartReorderRecommendations\(products, reorderItems, thresholds, \w*[pP]redictionsByProductId\)/, name)
      assert.match(text, /limit: 200/, name)
      assert.doesNotMatch(text, /forecastProductsWithMl/, name)
    }
  })
})
