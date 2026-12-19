// Unit tests for src/hooks/useSalesHistory.ts.
// Run with Node's built-in test runner (no extra dependencies):
//   node --test tests/unit/

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import {
  HISTORY_MESSAGES,
  createSalesHistoryController,
  fetchSalesPage,
  normalizeFilters,
  timestampNanos,
  useSalesHistory,
  type NormalizedFilters,
  type SalesHistoryClient,
  type SalesHistoryController,
  type SalesHistoryQuery,
  type UseSalesHistoryResult,
} from '../../src/hooks/useSalesHistory.ts'
import type { PostgrestResponseLike } from '../../src/services/salesService.ts'

const BUSINESS = 'b0b0b0b0-0000-4000-8000-000000000001'
const OTHER_BUSINESS = 'b0b0b0b0-0000-4000-8000-000000000002'
const OWNER = '0e0e0e0e-0000-4000-8000-000000000001'
const P1 = '11111111-1111-4111-8111-111111111111'

// ---------------------------------------------------------------------------
// Mock client
// ---------------------------------------------------------------------------

type Op = readonly [string, ...unknown[]]
type Reply = PostgrestResponseLike | Error | Promise<PostgrestResponseLike>

class MockClient {
  readonly queries: Array<{ table: string; ops: Op[] }> = []
  readonly writes: string[] = []
  readonly replies: Record<string, Reply[]> = { sales: [], sale_items: [] }
  rpcCalls = 0

  rpc(): never {
    this.rpcCalls += 1
    throw new Error('no RPC expected')
  }

  from(table: string) {
    const call = { table, ops: [] as Op[] }
    this.queries.push(call)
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
        const reply = this.replies[table]?.shift()
        const promise =
          reply === undefined
            ? Promise.reject(new Error(`unexpected query on ${table}`))
            : reply instanceof Error
              ? Promise.reject(reply)
              : Promise.resolve(reply)
        return promise.then(onFulfilled, onRejected)
      },
    }
    const write = (kind: string) => () => {
      this.writes.push(`${table}.${kind}`)
      throw new Error('writes are not allowed')
    }
    return {
      select: (columns: string) => {
        call.ops.push(['select', columns])
        return builder
      },
      insert: write('insert'),
      update: write('update'),
      upsert: write('upsert'),
      delete: write('delete'),
    }
  }

  asClient(): SalesHistoryClient {
    return this as unknown as SalesHistoryClient
  }

  salesQueries() {
    return this.queries.filter((q) => q.table === 'sales')
  }
}

function eqs(ops: Op[]): Record<string, unknown> {
  return Object.fromEntries(ops.filter((op) => op[0] === 'eq').map((op) => [op[1], op[2]]))
}

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const id = (n: number) => `5a1e0000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const ts = (second: number, micros = '000000') => `2026-12-18T10:00:${String(second).padStart(2, '0')}.${micros}+00:00`

function row(n: number, createdAt: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: id(n),
    business_id: BUSINESS,
    invoice_seq: n,
    invoice_number: `INV-${String(n).padStart(6, '0')}`,
    idempotency_key: `cccccccc-0000-4000-8000-${n.toString(16).padStart(12, '0')}`,
    status: 'completed',
    payment_method: 'cash',
    payment_status: 'paid',
    total_amount: 100.1,
    amount_paid: 100.1,
    total_cost: 60.05,
    line_count: 1,
    customer_name: null,
    customer_phone: null,
    note: null,
    created_by: OWNER,
    created_at: createdAt,
    ...overrides,
  }
}

const ok = (data: unknown): PostgrestResponseLike => ({ data, error: null, status: 200 })
const failed: PostgrestResponseLike = { data: null, error: { code: '42501', message: 'permission denied for table sales', details: 'raw' }, status: 403 }

const NONE: NormalizedFilters = { from: null, to: null, paymentMethod: null, paymentStatus: null, invoiceSeq: null, customerPattern: null }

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

function start(mock: MockClient, pageSize = 2, business: string | null = BUSINESS): SalesHistoryController {
  const controller = createSalesHistoryController({ client: mock.asClient(), pageSize }, business)
  controller.setBusiness(business)
  return controller
}

function assertReadOnly(mock: MockClient): void {
  assert.deepEqual(mock.writes, [])
  assert.equal(mock.rpcCalls, 0)
  for (const q of mock.queries) assert.equal(eqs(q.ops).business_id, BUSINESS, 'every query filters by business')
}

const bigintSafe = (_key: string, value: unknown) => (typeof value === 'bigint' ? `${value}n` : value)

// ---------------------------------------------------------------------------

describe('fetchSalesPage', () => {
  it('filters by business, orders newest first with an id tie-breaker, asks for one extra row', async () => {
    const mock = new MockClient()
    mock.replies.sales.push(ok([row(3, ts(3)), row(2, ts(2))]))
    const page = await fetchSalesPage(mock.asClient(), BUSINESS.toUpperCase(), NONE, null, 2)
    assert.ok(page.ok)
    const ops = mock.queries[0].ops
    assert.deepEqual(eqs(ops), { business_id: BUSINESS })
    assert.deepEqual(
      ops.filter((op) => op[0] === 'order'),
      [
        ['order', 'created_at', { ascending: false }],
        ['order', 'id', { ascending: false }],
      ],
    )
    assert.deepEqual(ops.at(-1), ['limit', 3])
    assert.equal(page.nextCursor, null)
  })

  it('uses a strict keyset cursor (created_at, id) for the next page', async () => {
    const mock = new MockClient()
    mock.replies.sales.push(ok([]))
    const cursor = { createdAt: ts(5, '123456'), id: id(9) }
    await fetchSalesPage(mock.asClient(), BUSINESS, NONE, cursor, 2)
    const or = mock.queries[0].ops.find((op) => op[0] === 'or')
    assert.deepEqual(or, ['or', `created_at.lt."${cursor.createdAt}",and(created_at.eq."${cursor.createdAt}",id.lt.${id(9)})`])
  })

  it('rejects an unsafe cursor without querying', async () => {
    const mock = new MockClient()
    for (const cursor of [
      { createdAt: 'x",id.gt.0', id: id(1) },
      { createdAt: ts(1), id: 'not-a-uuid' },
      { createdAt: ts(1), id: id(1).toUpperCase() },
    ]) {
      const page = await fetchSalesPage(mock.asClient(), BUSINESS, NONE, cursor, 2)
      assert.ok(!page.ok && page.reason === 'invalid_argument')
    }
    assert.equal(mock.queries.length, 0)
  })

  it('applies every filter to the query', async () => {
    const mock = new MockClient()
    mock.replies.sales.push(ok([]))
    const filters = normalizeFilters({
      from: '2026-12-01T00:00:00+05:30',
      to: '2026-12-19T00:00:00+05:30',
      paymentMethod: 'credit',
      paymentStatus: 'unpaid',
      search: { kind: 'customer', text: ' 50%_off\\ ' },
    })
    assert.ok(filters.ok)
    await fetchSalesPage(mock.asClient(), BUSINESS, filters.value, null, 2)
    const ops = mock.queries[0].ops
    assert.deepEqual(eqs(ops), { business_id: BUSINESS, payment_method: 'credit', payment_status: 'unpaid' })
    assert.deepEqual(ops.find((op) => op[0] === 'gte'), ['gte', 'created_at', '2026-12-01T00:00:00+05:30'])
    assert.deepEqual(ops.find((op) => op[0] === 'lt'), ['lt', 'created_at', '2026-12-19T00:00:00+05:30'])
    assert.deepEqual(ops.find((op) => op[0] === 'ilike'), ['ilike', 'customer_name', '%50\\%\\_off\\\\%'])
  })

  it('invoice search is an exact invoice_seq match', async () => {
    for (const text of ['INV-000012', 'inv-12', '000012', '12']) {
      const filters = normalizeFilters({ search: { kind: 'invoice', text } })
      assert.ok(filters.ok && filters.value.invoiceSeq === 12, text)
    }
    const mock = new MockClient()
    mock.replies.sales.push(ok([]))
    const filters = normalizeFilters({ search: { kind: 'invoice', text: 'INV-000012' } })
    assert.ok(filters.ok)
    await fetchSalesPage(mock.asClient(), BUSINESS, filters.value, null, 2)
    assert.deepEqual(eqs(mock.queries[0].ops), { business_id: BUSINESS, invoice_seq: '12' })
  })

  it('parses money into exact paise', async () => {
    const mock = new MockClient()
    mock.replies.sales.push(
      ok([
        row(4, ts(4), { total_amount: 0.1, amount_paid: 0.1, total_cost: 0.07 }),
        row(3, ts(3), { total_amount: '999999999999.99', amount_paid: '999999999999.99', total_cost: '1.10' }),
        row(2, ts(2), { total_amount: 1234.5, amount_paid: 1234.5 }),
      ]),
    )
    const page = await fetchSalesPage(mock.asClient(), BUSINESS, NONE, null, 5)
    assert.ok(page.ok)
    assert.deepEqual(
      page.sales.map((s) => [s.totalPaise, s.amountPaidPaise, s.totalCostPaise]),
      [
        [10n, 10n, 7n],
        [99999999999999n, 99999999999999n, 110n],
        [123450n, 123450n, 6005n],
      ],
    )
  })

  const malformed: Array<[string, unknown[]]> = [
    ['another business', [row(2, ts(2), { business_id: OTHER_BUSINESS })]],
    ['bad amount (three decimals)', [row(2, ts(2), { total_amount: 1.005, amount_paid: 1.005 })]],
    ['payment rule broken', [row(2, ts(2), { amount_paid: 1 })]],
    ['bad created_at', [row(2, '2026-12-18 10:00:02')]],
    ['missing id', [row(2, ts(2), { id: null })]],
    ['out of order', [row(2, ts(2)), row(3, ts(3))]],
    ['equal timestamps with ids ascending', [row(2, ts(2)), row(3, ts(2))]],
    ['duplicate row', [row(2, ts(2)), row(2, ts(2))]],
    ['too many rows', [row(5, ts(5)), row(4, ts(4)), row(3, ts(3)), row(2, ts(2))]],
  ]
  for (const [label, rows] of malformed) {
    it(`fails closed on ${label}`, async () => {
      const mock = new MockClient()
      mock.replies.sales.push(ok(rows))
      const page = await fetchSalesPage(mock.asClient(), BUSINESS, NONE, null, 2)
      assert.ok(!page.ok && page.reason === 'malformed')
    })
  }

  it('fails closed on a row outside the requested filters', async () => {
    const mock = new MockClient()
    mock.replies.sales.push(ok([row(2, ts(2), { payment_method: 'cash' })]))
    const filters = normalizeFilters({ paymentMethod: 'upi' })
    assert.ok(filters.ok)
    const page = await fetchSalesPage(mock.asClient(), BUSINESS, filters.value, null, 2)
    assert.ok(!page.ok && page.reason === 'malformed')
  })

  it('fails closed on a row at or before the cursor', async () => {
    const mock = new MockClient()
    mock.replies.sales.push(ok([row(9, ts(5))]))
    const page = await fetchSalesPage(mock.asClient(), BUSINESS, NONE, { createdAt: ts(5), id: id(9) }, 2)
    assert.ok(!page.ok && page.reason === 'malformed')
  })

  it('error responses, thrown requests and non-list data fail', async () => {
    for (const [reply, reason] of [
      [failed, 'query_failed'],
      [new Error('offline'), 'query_failed'],
      [ok({}), 'malformed'],
      [ok(null), 'malformed'],
    ] as const) {
      const mock = new MockClient()
      mock.replies.sales.push(reply)
      const page = await fetchSalesPage(mock.asClient(), BUSINESS, NONE, null, 2)
      assert.ok(!page.ok && page.reason === reason)
    }
    assert.deepEqual(await fetchSalesPage(null, BUSINESS, NONE, null), { ok: false, reason: 'unavailable', problem: null })
  })
})

describe('timestamps and filters', () => {
  it('orders microseconds and time zones exactly', () => {
    assert.ok(timestampNanos(ts(1, '000001'))! > timestampNanos(ts(1, '000000'))!)
    assert.equal(timestampNanos('2026-12-18T15:30:00+05:30'), timestampNanos('2026-12-18T10:00:00Z'))
    assert.equal(timestampNanos('yesterday'), null)
  })

  it('reports invalid filters', () => {
    const result = normalizeFilters({
      from: 'monday',
      to: '2026-12-01T00:00:00Z',
      paymentMethod: 'cheque' as never,
      paymentStatus: 'partial' as never,
      search: { kind: 'customer', text: 'a*b' },
    })
    assert.ok(!result.ok)
    assert.deepEqual(result.problems, ['invalid_from', 'invalid_payment_method', 'invalid_payment_status', 'invalid_search'])
    const range = normalizeFilters({ from: '2026-12-02T00:00:00Z', to: '2026-12-01T00:00:00Z' })
    assert.ok(!range.ok && range.problems.includes('empty_range'))
    for (const text of ['', '   ', 'x'.repeat(121), 'a\u0000b']) {
      assert.equal(normalizeFilters({ search: { kind: 'customer', text } }).ok, false)
    }
    for (const text of ['INV-', 'abc', '0', 'INV-1.5']) {
      assert.equal(normalizeFilters({ search: { kind: 'invoice', text } }).ok, false)
    }
  })
})

describe('history controller', () => {
  it('pages through equal timestamps with no gaps or repeats, then reports complete', async () => {
    const mock = new MockClient()
    // Five sales; three share one timestamp (ids decide the order).
    mock.replies.sales.push(
      ok([row(5, ts(9)), row(4, ts(8)), row(3, ts(8))]),
      ok([row(2, ts(8)), row(1, ts(7))]),
    )
    const controller = start(mock)
    await settle()
    let snap = controller.getSnapshot()
    assert.equal(snap.status, 'loaded')
    assert.deepEqual(snap.sales.map((s) => s.invoiceSeq), [5, 4])
    assert.equal(snap.hasMore, true)
    assert.equal(snap.complete, false)

    await controller.loadMore()
    snap = controller.getSnapshot()
    assert.deepEqual(snap.sales.map((s) => s.invoiceSeq), [5, 4, 2, 1])
    const or = mock.salesQueries()[1].ops.find((op) => op[0] === 'or')
    assert.deepEqual(or, ['or', `created_at.lt."${ts(8)}",and(created_at.eq."${ts(8)}",id.lt.${id(4)})`])
    assert.equal(snap.status, 'loaded')
    assert.equal(snap.hasMore, false)
    assert.equal(snap.complete, true)
    await controller.loadMore()
    assert.equal(mock.salesQueries().length, 2, 'nothing more to load')
    assertReadOnly(mock)
  })

  it('first page with no rows is empty (and complete)', async () => {
    const mock = new MockClient()
    mock.replies.sales.push(ok([]))
    const controller = start(mock)
    assert.equal(controller.getSnapshot().status, 'loading')
    await settle()
    const snap = controller.getSnapshot()
    assert.equal(snap.status, 'empty')
    assert.equal(snap.complete, true)
  })

  it('first page failure is an error with a safe message and no rows', async () => {
    for (const [reply, message] of [
      [failed, HISTORY_MESSAGES.first_page_failed],
      [ok([row(1, ts(1), { business_id: OTHER_BUSINESS })]), HISTORY_MESSAGES.first_page_malformed],
    ] as const) {
      const mock = new MockClient()
      mock.replies.sales.push(reply)
      const controller = start(mock)
      await settle()
      const snap = controller.getSnapshot()
      assert.equal(snap.status, 'error')
      assert.equal(snap.message, message)
      assert.equal(snap.sales.length, 0)
      assert.equal(snap.complete, false)
      const text = JSON.stringify(snap, bigintSafe)
      assert.equal(text.includes('permission denied'), false)
      assert.equal(text.includes('raw'), false)
    }
  })

  it('a failed later page leaves the list incomplete; retrying the same page completes it', async () => {
    const mock = new MockClient()
    mock.replies.sales.push(ok([row(5, ts(5)), row(4, ts(4)), row(3, ts(3))]), failed, ok([row(3, ts(3))]))
    const controller = start(mock)
    await settle()
    await controller.loadMore()
    let snap = controller.getSnapshot()
    assert.equal(snap.status, 'incomplete')
    assert.equal(snap.complete, false)
    assert.equal(snap.hasMore, true)
    assert.equal(snap.message, HISTORY_MESSAGES.later_page_failed)
    assert.deepEqual(snap.sales.map((s) => s.invoiceSeq), [5, 4], 'earlier rows kept')

    await controller.loadMore()
    const queries = mock.salesQueries()
    assert.deepEqual(queries[2].ops.find((op) => op[0] === 'or'), queries[1].ops.find((op) => op[0] === 'or'), 'same cursor retried')
    snap = controller.getSnapshot()
    assert.equal(snap.status, 'loaded')
    assert.equal(snap.complete, true)
    assert.deepEqual(snap.sales.map((s) => s.invoiceSeq), [5, 4, 3])
  })

  it('a malformed later page also leaves the list incomplete', async () => {
    const mock = new MockClient()
    mock.replies.sales.push(ok([row(5, ts(5)), row(4, ts(4)), row(3, ts(3))]), ok([row(3, ts(3), { total_amount: 'NaN' })]))
    const controller = start(mock)
    await settle()
    await controller.loadMore()
    const snap = controller.getSnapshot()
    assert.equal(snap.status, 'incomplete')
    assert.equal(snap.message, HISTORY_MESSAGES.later_page_malformed)
    assert.equal(snap.complete, false)
  })

  it('filters reload from the first page; invalid filters load nothing', async () => {
    const mock = new MockClient()
    mock.replies.sales.push(ok([row(5, ts(5))]), ok([row(5, ts(5), { payment_method: 'upi' })]))
    const controller = start(mock)
    await settle()
    assert.deepEqual(controller.setFilters({ paymentMethod: 'upi' }), [])
    await settle()
    assert.deepEqual(eqs(mock.salesQueries()[1].ops), { business_id: BUSINESS, payment_method: 'upi' })
    assert.equal(mock.salesQueries()[1].ops.some((op) => op[0] === 'or'), false, 'starts from the first page')
    assert.equal(controller.getSnapshot().sales[0].paymentMethod, 'upi')

    assert.deepEqual(controller.setFilters({ to: 'never' }), ['invalid_to'])
    const snap = controller.getSnapshot()
    assert.equal(snap.status, 'invalid_filters')
    assert.deepEqual(snap.filterProblems, ['invalid_to'])
    assert.equal(snap.sales.length, 0)
    assert.equal(mock.salesQueries().length, 2)
  })

  it('a stale first page from the previous business is discarded', async () => {
    const mock = new MockClient()
    const slow = deferred<PostgrestResponseLike>()
    mock.replies.sales.push(slow.promise, ok([row(7, ts(7), { business_id: OTHER_BUSINESS })]))
    const controller = start(mock)
    await settle()
    controller.setBusiness(OTHER_BUSINESS)
    await settle()
    assert.deepEqual(eqs(mock.salesQueries()[1].ops), { business_id: OTHER_BUSINESS })
    assert.equal(controller.getSnapshot().businessId, OTHER_BUSINESS)
    assert.deepEqual(controller.getSnapshot().sales.map((s) => s.invoiceSeq), [7])
    slow.resolve(ok([row(1, ts(1))]))
    await settle()
    const snap = controller.getSnapshot()
    assert.deepEqual(snap.sales.map((s) => s.businessId), [OTHER_BUSINESS], 'old business rows never shown')
  })

  it('a stale later page after a filter change is discarded', async () => {
    const mock = new MockClient()
    const slow = deferred<PostgrestResponseLike>()
    mock.replies.sales.push(ok([row(5, ts(5)), row(4, ts(4)), row(3, ts(3))]), slow.promise, ok([row(9, ts(9), { payment_status: 'unpaid', payment_method: 'credit', customer_name: 'A', amount_paid: 0 })]))
    const controller = start(mock)
    await settle()
    const more = controller.loadMore()
    await settle()
    controller.setFilters({ paymentStatus: 'unpaid' })
    await settle()
    slow.resolve(ok([row(3, ts(3))]))
    await more
    await settle()
    const snap = controller.getSnapshot()
    assert.deepEqual(snap.sales.map((s) => s.invoiceSeq), [9])
    assert.equal(snap.loadingMore, false)
  })

  it('no business or no client: unavailable, no query', async () => {
    const mock = new MockClient()
    const controller = start(mock, 2, null)
    await settle()
    assert.equal(controller.getSnapshot().status, 'unavailable')
    assert.equal(controller.getSnapshot().message, HISTORY_MESSAGES.no_business)
    const noClient = createSalesHistoryController({ client: null }, BUSINESS)
    noClient.setBusiness(BUSINESS)
    await settle()
    assert.equal(noClient.getSnapshot().status, 'unavailable')
    assert.equal(mock.queries.length, 0)
  })

  it('switching business never touches browser storage or writes anything', async () => {
    const mock = new MockClient()
    mock.replies.sales.push(ok([]), ok([]))
    const controller = start(mock)
    await settle()
    controller.setBusiness(OTHER_BUSINESS)
    await settle()
    assert.deepEqual(mock.writes, [])
    assert.equal(mock.rpcCalls, 0)
    assert.ok(mock.queries.every((q) => q.ops.some((op) => op[0] === 'eq' && op[1] === 'business_id')), 'every query filters by business')
  })
})

describe('sale detail', () => {
  function detailRows(saleId = id(5)) {
    return {
      sale: row(5, ts(5), { id: saleId, total_amount: 100, amount_paid: 100, total_cost: 60 }),
      items: [
        {
          id: 'd0000000-0000-4000-8000-000000000001',
          sale_id: saleId,
          business_id: BUSINESS,
          line_number: 1,
          product_id: P1,
          sku_snapshot: 'SKU-1',
          product_name_snapshot: 'Rice',
          unit_label_snapshot: 'pc',
          quantity: 2,
          unit_price: 50,
          unit_cost: 30,
          line_total: 100,
          line_cost: 60,
          created_at: ts(5),
        },
      ],
    }
  }

  it('loads through getSaleDetail with business and sale filters', async () => {
    const mock = new MockClient()
    mock.replies.sales.push(ok([]))
    const controller = start(mock)
    await settle()
    const { sale, items } = detailRows()
    mock.replies.sales.push(ok([sale]))
    mock.replies.sale_items.push(ok(items))
    await controller.openDetail(id(5))
    const detail = controller.getSnapshot().detail
    assert.ok(detail.status === 'loaded')
    assert.equal(detail.sale.totalPaise, 10000n)
    assert.equal(detail.items[0].lineTotalPaise, 10000n)
    const [, saleQuery, itemQuery] = mock.queries
    assert.deepEqual(eqs(saleQuery.ops), { business_id: BUSINESS, id: id(5) })
    assert.deepEqual(eqs(itemQuery.ops), { business_id: BUSINESS, sale_id: id(5) })
    controller.closeDetail()
    assert.equal(controller.getSnapshot().detail.status, 'closed')
  })

  it('a failed or malformed detail shows the service\'s safe message', async () => {
    const mock = new MockClient()
    mock.replies.sales.push(ok([]), failed)
    const controller = start(mock)
    await settle()
    await controller.openDetail(id(5))
    const detail = controller.getSnapshot().detail
    assert.ok(detail.status === 'error')
    assert.equal(detail.message.includes('permission denied'), false)
  })

  it('a stale detail is discarded after another sale is opened or the business changes', async () => {
    const mock = new MockClient()
    const slow = deferred<PostgrestResponseLike>()
    mock.replies.sales.push(ok([]), slow.promise)
    const controller = start(mock)
    await settle()
    const first = controller.openDetail(id(5))
    await settle()
    mock.replies.sales.push(ok([]))
    controller.setBusiness(OTHER_BUSINESS)
    await settle()
    const { sale, items } = detailRows()
    slow.resolve(ok([sale]))
    mock.replies.sale_items.push(ok(items))
    await first
    assert.equal(controller.getSnapshot().detail.status, 'closed')
  })
})

describe('useSalesHistory (React)', () => {
  it('renders the initial snapshot without querying', () => {
    const mock = new MockClient()
    let seen: UseSalesHistoryResult | null = null
    const deps = { client: mock.asClient() }
    function Probe(props: { businessId: string | null }) {
      seen = useSalesHistory(props.businessId, deps)
      return null
    }
    renderToString(createElement(Probe, { businessId: BUSINESS }))
    assert.equal((seen as UseSalesHistoryResult | null)?.status, 'loading')
    renderToString(createElement(Probe, { businessId: null }))
    assert.equal((seen as UseSalesHistoryResult | null)?.status, 'unavailable')
    for (const action of ['setFilters', 'refresh', 'loadMore', 'openDetail', 'closeDetail'] as const) {
      assert.equal(typeof (seen as unknown as UseSalesHistoryResult)[action], 'function')
    }
    assert.equal(mock.queries.length, 0)
  })
})
