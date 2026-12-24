// Regression tests for the logic bugs found and fixed in Stage 5.
//   node --test tests/unit/

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import type { ProductRecord, ReorderQueueItemRecord } from '../../src/types/inventory.ts'
import { mapSupabaseAuthError, resolveSafePostLoginPath } from '../../src/utils/authValidation.ts'
import { getFiscalLabel, getShortDateLabel } from '../../src/utils/dateLabels.ts'
import {
  computeCategoryBreakdown,
  computeInventoryOverviewStats,
  computeSmartReorderRecommendations,
  remainingReorderQuantity,
} from '../../src/utils/inventoryAnalytics.ts'
import * as spreadsheet from '../../src/utils/inventorySpreadsheet.ts'

const THRESHOLDS = { defaultReorderThreshold: 15, deadStockMinDaysUnsold: 60, healthyBarMaxMultiplier: 4 }

function product(over: Partial<ProductRecord>): ProductRecord {
  return {
    id: 'p1', businessId: 'b1', sku: 'A1', productName: 'Rice', category: 'Grain', currentStock: 5,
    unitLabel: 'kg', unitCost: 40, sellingPrice: 60, unsoldDays: 0, isActive: true, isSampleData: false,
    agingSource: 'stock_baseline', productClassification: 'trading_product', posEligible: true,
    ...over,
  } as ProductRecord
}

describe('returning to a page after signing in', () => {
  it('accepts every page a retailer can open, with its query', () => {
    const app = readFileSync(new URL('../../src/App.tsx', import.meta.url), 'utf8')
    const retailer = app.slice(app.indexOf("allowedRoles={['retailer']}"), app.indexOf("allowedRoles={['investor']}"))
    const paths = [...retailer.matchAll(/path="([^"]+)"/g)].map((m) => m[1])
    assert.equal(paths.length, 18)
    for (const path of paths) assert.equal(resolveSafePostLoginPath(path, 'retailer'), path)
    assert.equal(resolveSafePostLoginPath('/staff/reports?x=1', 'retailer'), '/staff/reports?x=1')
  })

  it('still refuses other sites, unknown pages and the other role', () => {
    for (const bad of ['https://evil.example', '//evil.example', '/staff/unknown', '/marketplace', null]) {
      assert.equal(resolveSafePostLoginPath(bad, 'retailer'), '/dashboard')
    }
    assert.equal(resolveSafePostLoginPath('/pos', 'investor'), '/marketplace')
  })

  it('does not call a refused email address an expired link', () => {
    const message = mapSupabaseAuthError({ code: 'email_address_invalid', message: 'Email address "a@b.c" is invalid' })
    assert.match(message, /email address/)
    assert.match(mapSupabaseAuthError({ code: 'otp_expired', message: 'expired' }), /link is invalid or has expired/)
  })
})

describe('date labels', () => {
  it('follow the date in India and the April to March year', () => {
    assert.equal(getFiscalLabel(new Date('2026-12-23T10:00:00Z')), 'FY 2026–27 • Dec')
    assert.equal(getFiscalLabel(new Date('2027-03-31T18:29:00Z')), 'FY 2026–27 • Mar')
    assert.equal(getFiscalLabel(new Date('2027-03-31T18:30:00Z')), 'FY 2027–28 • Apr')
    assert.equal(getFiscalLabel(new Date('2099-05-01T00:00:00Z')), 'FY 2099–00 • May')
    assert.equal(getShortDateLabel(new Date('2026-12-31T18:30:00Z')), '01 Jan 2027')
  })
})

describe('inventory figures', () => {
  const flour = product({ id: 'p2', sku: 'F', currentStock: 20, unitCost: 40, sellingPrice: 0, productClassification: 'raw_material', posEligible: false })

  it('do not show the cost of raw materials as a loss', () => {
    const [only] = computeCategoryBreakdown([flour], THRESHOLDS)
    assert.equal(only.totalCostValue, 800)
    assert.equal(only.potentialUnrealizedGrossProfit, 0)
    const items = [flour, product({ currentStock: 10 })]
    const [both] = computeCategoryBreakdown(items, THRESHOLDS)
    assert.equal(both.potentialUnrealizedGrossProfit, 200)
    assert.equal(both.potentialUnrealizedGrossProfit, computeInventoryOverviewStats(items, THRESHOLDS).potentialUnrealizedGrossProfit)
    const [loss] = computeCategoryBreakdown([product({ currentStock: 1, unitCost: 70 })], THRESHOLDS)
    assert.equal(loss.potentialUnrealizedGrossProfit, -10)
  })

  it('suggest ordering purchased products and materials, not goods the store makes', () => {
    const items = [
      product({ id: 'bread', productClassification: 'finished_good', currentStock: 0 }),
      product({ id: 'rice', currentStock: 0 }),
      { ...flour, currentStock: 0 },
    ]
    assert.deepEqual(computeSmartReorderRecommendations(items, [], THRESHOLDS).map((r) => r.product.id).sort(), ['p2', 'rice'])
  })

  it('count only what has not arrived yet as ordered', () => {
    const order = { suggestedQuantity: 60, receivedQuantity: 45, receivedQuantityKnown: true } as ReorderQueueItemRecord
    assert.equal(remainingReorderQuantity(order), 15)
    const dashboard = readFileSync(new URL('../../src/components/dashboard/DashboardLiveInventorySection.tsx', import.meta.url), 'utf8')
    assert.match(dashboard, /orderedQuantity \+= Math\.max\(0, remainingReorderQuantity\(entry\) \?\? 0\)/)
  })
})

describe('inventory spreadsheets', () => {
  const read = async (content: BlobPart, name = 'stock.csv') => {
    const { workbook, sheetNames } = await spreadsheet.readWorkbookFromFile(new File([content], name))
    return spreadsheet.extractSheetHeadersAndRows(workbook, sheetNames[0])
  }

  it('keep SKUs and Hindi names exactly as written in a CSV file', async () => {
    const text = 'SKU,Product Name,Cost\n00123,चावल,₹45.50\n10-12,Half,"1,200"\n1E5,Oil,5\n'
    for (const content of [text, `\uFEFF${text}`]) {
      const { headers, rows } = await read(content)
      assert.deepEqual(headers, ['SKU', 'Product Name', 'Cost'])
      assert.deepEqual(rows, [['00123', 'चावल', '₹45.50'], ['10-12', 'Half', '1,200'], ['1E5', 'Oil', '5']])
    }
  })

  it('still read a CSV file saved in the older Windows encoding', async () => {
    const { rows } = await read(new Uint8Array([...'SKU,Name\nA1,Caf'].map((c) => c.charCodeAt(0)).concat(0xe9)))
    assert.deepEqual(rows, [['A1', 'Café']])
  })

  it('prefer the column with the exact name', () => {
    const map = spreadsheet.suggestColumnMapping([
      'HSN Code', 'SKU', 'Category Name', 'Product Name', 'Category', 'Reorder Quantity', 'Quantity', 'Cost Price', 'Selling Price',
    ])
    assert.equal(map.sku, 'SKU')
    assert.equal(map.productName, 'Product Name')
    assert.equal(map.category, 'Category')
    assert.equal(map.currentStock, 'Quantity')
    assert.equal(map.reorderThreshold, 'Reorder Quantity')
    assert.equal(spreadsheet.suggestColumnMapping(['Item Code', 'Stock Unit', 'Current Stock Qty']).currentStock, 'Current Stock Qty')
  })

  it('export a file that Excel reads correctly, with the statuses shown on the page', () => {
    const csv = spreadsheet.inventoryToCsv(
      [
        product({ sku: 'OLD', isActive: false }),
        product({ sku: 'FLOUR', productClassification: 'raw_material', posEligible: false, sellingPrice: 0, currentStock: 50 }),
        product({ sku: 'RICE' }),
      ],
      THRESHOLDS,
    )
    assert.ok(csv.startsWith('\uFEFFSKU,'))
    const [, old, flour, rice] = csv.trimEnd().split('\n')
    assert.match(old, /,Archived,/)
    assert.match(flour, /,N\/A,N\/A,Healthy,/)
    assert.match(rice, /,₹60,33\.3%,Low Stock,/)
  })
})
