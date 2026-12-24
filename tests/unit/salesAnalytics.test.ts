// Unit tests for src/services/salesAnalyticsService.ts and
// src/hooks/useSalesAnalytics.ts.
// Run with Node's built-in test runner (no extra dependencies):
//   node --test tests/unit/

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import {
  ANALYTICS_MESSAGES,
  checkRange,
  dayRange,
  loadSalesAnalytics,
  summarizeSales,
  type SalesAnalyticsClient,
  type SalesRange,
} from '../../src/services/salesAnalyticsService.ts'
import {
  createSalesAnalyticsController,
  useSalesAnalytics,
  type UseSalesAnalyticsResult,
} from '../../src/hooks/useSalesAnalytics.ts'
import type { SalesHistoryQuery } from '../../src/hooks/useSalesHistory.ts'
import type { SaleRecord } from '../../src/types/sales.ts'

const BUSINESS = 'b0b0b0b0-0000-4000-8000-000000000001'
const OTHER_BUSINESS = 'b0b0b0b0-0000-4000-8000-000000000002'
const OWNER = '0e0e0e0e-0000-4000-8000-000000000001'
const DEC: SalesRange = { from: '2026-12-01T00:00:00+05:30', to: '2027-01-01T00:00:00+05:30' }
const NOV: SalesRange = { from: '2026-11-01T00:00:00+05:30', to: '2026-12-01T00:00:00+05:30' }

// ---------------------------------------------------------------------------
// Mock client: list queries and head/count queries
// ---------------------------------------------------------------------------

type Op = readonly [string, ...unknown[]]
type Reply = { data: unknown; error: unknown; count?: number | null; status?: number } | Error | Promise<{ data: unknown; error: unknown; count?: number | null }>

class MockClient {
  readonly queries: Array<{ kind: 'count' | 'list'; ops: Op[] }> = []
  readonly writes: string[] = []
  readonly countReplies: Reply[] = []
  readonly listReplies: Reply[] = []

  from(table: string) {
    assert.equal(table, 'sales')
    const write = (kind: string) => () => {
      this.writes.push(`${table}.${kind}`)
      throw new Error('writes are not allowed')
    }
    return {
      select: (columns: string, options?: { count: string; head: boolean }) => {
        const kind = options?.head ? ('count' as const) : ('list' as const)
        if (kind === 'count') assert.deepEqual(options, { count: 'exact', head: true })
        const call = { kind, ops: [['select', columns] as Op] }
        this.queries.push(call)
        const queue = kind === 'count' ? this.countReplies : this.listReplies
        const record =
          (name: string) =>
          (...args: unknown[]) => {
            call.ops.push([name, ...args])
            return builder
          }
        const builder: SalesHistoryQuery = {
          eq: record('eq'),
          gte: record('gte'),
          lt: record('lt'),
          ilike: record('ilike'),
          or: record('or'),
          order: record('order'),
          limit: record('limit'),
          then: (onFulfilled, onRejected) => {
            const reply = queue.shift()
            const promise =
              reply === undefined
                ? Promise.reject(new Error(`unexpected ${kind} query`))
                : reply instanceof Error
                  ? Promise.reject(reply)
                  : Promise.resolve(reply)
            return promise.then(onFulfilled as never, onRejected)
          },
        }
        return builder
      },
      insert: write('insert'),
      update: write('update'),
      upsert: write('upsert'),
      delete: write('delete'),
    }
  }

  asClient(): SalesAnalyticsClient {
    return this as unknown as SalesAnalyticsClient
  }
}

const eqs = (ops: Op[]) => Object.fromEntries(ops.filter((op) => op[0] === 'eq').map((op) => [op[1], op[2]]))
const count = (n: number) => ({ data: null, error: null, count: n, status: 200 })
const list = (rows: unknown[]) => ({ data: rows, error: null, status: 200 })
const failed = { data: null, error: { code: '42501', message: 'permission denied for table sales' }, status: 403 }

// ---------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------

const id = (n: number) => `5a1e0000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const at = (day: number, second = 0) => `2026-12-${String(day).padStart(2, '0')}T10:00:${String(second).padStart(2, '0')}.000000+00:00`

function row(n: number, createdAt: string, method: 'cash' | 'upi' | 'card' | 'credit', total: string, cost: string, overrides: Record<string, unknown> = {}) {
  const credit = method === 'credit'
  return {
    id: id(n),
    business_id: BUSINESS,
    invoice_seq: n,
    invoice_number: `INV-${String(n).padStart(6, '0')}`,
    idempotency_key: `cccccccc-0000-4000-8000-${n.toString(16).padStart(12, '0')}`,
    status: 'completed',
    payment_method: method,
    payment_status: credit ? 'unpaid' : 'paid',
    total_amount: total,
    amount_paid: credit ? '0.00' : total,
    total_cost: cost,
    line_count: 1,
    customer_name: credit ? 'Ramesh' : null,
    customer_phone: null,
    note: null,
    created_by: OWNER,
    created_at: createdAt,
    ...overrides,
  }
}

/** Newest first. Revenue 0.10 + 0.20 + 1000.05 + 250.00 + 99999999999.99 */
function monthRows() {
  return [
    row(5, at(20), 'credit', '250.00', '200.00'),
    row(4, at(15, 2), 'card', '99999999999.99', '88888888888.88'),
    row(3, at(15, 1), 'upi', '1000.05', '700.01'),
    row(2, at(15, 1), 'cash', '0.20', '0.15'),
    row(1, at(1), 'cash', '0.10', '0.30'),
  ]
}

function queueMonth(mock: MockClient, rows = monthRows()) {
  mock.countReplies.push(count(rows.length), count(rows.length))
  mock.listReplies.push(list(rows))
}

async function settle(rounds = 10): Promise<void> {
  for (let i = 0; i < rounds; i += 1) await new Promise<void>((resolve) => setTimeout(resolve, 0))
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

const NOW = () => '2026-12-31T12:00:00.000Z'

// ---------------------------------------------------------------------------

describe('summarizeSales: exact totals', () => {
  it('separates revenue, collections and unpaid Khata; breaks down by method and status', async () => {
    const mock = new MockClient()
    queueMonth(mock)
    const result = await loadSalesAnalytics(mock.asClient(), BUSINESS, DEC, { now: NOW })
    assert.equal(result.status, 'complete')
    if (result.status !== 'complete') return
    const s = result.summary
    assert.equal(s.saleCount, 5)
    // 10 + 20 + 100005 + 25000 + 9999999999999 paise
    assert.equal(s.revenuePaise, 10_000_000_125_034n)
    assert.equal(s.collectedPaise, 10_000_000_100_034n, 'Khata 250.00 not collected')
    assert.equal(s.unpaidKhataPaise, 25_000n)
    assert.equal(s.costPaise, 8_888_888_978_934n) // 30 + 15 + 70001 + 20000 + 8888888888888
    assert.equal(s.grossProfitPaise, s.revenuePaise - s.costPaise)
    assert.equal(s.grossProfitPaise, 1_111_111_146_100n)
    assert.deepEqual(s.byMethod, {
      cash: { count: 2, totalPaise: 30n, paidPaise: 30n },
      upi: { count: 1, totalPaise: 100_005n, paidPaise: 100_005n },
      card: { count: 1, totalPaise: 9_999_999_999_999n, paidPaise: 9_999_999_999_999n },
      credit: { count: 1, totalPaise: 25_000n, paidPaise: 0n },
    })
    assert.deepEqual(s.byStatus, {
      paid: { count: 4, totalPaise: 10_000_000_100_034n, paidPaise: 10_000_000_100_034n },
      unpaid: { count: 1, totalPaise: 25_000n, paidPaise: 0n },
    })
    assert.equal(result.asOf, NOW())
  })

  it('adds 0.10 + 0.20 to exactly 0.30 (no floating point)', () => {
    const sale = (paise: bigint): SaleRecord => ({
      id: id(1),
      businessId: BUSINESS,
      invoiceSeq: 1,
      invoiceNumber: 'INV-000001',
      idempotencyKey: id(9),
      paymentMethod: 'cash',
      paymentStatus: 'paid',
      totalPaise: paise,
      amountPaidPaise: paise,
      totalCostPaise: 0n,
      lineCount: 1,
      customerName: null,
      customerPhone: null,
      note: null,
      createdBy: null,
      createdAt: at(1),
    })
    const s = summarizeSales([sale(10n), sale(20n)])
    assert.equal(s.revenuePaise, 30n)
    assert.equal(s.averageSalePaise, 15n)
    assert.equal(summarizeSales([sale(1n), sale(2n)]).averageSalePaise, 2n, '1.5 paise rounds half up')
    assert.equal(summarizeSales([sale(1n), sale(1n), sale(2n)]).averageSalePaise, 1n, '1.33 rounds down')
  })

  it('no sales: zero totals and no average', () => {
    const s = summarizeSales([])
    assert.equal(s.saleCount, 0)
    assert.equal(s.averageSalePaise, null)
    assert.deepEqual([s.revenuePaise, s.collectedPaise, s.unpaidKhataPaise, s.costPaise, s.grossProfitPaise], [0n, 0n, 0n, 0n, 0n])
  })

  it('a sale below cost shows as negative gross profit', async () => {
    const mock = new MockClient()
    queueMonth(mock, [row(1, at(1), 'cash', '0.10', '0.30')])
    const result = await loadSalesAnalytics(mock.asClient(), BUSINESS, DEC)
    assert.ok(result.status === 'complete')
    assert.equal(result.summary.grossProfitPaise, -20n)
  })

  it('Khata settles nothing: every credit sale is unpaid revenue, never collected', async () => {
    const mock = new MockClient()
    queueMonth(mock, [row(2, at(3), 'credit', '10.00', '5.00'), row(1, at(2), 'credit', '20.00', '15.00')])
    const result = await loadSalesAnalytics(mock.asClient(), BUSINESS, DEC)
    assert.ok(result.status === 'complete')
    assert.equal(result.summary.revenuePaise, 3000n)
    assert.equal(result.summary.collectedPaise, 0n)
    assert.equal(result.summary.unpaidKhataPaise, 3000n)
    assert.equal(result.summary.grossProfitPaise, 1000n)
  })
})

describe('queries', () => {
  it('every query filters by business and the [from, to) period; reads only', async () => {
    const mock = new MockClient()
    queueMonth(mock)
    await loadSalesAnalytics(mock.asClient(), BUSINESS.toUpperCase(), DEC)
    assert.deepEqual(mock.queries.map((q) => q.kind), ['count', 'list', 'count'])
    for (const q of mock.queries) {
      assert.deepEqual(eqs(q.ops), { business_id: BUSINESS })
      assert.deepEqual(q.ops.find((op) => op[0] === 'gte'), ['gte', 'created_at', DEC.from])
      assert.deepEqual(q.ops.find((op) => op[0] === 'lt'), ['lt', 'created_at', DEC.to])
    }
    assert.deepEqual(mock.writes, [])
  })

  it('pages through the whole period with the keyset cursor', async () => {
    const mock = new MockClient()
    const rows = monthRows()
    mock.countReplies.push(count(5), count(5))
    mock.listReplies.push(list(rows.slice(0, 3)), list(rows.slice(2, 5)), list(rows.slice(4)))
    const result = await loadSalesAnalytics(mock.asClient(), BUSINESS, DEC, { pageSize: 2 })
    assert.ok(result.status === 'complete')
    assert.equal(result.summary.saleCount, 5)
    const ors = mock.queries.filter((q) => q.kind === 'list').map((q) => q.ops.find((op) => op[0] === 'or')?.[1] ?? null)
    assert.deepEqual(ors, [
      null,
      `created_at.lt."${at(15, 2)}",and(created_at.eq."${at(15, 2)}",id.lt.${id(4)})`,
      `created_at.lt."${at(15, 1)}",and(created_at.eq."${at(15, 1)}",id.lt.${id(2)})`,
    ])
  })

  it('date boundaries: a sale exactly at `to` or before `from` is outside the period', async () => {
    const boundaryTo = row(9, '2026-12-31T18:30:00.000000+00:00', 'cash', '1.00', '0.50')
    const mock = new MockClient()
    mock.countReplies.push(count(1))
    mock.listReplies.push(list([boundaryTo]))
    const result = await loadSalesAnalytics(mock.asClient(), BUSINESS, DEC)
    assert.ok(result.status === 'incomplete' && result.reason === 'page_error', 'a row at the exclusive end is rejected')

    const atFrom = row(8, '2026-11-30T18:30:00.000000+00:00', 'cash', '1.00', '0.50')
    const lastMicro = row(7, '2026-12-31T18:29:59.999999+00:00', 'cash', '2.00', '0.50')
    const ok = new MockClient()
    queueMonth(ok, [lastMicro, atFrom])
    const included = await loadSalesAnalytics(ok.asClient(), BUSINESS, DEC)
    assert.ok(included.status === 'complete', 'the inclusive start and the last microsecond are inside')
    assert.equal(included.summary.revenuePaise, 300n)

    const before = row(6, '2026-11-30T18:29:59.999999+00:00', 'cash', '1.00', '0.50')
    const outside = new MockClient()
    outside.countReplies.push(count(1))
    outside.listReplies.push(list([before]))
    const rejected = await loadSalesAnalytics(outside.asClient(), BUSINESS, DEC)
    assert.ok(rejected.status === 'incomplete')
  })

  it('dayRange builds calendar periods in a fixed offset with integer date maths', () => {
    assert.deepEqual(dayRange('2026-12-01', 31, '+05:30'), DEC)
    assert.deepEqual(dayRange('2028-02-28', 2, '+05:30'), { from: '2028-02-28T00:00:00+05:30', to: '2028-03-01T00:00:00+05:30' })
    assert.deepEqual(dayRange('2026-12-18', 1, '+00:00'), { from: '2026-12-18T00:00:00+00:00', to: '2026-12-19T00:00:00+00:00' })
    for (const args of [['2026-02-30', 1, '+05:30'], ['2026-12-01', 0, '+05:30'], ['2026-12-01', 367, '+05:30'], ['2026-12-01', 1, 'IST']] as const) {
      assert.equal(dayRange(args[0], args[1], args[2]), null)
    }
  })

  it('invalid or over-long periods are refused before any query', async () => {
    assert.deepEqual(checkRange({ from: 'x', to: DEC.to }), ['invalid_from'])
    assert.deepEqual(checkRange({ from: DEC.to, to: DEC.from }), ['empty_range'])
    assert.deepEqual(checkRange({ from: '2025-01-01T00:00:00Z', to: '2026-01-03T00:00:00Z' }), ['range_too_long'])
    assert.deepEqual(checkRange({ from: '2024-01-01T00:00:00Z', to: '2025-01-01T00:00:00Z' }), [], '366 days allowed')
    const mock = new MockClient()
    const result = await loadSalesAnalytics(mock.asClient(), BUSINESS, { from: DEC.to, to: DEC.from })
    assert.ok(result.status === 'failed' && result.reason === 'invalid_argument')
    assert.equal(mock.queries.length, 0)
    assert.ok((await loadSalesAnalytics(null, BUSINESS, DEC)).status === 'failed')
  })
})

describe('incomplete and failed reads carry no totals', () => {
  it('count query error or bad count: failed', async () => {
    for (const reply of [failed, new Error('offline'), count(-1), { data: null, error: null, count: null }]) {
      const mock = new MockClient()
      mock.countReplies.push(reply)
      const result = await loadSalesAnalytics(mock.asClient(), BUSINESS, DEC)
      assert.ok(result.status === 'failed' && result.reason === 'count_failed')
      assert.equal(result.error, ANALYTICS_MESSAGES.count_failed)
      assert.equal(JSON.stringify(result).includes('permission denied'), false)
    }
  })

  it('a page error mid-read: incomplete page_error with the rows read so far', async () => {
    const mock = new MockClient()
    const rows = monthRows()
    mock.countReplies.push(count(5))
    mock.listReplies.push(list(rows.slice(0, 3)), failed)
    const result = await loadSalesAnalytics(mock.asClient(), BUSINESS, DEC, { pageSize: 2 })
    assert.deepEqual(result, { status: 'incomplete', reason: 'page_error', loadedCount: 2, error: ANALYTICS_MESSAGES.page_error })
  })

  it('missing or malformed rows: incomplete', async () => {
    const malformed = [
      row(1, at(1), 'cash', '1.005', '0.10'),
      row(1, at(1), 'credit', '10.00', '1.00', { amount_paid: '10.00' }),
      row(1, at(1), 'cash', '10.00', '1.00', { business_id: OTHER_BUSINESS }),
      row(1, at(1), 'cash', '10.00', '1.00', { total_cost: null }),
      { id: id(1) },
      null,
    ]
    for (const bad of malformed) {
      const mock = new MockClient()
      mock.countReplies.push(count(1))
      mock.listReplies.push(list([bad]))
      const result = await loadSalesAnalytics(mock.asClient(), BUSINESS, DEC)
      assert.ok(result.status === 'incomplete' && result.reason === 'page_error')
    }
  })

  it('fewer rows than counted (a missing row): incomplete count_changed', async () => {
    const mock = new MockClient()
    mock.countReplies.push(count(5), count(5))
    mock.listReplies.push(list(monthRows().slice(0, 4)))
    const result = await loadSalesAnalytics(mock.asClient(), BUSINESS, DEC)
    assert.ok(result.status === 'incomplete' && result.reason === 'count_changed' && result.loadedCount === 4)
  })

  it('a sale recorded during the read (count changes): incomplete count_changed', async () => {
    const mock = new MockClient()
    mock.countReplies.push(count(5), count(6))
    mock.listReplies.push(list(monthRows()))
    const result = await loadSalesAnalytics(mock.asClient(), BUSINESS, DEC)
    assert.ok(result.status === 'incomplete' && result.reason === 'count_changed')
  })

  it('more rows than counted: stops early, incomplete', async () => {
    const mock = new MockClient()
    mock.countReplies.push(count(1))
    mock.listReplies.push(list(monthRows().slice(0, 2)))
    const result = await loadSalesAnalytics(mock.asClient(), BUSINESS, DEC)
    assert.ok(result.status === 'incomplete' && result.reason === 'count_changed')
  })

  it('the final count failing: incomplete, not complete', async () => {
    const mock = new MockClient()
    mock.countReplies.push(count(5), failed)
    mock.listReplies.push(list(monthRows()))
    const result = await loadSalesAnalytics(mock.asClient(), BUSINESS, DEC)
    assert.ok(result.status === 'incomplete' && result.reason === 'page_error')
  })

  it('too many sales for one summary: incomplete row_cap_exceeded, nothing read', async () => {
    const mock = new MockClient()
    mock.countReplies.push(count(10_001))
    const result = await loadSalesAnalytics(mock.asClient(), BUSINESS, DEC)
    assert.ok(result.status === 'incomplete' && result.reason === 'row_cap_exceeded')
    assert.equal(mock.queries.filter((q) => q.kind === 'list').length, 0)
  })
})

describe('analytics controller', () => {
  function start(mock: MockClient, business: string | null = BUSINESS, range: SalesRange | null = DEC) {
    const controller = createSalesAnalyticsController({ client: mock.asClient(), now: NOW }, business, range)
    controller.setBusiness(business)
    return controller
  }

  it('loading, then loaded with totals and asOf', async () => {
    const mock = new MockClient()
    queueMonth(mock)
    const controller = start(mock)
    assert.equal(controller.getSnapshot().status, 'loading')
    await settle()
    const snap = controller.getSnapshot()
    assert.equal(snap.status, 'loaded')
    assert.equal(snap.summary?.revenuePaise, 10_000_000_125_034n)
    assert.equal(snap.asOf, NOW())
    assert.equal(snap.message, null)
    assert.equal(snap.rows.length, monthRows().length)
  })

  it('a period with no sales is empty, with zero totals', async () => {
    const mock = new MockClient()
    mock.countReplies.push(count(0), count(0))
    mock.listReplies.push(list([]))
    const controller = start(mock)
    await settle()
    const snap = controller.getSnapshot()
    assert.equal(snap.status, 'empty')
    assert.equal(snap.summary?.revenuePaise, 0n)
  })

  it('incomplete and error show no totals and a safe message', async () => {
    const mock = new MockClient()
    mock.countReplies.push(count(5))
    mock.listReplies.push(failed)
    const controller = start(mock)
    await settle()
    let snap = controller.getSnapshot()
    assert.equal(snap.status, 'incomplete')
    assert.equal(snap.summary, null)
    assert.deepEqual(snap.rows, [])
    assert.equal(snap.incompleteReason, 'page_error')
    assert.equal(snap.message, ANALYTICS_MESSAGES.page_error)

    mock.countReplies.push(failed)
    await controller.refresh()
    snap = controller.getSnapshot()
    assert.equal(snap.status, 'error')
    assert.equal(snap.summary, null)
    assert.equal(JSON.stringify(snap).includes('permission denied'), false)
  })

  it('no business, no client or no period: nothing is queried', async () => {
    const mock = new MockClient()
    assert.equal(start(mock, null).getSnapshot().status, 'unavailable')
    assert.equal(start(mock, BUSINESS, null).getSnapshot().status, 'invalid_range')
    const noClient = createSalesAnalyticsController({ client: null }, BUSINESS, DEC)
    noClient.setBusiness(BUSINESS)
    assert.equal(noClient.getSnapshot().status, 'unavailable')
    await settle()
    assert.equal(mock.queries.length, 0)
  })

  it('an invalid period is reported and nothing is queried', async () => {
    const mock = new MockClient()
    queueMonth(mock)
    const controller = start(mock)
    await settle()
    assert.deepEqual(controller.setRange({ from: DEC.to, to: DEC.from }), ['empty_range'])
    const snap = controller.getSnapshot()
    assert.equal(snap.status, 'invalid_range')
    assert.equal(snap.summary, null)
    assert.equal(mock.queries.length, 3)
  })

  it('business isolation: a stale result for the previous business is discarded', async () => {
    const mock = new MockClient()
    const slowCount = deferred<{ data: unknown; error: unknown; count: number }>()
    mock.countReplies.push(slowCount.promise)
    const controller = start(mock)
    await settle()
    // The other business has one Khata sale.
    const other = row(1, at(2), 'credit', '5.00', '1.00', { business_id: OTHER_BUSINESS })
    mock.countReplies.push(count(1), count(1))
    mock.listReplies.push(list([other]))
    controller.setBusiness(OTHER_BUSINESS)
    await settle()
    assert.equal(controller.getSnapshot().businessId, OTHER_BUSINESS)
    assert.equal(controller.getSnapshot().summary?.revenuePaise, 500n)

    slowCount.resolve(count(5))
    mock.listReplies.push(list(monthRows()))
    mock.countReplies.push(count(5))
    await settle()
    const snap = controller.getSnapshot()
    assert.equal(snap.businessId, OTHER_BUSINESS)
    assert.equal(snap.summary?.revenuePaise, 500n, 'first business totals never shown')
    assert.equal(mock.queries.filter((q) => eqs(q.ops).business_id === OTHER_BUSINESS).length, 3)
  })

  it('a period change discards the stale result and stops the old read early', async () => {
    const mock = new MockClient()
    const slowPage = deferred<{ data: unknown; error: unknown }>()
    mock.countReplies.push(count(5))
    mock.listReplies.push(slowPage.promise)
    const controller = createSalesAnalyticsController({ client: mock.asClient(), pageSize: 2 }, BUSINESS, DEC)
    controller.setBusiness(BUSINESS)
    await settle()

    mock.countReplies.push(count(1), count(1))
    mock.listReplies.push(list([row(1, '2026-11-15T10:00:00.000000+00:00', 'upi', '7.00', '1.00')]))
    controller.setRange(NOV)
    await settle()
    assert.equal(controller.getSnapshot().summary?.revenuePaise, 700n)

    slowPage.resolve(list(monthRows().slice(0, 3)))
    await settle()
    const snap = controller.getSnapshot()
    assert.deepEqual(snap.range, NOV)
    assert.equal(snap.summary?.revenuePaise, 700n)
    const decLists = mock.queries.filter((q) => q.kind === 'list' && q.ops.some((op) => op[0] === 'gte' && op[2] === DEC.from))
    assert.equal(decLists.length, 1, 'the cancelled December read requested no further page')
  })

  it('setting the same period again does not reload', async () => {
    const mock = new MockClient()
    queueMonth(mock)
    const controller = start(mock)
    await settle()
    controller.setRange({ ...DEC })
    await settle()
    assert.equal(mock.queries.length, 3)
    assert.equal(controller.getSnapshot().status, 'loaded')
  })
})

describe('useSalesAnalytics (React)', () => {
  it('renders the initial snapshot without querying', () => {
    const mock = new MockClient()
    const seen: UseSalesAnalyticsResult[] = []
    const deps = { client: mock.asClient() }
    function Probe(props: { businessId: string | null; range: SalesRange | null; onResult: (result: UseSalesAnalyticsResult) => void }) {
      props.onResult(useSalesAnalytics(props.businessId, props.range, deps))
      return null
    }
    const onResult = (result: UseSalesAnalyticsResult) => seen.push(result)
    renderToString(createElement(Probe, { businessId: BUSINESS, range: DEC, onResult }))
    assert.equal(seen.at(-1)?.status, 'loading')
    renderToString(createElement(Probe, { businessId: BUSINESS, range: null, onResult }))
    assert.equal(seen.at(-1)?.status, 'invalid_range')
    renderToString(createElement(Probe, { businessId: null, range: DEC, onResult }))
    assert.equal(seen.at(-1)?.status, 'unavailable')
    assert.equal(typeof seen.at(-1)?.refresh, 'function')
    assert.equal(mock.queries.length, 0)
  })
})
