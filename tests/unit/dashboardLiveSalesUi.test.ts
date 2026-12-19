// Unit tests for src/components/dashboard/dashboardLiveSalesHelpers.ts
// Run with Node's built-in test runner:
//   node --test tests/unit/dashboardLiveSalesUi.test.ts

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  buildPaymentBreakdownRows,
  buildPaymentStatusRows,
  buildSalesKpiModels,
  formatAnalyticsPeriodLabel,
  formatAsOfTimestamp,
  normalizeDashboardBusinessId,
  resolveSalesAnalyticsDisplayState,
} from '../../src/components/dashboard/dashboardLiveSalesHelpers.ts'
import type { SalesAnalyticsSnapshot } from '../../src/hooks/useSalesAnalytics.ts'
import type { SalesAnalyticsSummary, SalesRange } from '../../src/services/salesAnalyticsService.ts'

const BUSINESS_A = 'b0b0b0b0-0000-4000-8000-000000000001'
const BUSINESS_B = 'b0b0b0b0-0000-4000-8000-000000000002'

const RANGE_30D: SalesRange = {
  from: '2026-11-19T00:00:00+05:30',
  to: '2026-12-19T00:00:00+05:30',
}

const RANGE_7D: SalesRange = {
  from: '2026-12-12T00:00:00+05:30',
  to: '2026-12-19T00:00:00+05:30',
}

const SAMPLE_SUMMARY: SalesAnalyticsSummary = {
  saleCount: 3,
  revenuePaise: 30_000n,
  collectedPaise: 20_000n,
  unpaidKhataPaise: 10_000n,
  costPaise: 22_500n,
  grossProfitPaise: 7_500n,
  averageSalePaise: 10_000n,
  byMethod: {
    cash: { count: 1, totalPaise: 12_000n, paidPaise: 12_000n },
    upi: { count: 1, totalPaise: 8_000n, paidPaise: 8_000n },
    card: { count: 0, totalPaise: 0n, paidPaise: 0n },
    credit: { count: 1, totalPaise: 10_000n, paidPaise: 0n },
  },
  byStatus: {
    paid: { count: 2, totalPaise: 20_000n, paidPaise: 20_000n },
    unpaid: { count: 1, totalPaise: 10_000n, paidPaise: 0n },
  },
}

function makeSnapshot(overrides: Partial<SalesAnalyticsSnapshot>): SalesAnalyticsSnapshot {
  return {
    status: 'loaded',
    businessId: BUSINESS_A,
    range: RANGE_30D,
    rangeProblems: [],
    summary: SAMPLE_SUMMARY,
    asOf: '2026-12-18T08:00:00.000Z',
    incompleteReason: null,
    loadedCount: 3,
    message: null,
    ...overrides,
  }
}

describe('dashboardLiveSalesHelpers — state resolution & stale suppression', () => {
  it('handles all seven SalesAnalyticsStatus states and exposes totals strictly on loaded', () => {
    const loaded = resolveSalesAnalyticsDisplayState({
      businessId: BUSINESS_A.toUpperCase(), // Tests case-insensitive UUID match
      expectedRange: RANGE_30D,
      customRangeError: null,
      snapshot: makeSnapshot({ status: 'loaded' }),
    })
    assert.equal(loaded.status, 'loaded')
    assert.equal(loaded.summary, SAMPLE_SUMMARY)
    assert.equal(loaded.asOf, '2026-12-18T08:00:00.000Z')
    assert.equal(loaded.canRetry, true)

    const empty = resolveSalesAnalyticsDisplayState({
      businessId: BUSINESS_A,
      expectedRange: RANGE_30D,
      customRangeError: null,
      snapshot: makeSnapshot({
        status: 'empty',
        summary: { ...SAMPLE_SUMMARY, saleCount: 0, revenuePaise: 0n },
        loadedCount: 0,
      }),
    })
    assert.equal(empty.status, 'empty')
    assert.equal(empty.summary, null)
    assert.equal(empty.canRetry, true)

    const loading = resolveSalesAnalyticsDisplayState({
      businessId: BUSINESS_A,
      expectedRange: RANGE_30D,
      customRangeError: null,
      snapshot: makeSnapshot({ status: 'loading', summary: null, asOf: null }),
    })
    assert.equal(loading.status, 'loading')
    assert.equal(loading.summary, null)
    assert.equal(loading.canRetry, false)

    const unavailable = resolveSalesAnalyticsDisplayState({
      businessId: BUSINESS_A,
      expectedRange: RANGE_30D,
      customRangeError: null,
      snapshot: makeSnapshot({
        status: 'unavailable',
        summary: null,
        asOf: null,
        message: 'Sales cannot be loaded because the connection is not configured.',
      }),
    })
    assert.equal(unavailable.status, 'unavailable')
    assert.equal(unavailable.summary, null)
    assert.equal(unavailable.canRetry, false)

    const invalid = resolveSalesAnalyticsDisplayState({
      businessId: BUSINESS_A,
      expectedRange: RANGE_30D,
      customRangeError: null,
      snapshot: makeSnapshot({
        status: 'invalid_range',
        rangeProblems: ['range_too_long'],
        summary: null,
        asOf: null,
        message: 'Choose a valid period.',
      }),
    })
    assert.equal(invalid.status, 'invalid_range')
    assert.equal(invalid.summary, null)
    assert.equal(invalid.canRetry, false)

    const incomplete = resolveSalesAnalyticsDisplayState({
      businessId: BUSINESS_A,
      expectedRange: RANGE_30D,
      customRangeError: null,
      snapshot: makeSnapshot({
        status: 'incomplete',
        incompleteReason: 'row_cap_exceeded',
        loadedCount: 10_000,
        summary: SAMPLE_SUMMARY, // Even if somehow present, must stay hidden!
        asOf: null,
        message: 'Too many sales in range.',
      }),
    })
    assert.equal(incomplete.status, 'incomplete')
    assert.equal(incomplete.summary, null)
    assert.equal(incomplete.canRetry, true)
    assert.match(incomplete.message, /Partial totals are hidden/)

    const error = resolveSalesAnalyticsDisplayState({
      businessId: BUSINESS_A,
      expectedRange: RANGE_30D,
      customRangeError: null,
      snapshot: makeSnapshot({
        status: 'error',
        summary: SAMPLE_SUMMARY,
        asOf: null,
        message: 'Sales summary unavailable right now.',
      }),
    })
    assert.equal(error.status, 'error')
    assert.equal(error.summary, null)
    assert.equal(error.canRetry, true)
  })

  it('hides stale summary immediately on business switch or missing business', () => {
    const staleBusiness = resolveSalesAnalyticsDisplayState({
      businessId: BUSINESS_B,
      expectedRange: RANGE_30D,
      customRangeError: null,
      snapshot: makeSnapshot({ status: 'loaded', businessId: BUSINESS_A }),
    })
    assert.equal(staleBusiness.status, 'loading')
    assert.equal(staleBusiness.summary, null)
    assert.equal(staleBusiness.asOf, null)

    const noBusiness = resolveSalesAnalyticsDisplayState({
      businessId: null,
      expectedRange: RANGE_30D,
      customRangeError: null,
      snapshot: makeSnapshot({ status: 'loaded', businessId: BUSINESS_A }),
    })
    assert.equal(noBusiness.status, 'unavailable')
    assert.equal(noBusiness.summary, null)
    assert.equal(normalizeDashboardBusinessId('not-a-uuid'), null)
  })

  it('hides stale summary immediately when period changes or custom range is invalid', () => {
    const periodMismatch = resolveSalesAnalyticsDisplayState({
      businessId: BUSINESS_A,
      expectedRange: RANGE_7D,
      customRangeError: null,
      snapshot: makeSnapshot({ status: 'loaded', range: RANGE_30D }),
    })
    assert.equal(periodMismatch.status, 'loading')
    assert.equal(periodMismatch.summary, null)
    assert.equal(periodMismatch.asOf, null)

    const customError = resolveSalesAnalyticsDisplayState({
      businessId: BUSINESS_A,
      expectedRange: null,
      customRangeError: 'Choose a custom range of at most 366 days.',
      snapshot: makeSnapshot({ status: 'loaded', range: RANGE_30D }),
    })
    assert.equal(customError.status, 'invalid_range')
    assert.equal(customError.summary, null)
    assert.equal(customError.message, 'Choose a custom range of at most 366 days.')
  })
})

describe('dashboardLiveSalesHelpers — KPIs, Khata isolation, and breakdowns', () => {
  it('builds the four verified KPI cards keeping unpaid Khata excluded from collected total', () => {
    const kpis = buildSalesKpiModels(SAMPLE_SUMMARY)
    assert.deepEqual(
      kpis.map((k) => [k.id, k.label, k.value, k.delta, k.valueTone]),
      [
        ['revenue', 'Billed Sales Revenue', '₹300', '3 sales • Avg ₹100', 'default'],
        ['collected', 'Collected Cash & Digital', '₹200', '66.7% of billed', 'default'],
        ['khata', 'Unpaid Credit (Khata)', '₹100', '1 bill due', 'warning'],
        ['profit', 'Verified Gross Profit', '₹75', 'Margin 25.0% • Cost ₹225', 'default'],
      ],
    )
  })

  it('highlights negative gross profit cleanly with error tones', () => {
    const lossKpis = buildSalesKpiModels({
      ...SAMPLE_SUMMARY,
      revenuePaise: 10_000n,
      costPaise: 12_500n,
      grossProfitPaise: -2_500n,
    })
    const profit = lossKpis.find((k) => k.id === 'profit')!
    assert.equal(profit.value, '-₹25')
    assert.equal(profit.valueTone, 'error')
    assert.equal(profit.deltaTone, 'error')
    assert.match(profit.delta, /Margin -25\.0%/)
  })

  it('builds exact payment-method and payment-status breakdowns', () => {
    const methods = buildPaymentBreakdownRows(SAMPLE_SUMMARY)
    assert.deepEqual(
      methods.map((m) => [m.method, m.label, m.totalFormatted, m.paidFormatted, m.shareLabel, m.isCredit]),
      [
        ['cash', 'Cash', '₹120', '₹120', '40.0%', false],
        ['upi', 'UPI', '₹80', '₹80', '26.7%', false],
        ['card', 'Card', '₹0', '₹0', '0.0%', false],
        ['credit', 'Credit (Khata)', '₹100', '₹0', '33.3%', true],
      ],
    )

    const statuses = buildPaymentStatusRows(SAMPLE_SUMMARY)
    assert.deepEqual(
      statuses.map((s) => [s.status, s.billedFormatted, s.secondaryLabel, s.secondaryFormatted, s.shareLabel]),
      [
        ['paid', '₹200', 'Collected', '₹200', '66.7%'],
        ['unpaid', '₹100', 'Outstanding', '₹100', '33.3%'],
      ],
    )
  })

  it('formats explicit IST reporting period labels and asOf timestamps', () => {
    const todayLabel = formatAnalyticsPeriodLabel('today', {
      fromDate: '2026-12-18',
      toDate: '2026-12-18',
    })
    assert.match(todayLabel, /^Today • 18 Dec 2026 \(IST\)$/)

    const customLabel = formatAnalyticsPeriodLabel(
      'custom',
      { fromDate: '2026-11-19', toDate: '2026-12-18' },
      30,
    )
    assert.match(customLabel, /Custom • 19 Nov 2026 – 18 Dec 2026 \(30 days, IST\)/)

    const invalidCustomLabel = formatAnalyticsPeriodLabel('custom', null)
    assert.match(invalidCustomLabel, /Choose valid IST dates/)

    assert.equal(formatAsOfTimestamp(null), null)
    const asOf = formatAsOfTimestamp('2026-12-18T08:00:00.000Z')
    assert.ok(asOf !== null && asOf.endsWith('IST') && asOf.includes('18 Dec 2026'))
  })
})
