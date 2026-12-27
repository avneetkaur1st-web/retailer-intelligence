import '../fixtures/tsxLoader.ts'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { dateInputToIsoTimestamp } from '../../src/components/sales/salesHistoryHelpers.ts'
import { extractProductFeatures } from '../../src/ml/mlInference.ts'
import { fetchMlWeeklySalesHistoryWithClient } from '../../src/services/mlWeeklyHistoryService.ts'
import type { InventoryMovementRecord, ProductRecord } from '../../src/types/inventory.ts'
import type { OperatingExpense } from '../../src/types/operatingExpenses.ts'
import { formatIstDateTime } from '../../src/utils/istTime.ts'
import {
  operatingExpenseMonths,
  operatingExpensesInPeriod,
  summarizeOperatingExpenses,
} from '../../src/utils/operatingExpenses.ts'
import { cartLineProblem } from '../../src/utils/posCart.ts'
import { coordinateFieldErrors, phoneError, validatePersonalProfileInput } from '../../src/utils/profileValidation.ts'
import { indiaDay } from '../../src/utils/staffOperations.ts'
import { todayInIndia } from '../../src/utils/staffValidation.ts'

const source = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')

describe('RI-007 quantities by unit', () => {
  const check = (unitLabel: string, quantity: string) => cartLineProblem(quantity, { unitLabel, stockMilli: null })

  it('refuses fractions of counted things', () => {
    for (const unit of ['unit', 'units', 'pcs', 'packs', '500 g pack', '500 g packs', '1 kg bag', '250 ml bottle', 'box of 12', 'Pkt.']) {
      assert.match(check(unit, '1.5') ?? '', /whole number/, unit)
      assert.equal(check(unit, '2'), null, unit)
    }
  })

  it('keeps decimals for weight and volume', () => {
    for (const unit of ['kg', 'KG', 'g', 'gram', 'litre', 'L', 'ml', 'metre']) assert.equal(check(unit, '1.234'), null, unit)
  })

  it('keeps Complete Sale off while a quantity is unreadable', () => {
    const panel = source('src/components/pos/PosCartPanel.tsx')
    assert.match(panel, /line\.problem === 'quantity_invalid'/)
    assert.match(panel, /hasStockProblem \|\| hasBadQuantity\}/)
  })

  it('allows only whole, half and quarter dozens', () => {
    for (const quantity of ['1', '0.5', '1.25', '2.75']) assert.equal(check('dozen', quantity), null, quantity)
    for (const quantity of ['1.3', '0.1']) assert.match(check('dozen', quantity) ?? '', /dozens/, quantity)
  })
})

describe('RI-009 weekly sales history', () => {
  const now = new Date('2026-12-27T12:00:00Z')
  const product = {
    id: 'p', businessId: 'b', productName: 'Rice', category: 'Grocery', unitLabel: 'units', currentStock: 5,
    unitCost: 10, sellingPrice: 15, reorderThreshold: 3, isActive: true,
    createdAt: '2026-09-01T00:00:00Z', baselineStockAt: '2026-09-01T00:00:00Z',
  } as unknown as ProductRecord
  const movement = (movementType: string, quantityDelta: number, createdAt: string) =>
    ({ productId: 'p', movementType, quantityDelta, stockAfter: 5, createdAt }) as unknown as InventoryMovementRecord

  it('takes customer returns off that week’s sales, never below zero', () => {
    const sale = movement('sale', -10, '2026-12-25T10:00:00Z')
    const mean = (...moves: InventoryMovementRecord[]) => extractProductFeatures(product, moves, now).rollMean4w
    assert.equal(mean(sale, movement('return', 4, '2026-12-26T10:00:00Z')), mean(sale) * 0.6)
    assert.equal(mean(sale, movement('return', 40, '2026-12-26T10:00:00Z')), 0)
  })

  it('reads every row of the single array the function returns', async () => {
    const rows = Array.from({ length: 1500 }, (_, index) => ({
      product_id: `p${Math.floor(index / 26)}`, week_offset: index % 26, qty_sold: 1, tx_count: 1,
      had_stockout: false, last_sale_at: null,
    }))
    const result = await fetchMlWeeklySalesHistoryWithClient(
      { rpc: async () => ({ data: rows, error: null }) }, 'business', 26,
    )
    assert.ok(result.supported)
    assert.equal(result.buckets.length, 1500)
  })

  // The SQL has not been run; these only pin what it says.
  it('is written as one array, nets returns, fills empty weeks and checks the owner', () => {
    const sql = source('supabase/migrations/024_ml_weekly_sales_history_rpc.sql')
    assert.match(sql, /RETURNS jsonb/)
    assert.match(sql, /movement_type = 'return'/)
    assert.match(sql, /generate_series\(0, v_weeks - 1\)/)
    assert.match(sql, /SECURITY INVOKER/)
    assert.match(sql, /b\.owner_user_id = auth\.uid\(\)/)
    assert.equal(sql.match(/m\.business_id = p_business_id/g)?.length, 3)
  })
})

describe('RI-017 expense month', () => {
  const expense = (id: string, over: Partial<OperatingExpense>) =>
    ({
      id, nature: 'operating', expenseDate: '2026-12-05', isVoided: false, voidDate: null, amountPaise: 1000n,
      originalAccrualPaise: 1000n, voidAdjustmentPaise: 0n, outstandingPaise: 0n, isRecurring: false, ...over,
    }) as OperatingExpense
  const rows = [
    expense('nov-voided-in-jan', { expenseDate: '2026-11-10', isVoided: true, voidDate: '2027-01-03', voidAdjustmentPaise: -1000n }),
    expense('dec', {}),
    expense('nov', { expenseDate: '2026-11-20' }),
  ]
  const ids = (month: string) => operatingExpensesInPeriod(rows, month).map((row) => row.id)

  it('lists only that month’s entries', () => {
    assert.deepEqual(ids('2026-12'), ['dec'])
    assert.deepEqual(ids('2026-11'), ['nov-voided-in-jan', 'nov'])
  })

  it('lists the voided bill in a month that holds only the void', () => {
    assert.ok(operatingExpenseMonths(rows, '2026-12').includes('2027-01'))
    assert.deepEqual(ids('2027-01'), ['nov-voided-in-jan'])
  })

  it('totals the listed entries the same as all entries', () => {
    for (const month of ['2026-11', '2026-12', '2027-01']) {
      assert.equal(
        summarizeOperatingExpenses(operatingExpensesInPeriod(rows, month), month).monthOperatingAccrualPaise,
        summarizeOperatingExpenses(rows, month).monthOperatingAccrualPaise,
        month,
      )
    }
  })
})

describe('RI-020 profile fields', () => {
  it('accepts empty and well formed phone numbers', () => {
    for (const phone of ['', '  ', '9876543210', '+91 98765 43210', '(0141) 222-3333']) assert.equal(phoneError(phone), null, phone)
  })

  it('refuses malformed ones, and the save check agrees', () => {
    for (const phone of ['12abc', '------', '12345', '98+7654321', '1234567890123456']) {
      assert.ok(phoneError(phone), phone)
      assert.equal(validatePersonalProfileInput({ fullName: 'A', phone, organizationName: '' }).ok, false, phone)
    }
  })

  it('names the coordinate box that is wrong', () => {
    assert.deepEqual(coordinateFieldErrors('', ''), {})
    assert.deepEqual(coordinateFieldErrors('26.912434', '75.787271'), {})
    assert.deepEqual(Object.keys(coordinateFieldErrors('99', '75')), ['latitude'])
    assert.deepEqual(Object.keys(coordinateFieldErrors('26', 'abc')), ['longitude'])
    assert.deepEqual(Object.keys(coordinateFieldErrors('26', '')), ['longitude'])
  })
})

describe('RI-025 India days, whatever the device zone', () => {
  it('changes day at 18:30 UTC', () => {
    assert.equal(todayInIndia(new Date('2026-12-26T18:29:59Z')), '2026-12-26')
    assert.equal(todayInIndia(new Date('2026-12-26T18:30:00Z')), '2026-12-27')
    assert.equal(indiaDay('2026-12-31T18:30:00Z'), '2027-01-01')
    assert.match(formatIstDateTime('2026-12-26T18:30:00Z'), /27 Dec 2026, 12:00/)
  })

  it('searches a day from India midnight to India midnight', () => {
    assert.equal(dateInputToIsoTimestamp('2026-12-27', 0), '2026-12-26T18:30:00.000Z')
    assert.equal(dateInputToIsoTimestamp('2026-12-27', 1), '2026-12-27T18:30:00.000Z')
  })

  it('never formats a date in the device zone', () => {
    const files = readdirSync(new URL('../../src/', import.meta.url), { recursive: true, encoding: 'utf8' })
      .filter((name) => /\.tsx?$/.test(name))
    for (const name of files) {
      const text = source(`src/${name}`)
      for (const call of text.matchAll(/(toLocaleDateString|toLocaleTimeString|Intl\.DateTimeFormat)\(/g)) {
        assert.match(text.slice(call.index, call.index + 260), /timeZone/, `${name}: ${call[0]}`)
      }
    }
  })
})
