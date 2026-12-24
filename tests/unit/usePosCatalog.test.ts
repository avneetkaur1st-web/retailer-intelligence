// Unit tests for src/hooks/usePosCatalog.ts.
// Run with Node's built-in test runner (no extra dependencies):
//   node --test tests/unit/

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import type { PostgrestResponseLike } from '../../src/services/salesService.ts'
import {
  CATALOG_MESSAGES,
  MAX_POS_CATALOG_PRODUCTS,
  POS_CATALOG_COLUMNS,
  catalogPriceLookup,
  createPosCatalogController,
  fetchPosCatalog,
  parseCatalogRow,
  searchCatalog,
  usePosCatalog,
  type PosCatalogClient,
  type PosCatalogProduct,
  type PosCatalogQuery,
  type UsePosCatalogResult,
} from '../../src/hooks/usePosCatalog.ts'
import { EMPTY_CART, addProduct, estimateCart, type PosCart } from '../../src/utils/posCart.ts'

const BUSINESS = 'b0b0b0b0-0000-4000-8000-000000000001'
const OTHER = 'b0b0b0b0-0000-4000-8000-000000000002'
const pid = (n: number) => `aaaaaaaa-0000-4000-8000-${n.toString(16).padStart(12, '0')}`

// ---------------------------------------------------------------------------
// Mock client
// ---------------------------------------------------------------------------

type Op = readonly [string, ...unknown[]]

interface Deferred {
  readonly promise: Promise<PostgrestResponseLike>
  resolve(value: PostgrestResponseLike): void
  reject(error: Error): void
}

function deferred(): Deferred {
  let resolve!: (value: PostgrestResponseLike) => void
  let reject!: (error: Error) => void
  const promise = new Promise<PostgrestResponseLike>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

type Reply = PostgrestResponseLike | Error | Deferred

class MockClient {
  readonly queries: Array<{ table: string; ops: Op[] }> = []
  readonly writes: string[] = []
  readonly replies: Reply[] = []

  from(table: string) {
    const call = { table, ops: [] as Op[] }
    this.queries.push(call)
    const record =
      (name: string) =>
      (...args: unknown[]) => {
        call.ops.push([name, ...args])
        return builder
      }
    const builder: PosCatalogQuery = {
      eq: record('eq'),
      order: record('order'),
      range: record('range'),
      then: (onFulfilled, onRejected) => {
        const reply = this.replies.shift()
        const promise =
          reply === undefined
            ? Promise.reject(new Error(`unexpected query on ${table}`))
            : reply instanceof Error
              ? Promise.reject(reply)
              : 'promise' in reply
                ? reply.promise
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

  rpc(): never {
    this.writes.push('rpc')
    throw new Error('no RPC expected')
  }

  asClient(): PosCatalogClient {
    return this as unknown as PosCatalogClient
  }

  /** Queues one page with these rows, then an empty page. */
  list(rows: unknown[]): this {
    this.replies.push({ data: rows, error: null }, { data: [], error: null })
    return this
  }
}

function row(n: number, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: pid(n),
    business_id: BUSINESS,
    sku: `SKU-${n}`,
    product_name: `Product ${n}`,
    category: 'General',
    unit_label: 'units',
    selling_price: 10,
    current_stock: 5,
    is_active: true,
    pos_eligible: true,
    ...overrides,
  }
}

function ok(result: Awaited<ReturnType<typeof fetchPosCatalog>>): readonly PosCatalogProduct[] {
  if (!result.ok) assert.fail(`expected ok, got ${result.reason}`)
  return result.products
}

const flush = () => new Promise<void>((resolve) => setImmediate(resolve))

// ---------------------------------------------------------------------------
// Query shape and business scoping
// ---------------------------------------------------------------------------

describe('fetchPosCatalog: query', () => {
  it('reads products only, filtered by business and active, ordered by name then id', async () => {
    const mock = new MockClient().list([row(1)])
    await fetchPosCatalog(mock.asClient(), BUSINESS)
    assert.equal(mock.queries.length, 2, 'one page then the empty page')
    for (const query of mock.queries) {
      assert.equal(query.table, 'products')
      assert.deepEqual(query.ops.slice(0, 6), [
        ['select', POS_CATALOG_COLUMNS],
        ['eq', 'business_id', BUSINESS],
        ['eq', 'is_active', true],
        ['eq', 'pos_eligible', true],
        ['order', 'product_name', { ascending: true }],
        ['order', 'id', { ascending: true }],
      ])
    }
    assert.deepEqual(mock.queries[0].ops[6], ['range', 0, 999])
    assert.deepEqual(mock.queries[1].ops[6], ['range', 1, 1000])
    assert.deepEqual(mock.writes, [])
  })

  it('selects no cost or aging columns', () => {
    for (const column of ['unit_cost', 'last_sold_at', 'effective_unsold_days', 'reorder']) {
      assert.equal(POS_CATALOG_COLUMNS.includes(column), false, column)
    }
  })

  it('pages until an empty page, even when the server returns fewer rows than asked', async () => {
    const mock = new MockClient()
    // Server row limit of 2 with a page size of 3: pages of 2, 2, 1, then empty.
    mock.replies.push(
      { data: [row(1), row(2)], error: null },
      { data: [row(3), row(4)], error: null },
      { data: [row(5)], error: null },
      { data: [], error: null },
    )
    const products = ok(await fetchPosCatalog(mock.asClient(), BUSINESS, { pageSize: 3 }))
    assert.deepEqual(products.map((p) => p.sku), ['SKU-1', 'SKU-2', 'SKU-3', 'SKU-4', 'SKU-5'])
    assert.deepEqual(
      mock.queries.map((q) => q.ops.find((op) => op[0] === 'range')),
      [['range', 0, 2], ['range', 2, 4], ['range', 4, 6], ['range', 5, 7]],
    )
  })

  it('a row from another business fails the whole load (nothing shown)', async () => {
    const mock = new MockClient().list([row(1), row(2, { business_id: OTHER })])
    assert.deepEqual(await fetchPosCatalog(mock.asClient(), BUSINESS), { ok: false, reason: 'malformed' })
  })

  it('a product seen twice across pages fails the load', async () => {
    const mock = new MockClient()
    mock.replies.push({ data: [row(1), row(2)], error: null }, { data: [row(2)], error: null }, { data: [], error: null })
    assert.deepEqual(await fetchPosCatalog(mock.asClient(), BUSINESS, { pageSize: 2 }), { ok: false, reason: 'changed_during_load' })
  })

  it('query errors, thrown errors and malformed data fail the load', async () => {
    const cases: Array<[Reply, string]> = [
      [{ data: null, error: { message: 'secret db text' } }, 'query_failed'],
      [new Error('network'), 'query_failed'],
      [{ data: null, error: null }, 'malformed'],
      [{ data: { id: 1 }, error: null }, 'malformed'],
    ]
    for (const [reply, reason] of cases) {
      const mock = new MockClient()
      mock.replies.push(reply)
      assert.deepEqual(await fetchPosCatalog(mock.asClient(), BUSINESS), { ok: false, reason })
    }
  })

  it('more rows than requested is malformed', async () => {
    const mock = new MockClient()
    mock.replies.push({ data: [row(1), row(2), row(3)], error: null })
    assert.deepEqual(await fetchPosCatalog(mock.asClient(), BUSINESS, { pageSize: 2 }), { ok: false, reason: 'malformed' })
  })

  it(`more than ${MAX_POS_CATALOG_PRODUCTS} products is refused, not shown in part`, async () => {
    const mock = new MockClient()
    const pageSize = 1000
    let n = 0
    for (let page = 0; page <= MAX_POS_CATALOG_PRODUCTS / pageSize; page += 1) {
      const rows = Array.from({ length: pageSize }, () => row((n += 1)))
      mock.replies.push({ data: rows, error: null })
    }
    assert.deepEqual(await fetchPosCatalog(mock.asClient(), BUSINESS, { pageSize }), { ok: false, reason: 'too_many' })
  })
})

describe('parseCatalogRow', () => {
  it('maps a valid row, keeping the price exactly as returned', () => {
    const parsed = parseCatalogRow(row(1, { id: pid(1).toUpperCase(), selling_price: '19.99', current_stock: '2.500' }), BUSINESS)
    assert.deepEqual(parsed, {
      kind: 'product',
      product: {
        id: pid(1),
        businessId: BUSINESS,
        sku: 'SKU-1',
        productName: 'Product 1',
        category: 'General',
        unitLabel: 'units',
        catalogPrice: '19.99',
        stockMilli: 2500n,
      },
    })
  })

  it('inactive rows are dropped', () => {
    assert.deepEqual(parseCatalogRow(row(1, { is_active: false }), BUSINESS), { kind: 'inactive' })
    assert.deepEqual(parseCatalogRow(row(1, { pos_eligible: false }), BUSINESS), { kind: 'inactive' })
  })

  it('rows missing required fields are malformed', () => {
    for (const bad of [
      null,
      'x',
      row(1, { id: 'nope' }),
      row(1, { business_id: null }),
      row(1, { business_id: OTHER }),
      row(1, { is_active: 'true' }),
      row(1, { sku: '' }),
      row(1, { product_name: '   ' }),
      row(1, { category: null }),
      row(1, { unit_label: 3 }),
    ]) {
      assert.deepEqual(parseCatalogRow(bad, BUSINESS), { kind: 'malformed' }, JSON.stringify(bad))
    }
  })

  it('an unreadable price or stock is kept as null, not guessed', () => {
    const parsed = parseCatalogRow(row(1, { selling_price: { v: 1 }, current_stock: -1 }), BUSINESS)
    assert.equal(parsed.kind, 'product')
    if (parsed.kind === 'product') {
      assert.equal(parsed.product.catalogPrice, null)
      assert.equal(parsed.product.stockMilli, null)
    }
  })
})

// ---------------------------------------------------------------------------
// Search, ordering and prices
// ---------------------------------------------------------------------------

describe('searchCatalog', () => {
  const products: PosCatalogProduct[] = [
    { id: pid(1), businessId: BUSINESS, sku: 'RICE-5KG', productName: 'Basmati Rice 5kg', category: 'Grocery', unitLabel: 'bag', catalogPrice: 450, stockMilli: 3000n },
    { id: pid(2), businessId: BUSINESS, sku: 'OIL-1L', productName: 'Sunflower Oil', category: 'Grocery', unitLabel: 'bottle', catalogPrice: 180, stockMilli: 0n },
    { id: pid(3), businessId: BUSINESS, sku: 'RICE-1KG', productName: 'Sona Masoori  Rice', category: 'Grocery', unitLabel: 'kg', catalogPrice: 65, stockMilli: 10000n },
  ]

  it('matches name or SKU, case-insensitively, keeping catalogue order', () => {
    assert.deepEqual(searchCatalog(products, 'rice').map((p) => p.id), [pid(1), pid(3)])
    assert.deepEqual(searchCatalog(products, 'oil-1l').map((p) => p.id), [pid(2)])
    assert.deepEqual(searchCatalog(products, 'SUNFLOWER').map((p) => p.id), [pid(2)])
  })

  it('every word must match (in name or SKU)', () => {
    assert.deepEqual(searchCatalog(products, '  masoori   rice ').map((p) => p.id), [pid(3)])
    assert.deepEqual(searchCatalog(products, 'rice 5kg').map((p) => p.id), [pid(1)])
    assert.deepEqual(searchCatalog(products, 'rice oil'), [])
  })

  it('an empty query returns everything in order', () => {
    assert.equal(searchCatalog(products, ''), products)
    assert.equal(searchCatalog(products, '   '), products)
  })

  it('no match returns an empty list', () => {
    assert.deepEqual(searchCatalog(products, 'zzz'), [])
    assert.deepEqual(searchCatalog([], 'rice'), [])
  })

  it('order from the server is kept as is', async () => {
    const mock = new MockClient().list([row(3, { product_name: 'A' }), row(1, { product_name: 'B' }), row(2, { product_name: 'B' })])
    const loaded = ok(await fetchPosCatalog(mock.asClient(), BUSINESS))
    assert.deepEqual(loaded.map((p) => p.id), [pid(3), pid(1), pid(2)])
    assert.deepEqual(searchCatalog(loaded, 'sku').map((p) => p.id), [pid(3), pid(1), pid(2)])
  })
})

describe('catalogPriceLookup with posCart estimates', () => {
  it('feeds catalogue prices to estimateCart; products not in the catalogue have no price', async () => {
    const mock = new MockClient().list([row(1, { selling_price: 0.29 }), row(2, { selling_price: '19.99' })])
    const products = ok(await fetchPosCatalog(mock.asClient(), BUSINESS))
    let cart: PosCart = EMPTY_CART
    for (const [id, qty] of [[pid(1).toUpperCase(), '3'], [pid(2), '1.5'], [pid(9), '1']] as const) {
      const next = addProduct(cart, id, qty)
      assert.ok(next.ok)
      cart = next.cart
    }
    const estimate = estimateCart(cart, catalogPriceLookup(products))
    assert.deepEqual(estimate.lines.map((l) => l.estimatedTotal), [87n, 2999n, null])
    assert.equal(estimate.lines[2].problem, 'price_unavailable')
    assert.equal(estimate.estimatedTotal, null)
  })
})

// ---------------------------------------------------------------------------
// Controller states
// ---------------------------------------------------------------------------

describe('controller states', () => {
  it('no business or no client is unavailable, with no query', () => {
    const mock = new MockClient()
    const noBusiness = createPosCatalogController({ client: mock.asClient() })
    noBusiness.setBusiness(null)
    assert.equal(noBusiness.getSnapshot().status, 'unavailable')
    assert.equal(noBusiness.getSnapshot().message, CATALOG_MESSAGES.no_business)
    noBusiness.setBusiness('not-a-uuid')
    assert.equal(noBusiness.getSnapshot().status, 'unavailable')

    const noClient = createPosCatalogController({ client: null }, BUSINESS)
    noClient.setBusiness(BUSINESS)
    assert.equal(noClient.getSnapshot().status, 'unavailable')
    assert.equal(noClient.getSnapshot().message, CATALOG_MESSAGES.not_configured)
    assert.equal(mock.queries.length, 0)
  })

  it('loading, then loaded with only active products', async () => {
    const mock = new MockClient().list([row(1), row(2, { is_active: false }), row(3)])
    const controller = createPosCatalogController({ client: mock.asClient() }, BUSINESS)
    assert.equal(controller.getSnapshot().status, 'loading', 'loading from the first render')
    controller.setBusiness(BUSINESS)
    assert.equal(controller.getSnapshot().status, 'loading')
    assert.deepEqual(controller.getSnapshot().products, [])
    await flush()
    const snap = controller.getSnapshot()
    assert.equal(snap.status, 'loaded')
    assert.equal(snap.isCurrent, true)
    assert.equal(snap.businessId, BUSINESS)
    assert.deepEqual(snap.products.map((p) => p.id), [pid(1), pid(3)])
  })

  it('a business with no active products is empty', async () => {
    const mock = new MockClient().list([row(1, { is_active: false })])
    const controller = createPosCatalogController({ client: mock.asClient() })
    controller.setBusiness(BUSINESS)
    await flush()
    assert.equal(controller.getSnapshot().status, 'empty')
    assert.equal(controller.getSnapshot().isCurrent, true)
  })

  it('a failed first load is an error with a safe message and nothing shown', async () => {
    const mock = new MockClient()
    mock.replies.push({ data: null, error: { message: 'relation "products" secret detail' } })
    const controller = createPosCatalogController({ client: mock.asClient() })
    controller.setBusiness(BUSINESS)
    await flush()
    const snap = controller.getSnapshot()
    assert.equal(snap.status, 'error')
    assert.equal(snap.message, CATALOG_MESSAGES.load_failed)
    assert.deepEqual(snap.products, [])
    assert.equal(JSON.stringify(snap).includes('secret'), false)
  })

  it('repeating the same business does not reload', async () => {
    const mock = new MockClient().list([row(1)])
    const controller = createPosCatalogController({ client: mock.asClient() })
    controller.setBusiness(BUSINESS)
    controller.setBusiness(BUSINESS)
    await flush()
    assert.equal(mock.queries.length, 2)
  })

  it('notifies subscribers and stops after unsubscribe', async () => {
    const mock = new MockClient().list([row(1)])
    const controller = createPosCatalogController({ client: mock.asClient() })
    let calls = 0
    const unsubscribe = controller.subscribe(() => {
      calls += 1
    })
    controller.setBusiness(BUSINESS)
    await flush()
    assert.equal(calls, 2, 'loading, then loaded')
    unsubscribe()
    mock.list([row(1)])
    await controller.reload()
    assert.equal(calls, 2)
  })
})

describe('reload', () => {
  it('shows the old list as refreshing (not current), then the new list', async () => {
    const mock = new MockClient().list([row(1, { current_stock: 5 })])
    const controller = createPosCatalogController({ client: mock.asClient() })
    controller.setBusiness(BUSINESS)
    await flush()
    const page = deferred()
    mock.replies.push(page, { data: [], error: null })
    const done = controller.reload()
    const during = controller.getSnapshot()
    assert.equal(during.status, 'refreshing')
    assert.equal(during.isCurrent, false)
    assert.equal(during.products[0].stockMilli, 5000n)
    page.resolve({ data: [row(1, { current_stock: 4 })], error: null })
    assert.equal(await done, true)
    assert.equal(controller.getSnapshot().status, 'loaded')
    assert.equal(controller.getSnapshot().products[0].stockMilli, 4000n)
  })

  it('a failed reload keeps the old list but marks it stale, never current', async () => {
    const mock = new MockClient().list([row(1)])
    const controller = createPosCatalogController({ client: mock.asClient() })
    controller.setBusiness(BUSINESS)
    await flush()
    mock.replies.push(new Error('offline'))
    assert.equal(await controller.reload(), false)
    const snap = controller.getSnapshot()
    assert.equal(snap.status, 'stale')
    assert.equal(snap.isCurrent, false)
    assert.equal(snap.message, CATALOG_MESSAGES.refresh_failed)
    assert.deepEqual(snap.products.map((p) => p.id), [pid(1)])

    // A later successful reload makes it current again.
    mock.list([row(1), row(2)])
    assert.equal(await controller.reload(), true)
    assert.equal(controller.getSnapshot().status, 'loaded')
    assert.equal(controller.getSnapshot().message, null)
  })

  it('a reload after an error retries from loading', async () => {
    const mock = new MockClient()
    mock.replies.push(new Error('offline'))
    const controller = createPosCatalogController({ client: mock.asClient() })
    controller.setBusiness(BUSINESS)
    await flush()
    assert.equal(controller.getSnapshot().status, 'error')
    mock.list([row(1)])
    const done = controller.reload()
    assert.equal(controller.getSnapshot().status, 'loading')
    assert.equal(await done, true)
    assert.equal(controller.getSnapshot().status, 'loaded')
  })

  it('reload without a business does nothing', async () => {
    const mock = new MockClient()
    const controller = createPosCatalogController({ client: mock.asClient() })
    assert.equal(await controller.reload(), false)
    assert.equal(mock.queries.length, 0)
  })
})

// ---------------------------------------------------------------------------
// Stale responses and business switching
// ---------------------------------------------------------------------------

describe('stale responses', () => {
  it('a slow older reload cannot overwrite a newer one', async () => {
    const mock = new MockClient().list([row(1)])
    const controller = createPosCatalogController({ client: mock.asClient() })
    controller.setBusiness(BUSINESS)
    await flush()

    const older = deferred()
    const newer = deferred()
    mock.replies.push(older, newer, { data: [], error: null })
    const first = controller.reload()
    const second = controller.reload()
    newer.resolve({ data: [row(1, { product_name: 'Newer' })], error: null })
    assert.equal(await second, true)
    older.resolve({ data: [row(1, { product_name: 'Older' })], error: null })
    assert.equal(await first, false)
    await flush()
    assert.equal(controller.getSnapshot().products[0].productName, 'Newer')
    // 2 (first load) + 1 (older reload, stopped after its first page) + 2 (newer reload)
    assert.equal(mock.queries.length, 5, 'the superseded load stopped after its first page')
    assert.equal(mock.replies.length, 0)
  })

  it('a superseded load that fails does not mark the newer list stale', async () => {
    const mock = new MockClient().list([row(1)])
    const controller = createPosCatalogController({ client: mock.asClient() })
    controller.setBusiness(BUSINESS)
    await flush()
    const older = deferred()
    mock.replies.push(older)
    const first = controller.reload()
    mock.list([row(2)])
    assert.equal(await controller.reload(), true)
    older.reject(new Error('late failure'))
    assert.equal(await first, false)
    assert.equal(controller.getSnapshot().status, 'loaded')
    assert.deepEqual(controller.getSnapshot().products.map((p) => p.id), [pid(2)])
  })
})

describe('business switching', () => {
  it('switching clears the old list at once and never shows its late response', async () => {
    const mock = new MockClient().list([row(1)])
    const controller = createPosCatalogController({ client: mock.asClient() })
    controller.setBusiness(BUSINESS)
    await flush()
    assert.equal(controller.getSnapshot().products.length, 1)

    // A reload for the first business is still in flight when the business changes.
    const late = deferred()
    const otherPage = deferred()
    mock.replies.push(late, otherPage, { data: [], error: null })
    const lateReload = controller.reload()
    controller.setBusiness(OTHER)

    const switched = controller.getSnapshot()
    assert.equal(switched.status, 'loading')
    assert.equal(switched.businessId, OTHER)
    assert.deepEqual(switched.products, [], 'nothing from the previous business')

    late.resolve({ data: [row(1)], error: null })
    assert.equal(await lateReload, false)
    assert.equal(controller.getSnapshot().businessId, OTHER)
    assert.deepEqual(controller.getSnapshot().products, [])

    otherPage.resolve({ data: [row(7, { business_id: OTHER })], error: null })
    await flush()
    await flush()
    const loaded = controller.getSnapshot()
    assert.equal(loaded.status, 'loaded')
    assert.equal(loaded.businessId, OTHER)
    assert.deepEqual(loaded.products.map((p) => [p.id, p.businessId]), [[pid(7), OTHER]])
    assert.deepEqual(mock.queries.at(-1)?.ops.find((op) => op[1] === 'business_id'), ['eq', 'business_id', OTHER])
  })

  it('switching away from a stale list does not carry it over', async () => {
    const mock = new MockClient().list([row(1)])
    const controller = createPosCatalogController({ client: mock.asClient() })
    controller.setBusiness(BUSINESS)
    await flush()
    mock.replies.push(new Error('offline'))
    await controller.reload()
    assert.equal(controller.getSnapshot().status, 'stale')
    mock.replies.push(new Error('offline'))
    controller.setBusiness(OTHER)
    assert.deepEqual(controller.getSnapshot().products, [])
    await flush()
    assert.equal(controller.getSnapshot().status, 'error', 'a first load for the new business, not a stale refresh')
    assert.deepEqual(controller.getSnapshot().products, [])
  })

  it('switching to no business clears everything', async () => {
    const mock = new MockClient().list([row(1)])
    const controller = createPosCatalogController({ client: mock.asClient() })
    controller.setBusiness(BUSINESS)
    await flush()
    controller.setBusiness(null)
    assert.deepEqual(controller.getSnapshot(), {
      status: 'unavailable',
      businessId: null,
      products: [],
      isCurrent: false,
      message: CATALOG_MESSAGES.no_business,
    })
  })

  it('a business id in another letter case is the same business', async () => {
    const mock = new MockClient().list([row(1)])
    const controller = createPosCatalogController({ client: mock.asClient() })
    controller.setBusiness(BUSINESS.toUpperCase())
    await flush()
    assert.equal(controller.getSnapshot().status, 'loaded')
    assert.equal(controller.getSnapshot().businessId, BUSINESS)
  })
})

// ---------------------------------------------------------------------------
// Hook smoke test
// ---------------------------------------------------------------------------

describe('usePosCatalog', () => {
  it('renders the loading state and exposes search, priceOf and reload', () => {
    const mock = new MockClient()
    let result: UsePosCatalogResult | null = null
    function Probe(props: { onResult: (r: UsePosCatalogResult) => void }) {
      props.onResult(usePosCatalog(BUSINESS, { client: mock.asClient() }))
      return null
    }
    renderToString(createElement(Probe, { onResult: (r) => (result = r) }))
    const r = result as UsePosCatalogResult | null
    assert.ok(r)
    assert.equal(r.status, 'loading')
    assert.equal(r.businessId, BUSINESS)
    assert.deepEqual(r.search('x'), [])
    assert.equal(r.priceOf(pid(1)), undefined)
    assert.equal(typeof r.reload, 'function')
    assert.equal(mock.queries.length, 0, 'effects do not run during server rendering')
  })
})
