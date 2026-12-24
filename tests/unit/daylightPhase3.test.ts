import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  buildHourlyDial,
  formatHour,
  groupSalesByDay,
  groupSalesByHour,
} from '../../src/components/dashboard/dashboardCharts.ts'
import { filterByCategory, listCategories } from '../../src/components/pos/posCategories.ts'
import type { PaymentMethod, SaleRecord } from '../../src/types/sales.ts'

let next = 0
/** `ist` is an Indian date and time, such as '2026-12-23T09:30'. */
function sale(ist: string, totalPaise: bigint, method: PaymentMethod = 'cash'): SaleRecord {
  next += 1
  const unpaid = method === 'credit'
  return {
    id: `5a1e0000-0000-4000-8000-${String(next).padStart(12, '0')}`,
    businessId: 'b0b0b0b0-0000-4000-8000-000000000001',
    invoiceSeq: next,
    invoiceNumber: `INV-${String(next).padStart(6, '0')}`,
    idempotencyKey: `5a1e0000-0000-4000-9000-${String(next).padStart(12, '0')}`,
    paymentMethod: method,
    paymentStatus: unpaid ? 'unpaid' : 'paid',
    totalPaise,
    amountPaidPaise: unpaid ? 0n : totalPaise,
    totalCostPaise: 0n,
    lineCount: 1,
    customerName: unpaid ? 'Test' : null,
    customerPhone: null,
    note: null,
    createdBy: null,
    createdAt: new Date(`${ist}:00+05:30`).toISOString(),
  }
}

const sum = (rows: readonly { totalPaise: bigint }[]) =>
  rows.reduce((total, row) => total + row.totalPaise, 0n)

describe('dashboard: sales by hour', () => {
  it('uses Indian time and keeps exact totals', () => {
    const sales = [
      sale('2026-12-23T00:00', 1n),
      sale('2026-12-23T09:59', 100n),
      sale('2026-12-22T09:00', 250n),
      sale('2026-12-23T23:59', 7n),
    ]
    const hours = groupSalesByHour(sales)
    assert.equal(hours.length, 24)
    assert.deepEqual(hours[0], { count: 1, totalPaise: 1n })
    assert.deepEqual(hours[9], { count: 2, totalPaise: 350n })
    assert.deepEqual(hours[23], { count: 1, totalPaise: 7n })
    assert.equal(sum(hours), sum(sales))
  })

  it('shows 9 am to 9 pm like a clock when every sale fits', () => {
    const dial = buildHourlyDial(
      groupSalesByHour([sale('2026-12-23T09:00', 500n), sale('2026-12-23T20:59', 900n)]),
    )
    assert.deepEqual([dial.firstHour, dial.endHour, dial.bestHour], [9, 21, 20])
    assert.equal(dial.points.length, 12)
    assert.equal(dial.points[9].value, 500)
    assert.equal(dial.points[8].value, 900)
    assert.match(dial.points[9].title ?? '', /^9 am to 10 am: ₹5, 1 bill$/)
  })

  it('never leaves out a sale, whatever the hour', () => {
    for (let first = 0; first < 24; first += 1) {
      for (let last = first; last < 24; last += 1) {
        const at = (hour: number) => `2026-12-23T${String(hour).padStart(2, '0')}:15`
        const dial = buildHourlyDial(groupSalesByHour([sale(at(first), 3n), sale(at(last), 4n)]))
        assert.equal(dial.points.reduce((total, point) => total + point.value, 0), 7)
      }
    }
  })

  it('has no busiest hour without sales', () => {
    const dial = buildHourlyDial(groupSalesByHour([]))
    assert.equal(dial.bestHour, null)
    assert.ok(dial.points.every((point) => point.value === 0))
  })

  it('writes hours the everyday way', () => {
    assert.deepEqual([0, 9, 12, 13, 24].map(formatHour), ['12 am', '9 am', '12 pm', '1 pm', '12 am'])
  })
})

describe('dashboard: sales by day', () => {
  it('fills quiet days, ends today and ignores older sales', () => {
    const days = groupSalesByDay(
      [
        sale('2026-12-23T00:05', 10n),
        sale('2026-12-21T23:55', 20n),
        sale('2026-12-01T12:00', 99n),
      ],
      '2026-12-23',
      3,
    )
    assert.deepEqual(days, [
      { date: '2026-12-21', count: 1, totalPaise: 20n },
      { date: '2026-12-22', count: 0, totalPaise: 0n },
      { date: '2026-12-23', count: 1, totalPaise: 10n },
    ])
  })
})

describe('POS categories', () => {
  const products = [
    { name: 'a', category: 'Rice ' },
    { name: 'b', category: 'Bread' },
    { name: 'c', category: null },
    { name: 'd', category: ' ' },
    { name: 'e', category: 'Rice' },
  ]

  it('lists real categories once, A to Z', () => {
    assert.deepEqual(listCategories(products), ['Bread', 'Rice'])
  })

  it('filters by category, and shows everything when none is chosen', () => {
    assert.deepEqual(filterByCategory(products, 'Rice').map((p) => p.name), ['a', 'e'])
    assert.equal(filterByCategory(products, null).length, 5)
  })
})
