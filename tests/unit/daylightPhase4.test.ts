// Daylight Phase 4: small sums and words on the inventory screens.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  agingText,
  categoryEarnings,
  MOVEMENT_LABELS,
  signedQuantity,
  splitIntoColumns,
  stockLevelPercent,
} from '../../src/components/inventory/stockDisplay.ts'
import type { CategoryInventoryBreakdown } from '../../src/types/inventory.ts'
import { getDefaultReorderQuantity } from '../../src/utils/inventoryStatus.ts'

const thresholds = {
  defaultReorderThreshold: 15,
  deadStockMinDaysUnsold: 60,
  healthyBarMaxMultiplier: 4,
}

const category = (
  name: string,
  retail: number,
  profit: number,
): CategoryInventoryBreakdown => ({
  category: name,
  skuCount: 1,
  totalUnits: 1,
  totalCostValue: retail - profit,
  potentialRetailValue: retail,
  potentialUnrealizedGrossProfit: profit,
  healthyCount: 1,
  lowStockCount: 0,
  deadStockCount: 0,
  deadStockCostValue: 0,
})

describe('default reorder quantity', () => {
  it('fills up to twice the reorder level, and never less than the level itself', () => {
    assert.equal(getDefaultReorderQuantity({ currentStock: 4, reorderThreshold: 12 }, thresholds), 20)
    assert.equal(getDefaultReorderQuantity({ currentStock: 100, reorderThreshold: 12 }, thresholds), 12)
  })

  it('uses the shop level when the product has none', () => {
    assert.equal(getDefaultReorderQuantity({ currentStock: 0 }, thresholds), 30)
  })

  it('is at least one, and keeps three decimals', () => {
    assert.equal(getDefaultReorderQuantity({ currentStock: 0, reorderThreshold: 0 }, thresholds), 1)
    assert.equal(getDefaultReorderQuantity({ currentStock: 0.1234, reorderThreshold: 5 }, thresholds), 9.877)
  })
})

describe('stock bar', () => {
  it('puts the reorder level in the middle', () => {
    assert.equal(stockLevelPercent(12, 12), 50)
    assert.equal(stockLevelPercent(6, 12), 25)
  })

  it('stays between empty and full', () => {
    assert.equal(stockLevelPercent(0, 12), 0)
    assert.equal(stockLevelPercent(500, 12), 100)
    assert.equal(stockLevelPercent(0, 0), 0)
    assert.equal(stockLevelPercent(3, 0), 100)
  })
})

describe('earnings on each ₹100 sold', () => {
  it('puts the best first and leaves out what is not for sale', () => {
    const rows = categoryEarnings([
      category('Staples', 1000, 150),
      category('Raw materials', 0, 0),
      category('Care', 500, 110),
      category('Loss', 100, -20),
    ])
    assert.deepEqual(rows.map((row) => [row.category, row.perHundred]), [
      ['Care', 22],
      ['Staples', 15],
      ['Loss', -20],
    ])
  })
})

describe('money map columns', () => {
  it('keeps every block once and fills the shorter column', () => {
    const [left, right] = splitIntoColumns([5, 4, 3, 1], (height) => height)
    assert.deepEqual([left, right], [[5, 1], [4, 3]])
    assert.deepEqual(splitIntoColumns([], () => 1), [[], []])
  })
})

describe('words for stock', () => {
  it('says how the days unsold are known', () => {
    assert.equal(agingText({ agingSource: 'verified_sale', unsoldDays: 1 }), '1 day since the last sale')
    assert.match(agingText({ agingSource: 'imported_estimate', unsoldDays: 80 }), /estimated from an import/)
    assert.match(agingText({ agingSource: 'stock_baseline', unsoldDays: 3 }), /no sale yet/)
  })

  it('has a name for every production movement and a sign for additions', () => {
    for (const kind of ['output', 'consumption', 'wastage', 'correction', 'reversal'] as const) {
      assert.ok(MOVEMENT_LABELS[`production_${kind}`])
    }
    assert.equal(signedQuantity(5), '+5')
    assert.equal(signedQuantity(-2.5), '-2.5')
  })
})
