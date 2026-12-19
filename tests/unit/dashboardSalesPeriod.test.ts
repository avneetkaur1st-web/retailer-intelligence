// Unit tests for src/utils/dashboardSalesPeriod.ts
// Run with Node's built-in test runner:
//   node --test tests/unit/dashboardSalesPeriod.test.ts

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { checkRange, MAX_RANGE_DAYS } from '../../src/services/salesAnalyticsService.ts'
import type { PaymentMethod, PaymentMethodTotals } from '../../src/types/sales.ts'
import {
  allocatePercentTenths,
  calculateGrossMarginTenths,
  calculatePaymentMethodShares,
  calculatePercentTenths,
  DASHBOARD_SALES_PERIOD_OPTIONS,
  DEFAULT_DASHBOARD_SALES_PRESET,
  formatGrossMarginPercent,
  formatPercentTenths,
  getIstDateString,
  getPresetCalendarBounds,
  getPresetSalesRange,
  IST_UTC_OFFSET,
  MAX_CUSTOM_RANGE_DAYS,
  shiftIstCalendarDate,
  toIstDateString,
  validateCustomDateRange,
} from '../../src/utils/dashboardSalesPeriod.ts'

function makeByMethod(
  amounts: Partial<Record<PaymentMethod, { count?: number; totalPaise: bigint; paidPaise?: bigint }>>,
): Readonly<Record<PaymentMethod, PaymentMethodTotals>> {
  const methods: PaymentMethod[] = ['cash', 'upi', 'card', 'credit']
  const out = {} as Record<PaymentMethod, PaymentMethodTotals>
  for (const method of methods) {
    const entry = amounts[method]
    out[method] = {
      count: entry?.count ?? (entry && entry.totalPaise > 0n ? 1 : 0),
      totalPaise: entry?.totalPaise ?? 0n,
      paidPaise: entry?.paidPaise ?? (method === 'credit' ? 0n : entry?.totalPaise ?? 0n),
    }
  }
  return out
}

describe('dashboardSalesPeriod — defaults & metadata', () => {
  it('defaults to 30d and exposes Today, 7D, 30D, MTD and Custom presets', () => {
    assert.equal(DEFAULT_DASHBOARD_SALES_PRESET, '30d')
    assert.equal(MAX_CUSTOM_RANGE_DAYS, MAX_RANGE_DAYS)
    assert.equal(IST_UTC_OFFSET, '+05:30')
    assert.deepEqual(
      DASHBOARD_SALES_PERIOD_OPTIONS.map((opt) => [opt.value, opt.label]),
      [
        ['today', 'Today'],
        ['7d', '7D'],
        ['30d', '30D'],
        ['mtd', 'MTD'],
        ['custom', 'Custom'],
      ],
    )
  })
})

describe('dashboardSalesPeriod — IST timezone boundaries', () => {
  it('rolls IST calendar day at exactly 18:30:00.000Z regardless of host timezone', () => {
    const justBeforeIstMidnight = new Date('2026-12-17T18:29:59.999Z')
    const exactlyIstMidnight = new Date('2026-12-17T18:30:00.000Z')

    assert.equal(getIstDateString(justBeforeIstMidnight), '2026-12-17')
    assert.equal(getIstDateString(exactlyIstMidnight), '2026-12-18')
    assert.equal(getIstDateString(exactlyIstMidnight.getTime()), '2026-12-18')
  })

  it('handles year rollover and leap-day transitions across IST midnight', () => {
    const newYearsEveIstLate = new Date('2026-12-31T18:29:59.000Z')
    const newYearsDayIstMidnight = new Date('2026-12-31T18:30:00.000Z')
    assert.equal(getIstDateString(newYearsEveIstLate), '2026-12-31')
    assert.equal(getIstDateString(newYearsDayIstMidnight), '2027-01-01')

    const leapDayIstMidnight = new Date('2024-02-28T18:30:00.000Z')
    const marchFirstLeapIst = new Date('2024-02-29T18:30:00.000Z')
    assert.equal(getIstDateString(leapDayIstMidnight), '2024-02-29')
    assert.equal(getIstDateString(marchFirstLeapIst), '2024-03-01')
  })

  it('handles invalid Date / NaN safely', () => {
    assert.equal(toIstDateString(Number.NaN), null)
    assert.equal(toIstDateString(new Date('invalid')), null)
    assert.throws(() => getIstDateString(Number.NaN), RangeError)
  })
})

describe('dashboardSalesPeriod — preset range builders', () => {
  it('builds Today, 7D, 30D and MTD ranges in IST (+05:30) accepted by checkRange', () => {
    const istRef = '2026-12-18'

    const today = getPresetSalesRange('today', istRef)
    assert.deepEqual(today, {
      from: '2026-12-18T00:00:00+05:30',
      to: '2026-12-19T00:00:00+05:30',
    })
    assert.deepEqual(checkRange(today!), [])

    const sevenDays = getPresetSalesRange('7d', istRef)
    assert.deepEqual(sevenDays, {
      from: '2026-12-12T00:00:00+05:30',
      to: '2026-12-19T00:00:00+05:30',
    })
    assert.deepEqual(checkRange(sevenDays!), [])

    const thirtyDays = getPresetSalesRange('30d', istRef)
    assert.deepEqual(thirtyDays, {
      from: '2026-11-19T00:00:00+05:30',
      to: '2026-12-19T00:00:00+05:30',
    })
    assert.deepEqual(checkRange(thirtyDays!), [])

    const mtd = getPresetSalesRange('mtd', istRef)
    assert.deepEqual(mtd, {
      from: '2026-12-01T00:00:00+05:30',
      to: '2026-12-19T00:00:00+05:30',
    })
    assert.deepEqual(checkRange(mtd!), [])
  })

  it('handles MTD on the 1st of the month and 31st across year-end', () => {
    assert.deepEqual(getPresetSalesRange('mtd', '2026-01-01'), {
      from: '2026-01-01T00:00:00+05:30',
      to: '2026-01-02T00:00:00+05:30',
    })

    assert.deepEqual(getPresetSalesRange('mtd', '2026-12-31'), {
      from: '2026-12-01T00:00:00+05:30',
      to: '2027-01-01T00:00:00+05:30',
    })
  })

  it('crosses February, leap years, and year transitions accurately for 7D and 30D', () => {
    // Non-leap 2026: Feb has 28 days, 30 days ending 2026-03-10 starts 2026-02-09.
    assert.deepEqual(getPresetCalendarBounds('30d', '2026-03-10'), {
      fromDate: '2026-02-09',
      toDate: '2026-03-10',
    })
    assert.deepEqual(getPresetSalesRange('30d', '2026-03-10'), {
      from: '2026-02-09T00:00:00+05:30',
      to: '2026-03-11T00:00:00+05:30',
    })

    // Leap year 2024: Feb has 29 days, 30 days ending 2024-03-10 starts 2024-02-10.
    assert.deepEqual(getPresetCalendarBounds('30d', '2024-03-10'), {
      fromDate: '2024-02-10',
      toDate: '2024-03-10',
    })
    assert.deepEqual(getPresetSalesRange('mtd', '2024-02-29'), {
      from: '2024-02-01T00:00:00+05:30',
      to: '2024-03-01T00:00:00+05:30',
    })

    // Year transition: 7 days ending 2027-01-03 starts 2026-12-28.
    assert.deepEqual(getPresetSalesRange('7d', '2027-01-03'), {
      from: '2026-12-28T00:00:00+05:30',
      to: '2027-01-04T00:00:00+05:30',
    })
  })

  it('rejects impossible calendar dates in shiftIstCalendarDate and preset builders', () => {
    assert.equal(shiftIstCalendarDate('2026-02-29', 0), null)
    assert.equal(shiftIstCalendarDate('2024-02-29', 1), '2024-03-01')
    assert.equal(shiftIstCalendarDate('2026-03-01', -1), '2026-02-28')
    assert.equal(shiftIstCalendarDate('2024-03-01', -1), '2024-02-29')
    assert.equal(getPresetSalesRange('30d', '2026-02-29'), null)
  })
})

describe('dashboardSalesPeriod — custom date-range validation', () => {
  it('accepts valid single-day and multi-day IST custom ranges', () => {
    const singleDay = validateCustomDateRange('2026-12-18', '2026-12-18')
    assert.equal(singleDay.ok, true)
    if (singleDay.ok) {
      assert.equal(singleDay.days, 1)
      assert.deepEqual(singleDay.range, {
        from: '2026-12-18T00:00:00+05:30',
        to: '2026-12-19T00:00:00+05:30',
      })
    }

    const leapMonth = validateCustomDateRange(' 2024-02-01 ', ' 2024-02-29 ')
    assert.equal(leapMonth.ok, true)
    if (leapMonth.ok) {
      assert.equal(leapMonth.days, 29)
      assert.deepEqual(leapMonth.range, {
        from: '2024-02-01T00:00:00+05:30',
        to: '2024-03-01T00:00:00+05:30',
      })
    }
  })

  it('enforces the 366-day limit on both leap and non-leap years', () => {
    // Full leap year 2024 is 366 inclusive days: valid.
    const fullLeapYear = validateCustomDateRange('2024-01-01', '2024-12-31')
    assert.equal(fullLeapYear.ok, true)
    if (fullLeapYear.ok) assert.equal(fullLeapYear.days, 366)

    // Adding 2025-01-01 makes 367 days: rejected.
    const leapPlusOne = validateCustomDateRange('2024-01-01', '2025-01-01')
    assert.equal(leapPlusOne.ok, false)
    if (!leapPlusOne.ok) {
      assert.deepEqual(leapPlusOne.problems, ['range_too_long'])
      assert.match(leapPlusOne.message, /366/)
    }

    // Non-leap 2025-01-01 through 2026-01-01 is 366 inclusive days: valid.
    const nonLeap366 = validateCustomDateRange('2025-01-01', '2026-01-01')
    assert.equal(nonLeap366.ok, true)
    if (nonLeap366.ok) assert.equal(nonLeap366.days, 366)

    // Adding 2026-01-02 makes 367 days: rejected.
    const nonLeap367 = validateCustomDateRange('2025-01-01', '2026-01-02')
    assert.equal(nonLeap367.ok, false)
    if (!nonLeap367.ok) assert.deepEqual(nonLeap367.problems, ['range_too_long'])
  })

  it('rejects reversed, empty, and invalid calendar dates', () => {
    const reversed = validateCustomDateRange('2026-12-18', '2026-12-01')
    assert.equal(reversed.ok, false)
    if (!reversed.ok) assert.deepEqual(reversed.problems, ['empty_range'])

    const badLeap = validateCustomDateRange('2026-02-01', '2026-02-29')
    assert.equal(badLeap.ok, false)
    if (!badLeap.ok) assert.deepEqual(badLeap.problems, ['invalid_to'])

    const badMonthEnd = validateCustomDateRange('2026-04-31', '2026-05-05')
    assert.equal(badMonthEnd.ok, false)
    if (!badMonthEnd.ok) assert.deepEqual(badMonthEnd.problems, ['invalid_from'])

    const bothMissing = validateCustomDateRange('', 'invalid')
    assert.equal(bothMissing.ok, false)
    if (!bothMissing.ok) assert.deepEqual(bothMissing.problems, ['invalid_from', 'invalid_to'])
  })
})

describe('dashboardSalesPeriod — bigint gross margin & percentage formatting', () => {
  it('returns null and — when revenue is zero or non-positive', () => {
    assert.equal(calculateGrossMarginTenths(0n, 0n), null)
    assert.equal(calculateGrossMarginTenths(500n, 0n), null)
    assert.equal(calculateGrossMarginTenths(-500n, 0n), null)
    assert.equal(calculatePercentTenths(100n, -10n), null)
    assert.equal(formatGrossMarginPercent(0n, 0n), '—')
    assert.equal(formatPercentTenths(null), '—')
  })

  it('handles negative profit and avoids -0.0% formatting', () => {
    // -25.0% loss
    assert.equal(calculateGrossMarginTenths(-2_500n, 10_000n), -250n)
    assert.equal(formatGrossMarginPercent(-2_500n, 10_000n), '-25.0%')

    // -0.05% rounds half away from zero -> -0.1%
    assert.equal(calculateGrossMarginTenths(-5n, 10_000n), -1n)
    assert.equal(formatGrossMarginPercent(-5n, 10_000n), '-0.1%')

    // -0.04% rounds to 0.0%, never -0.0%
    assert.equal(calculateGrossMarginTenths(-4n, 10_000n), 0n)
    assert.equal(formatGrossMarginPercent(-4n, 10_000n), '0.0%')

    // 25.0% positive margin
    assert.equal(formatGrossMarginPercent(2_500n, 10_000n), '25.0%')
  })

  it('preserves exact bigint precision far beyond Number.MAX_SAFE_INTEGER', () => {
    const revenue = 900_000_000_000_000_000_003n // ~9e20 paise
    const profit = 300_000_000_000_000_000_001n  // exact 1/3

    assert.equal(calculateGrossMarginTenths(profit, revenue), 333n)
    assert.equal(formatGrossMarginPercent(profit, revenue), '33.3%')

    const halfPlusOne = 450_000_000_000_000_000_002n
    const totalEven = 900_000_000_000_000_000_004n // exact 50.0%
    assert.equal(calculateGrossMarginTenths(halfPlusOne, totalEven), 500n)
    assert.equal(formatGrossMarginPercent(halfPlusOne, totalEven), '50.0%')
  })
})

describe('dashboardSalesPeriod — payment shares without rounding errors', () => {
  it('allocates thirds without sum drift while keeping zero buckets at 0.0%', () => {
    const shares = calculatePaymentMethodShares({
      revenuePaise: 300n,
      byMethod: makeByMethod({
        cash: { totalPaise: 100n },
        upi: { totalPaise: 100n },
        card: { totalPaise: 100n },
        credit: { totalPaise: 0n },
      }),
    })

    const totalTenths = shares.reduce((acc, row) => acc + (row.shareTenths ?? 0n), 0n)
    assert.equal(totalTenths, 1000n) // Exact 100.0%
    assert.deepEqual(
      shares.map((s) => [s.method, s.shareLabel]),
      [
        ['cash', '33.4%'],
        ['upi', '33.3%'],
        ['card', '33.3%'],
        ['credit', '0.0%'],
      ],
    )
  })

  it('allocates largest remainder accurately for uneven amounts and large bigints', () => {
    const total = 1_000_000_000_000_000_000n
    const shares = calculatePaymentMethodShares({
      revenuePaise: total,
      byMethod: makeByMethod({
        cash: { totalPaise: 199_000_000_000_000_000n },
        upi: { totalPaise: 200_000_000_000_000_000n },
        card: { totalPaise: 201_000_000_000_000_000n },
        credit: { totalPaise: 400_000_000_000_000_000n, paidPaise: 0n },
      }),
    })

    assert.equal(
      shares.reduce((acc, row) => acc + (row.shareTenths ?? 0n), 0n),
      1000n,
    )
    assert.deepEqual(
      shares.map((s) => [s.method, s.shareLabel]),
      [
        ['cash', '19.9%'],
        ['upi', '20.0%'],
        ['card', '20.1%'],
        ['credit', '40.0%'],
      ],
    )

    // Repeat with non-round remainders exceeding Number.MAX_SAFE_INTEGER
    const hugeTotal = 600_000_000_000_000_000_000n
    const hugeShares = allocatePercentTenths(
      [
        199_000_000_000_000_000_000n,
        200_000_000_000_000_000_000n,
        201_000_000_000_000_000_000n,
        0n,
      ],
      hugeTotal,
    )
    assert.deepEqual(hugeShares, [332n, 333n, 335n, 0n])
  })

  it('returns null / — shares when total revenue is zero', () => {
    const shares = calculatePaymentMethodShares({
      revenuePaise: 0n,
      byMethod: makeByMethod({}),
    })
    assert.deepEqual(
      shares.map((s) => [s.method, s.shareTenths, s.shareLabel]),
      [
        ['cash', null, '—'],
        ['upi', null, '—'],
        ['card', null, '—'],
        ['credit', null, '—'],
      ],
    )
  })
})
