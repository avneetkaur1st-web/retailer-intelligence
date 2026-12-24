// Unit tests for the paged reads in src/services/inventoryService.ts and
// src/services/reorderService.ts.
// Run with Node's built-in test runner (no extra dependencies):
//   node --test tests/unit/
//
// Both services import src/lib/supabase.ts, which needs Vite's import.meta.env.
// The load hook below replaces that one module with a stand-in, so these tests
// run the real service functions and can never reach a real database.

import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { beforeEach, describe, it } from 'node:test'

type Row = Record<string, unknown>
type Op = readonly [string, ...unknown[]]
interface Reply {
  readonly data: unknown
  readonly error: unknown
}
interface Query {
  readonly table: string
  readonly ops: Op[]
}

let queries: Query[] = []
let respond: (from: number, to: number, page: number) => Reply = () => ({ data: [], error: null })

const client = {
  from(table: string) {
    const query: Query = { table, ops: [] }
    const page = queries.push(query) - 1
    const record =
      (name: string) =>
      (...args: unknown[]) => {
        query.ops.push([name, ...args])
        return builder
      }
    const builder = {
      select: record('select'),
      eq: record('eq'),
      order: record('order'),
      range: record('range'),
      then(onFulfilled: (reply: Reply) => unknown, onRejected: (error: unknown) => unknown) {
        const range = query.ops.find(([name]) => name === 'range')
        return new Promise<Reply>((resolve) => {
          assert.ok(range, 'every request must ask for a range')
          resolve(respond(range[1] as number, range[2] as number, page))
        }).then(onFulfilled, onRejected)
      },
    }
    return builder
  },
}

;(globalThis as Record<string, unknown>).inventoryPagingClient = client
registerHooks({
  load(url, context, nextLoad) {
    if (!url.endsWith('/src/lib/supabase.ts')) return nextLoad(url, context)
    return {
      format: 'module',
      shortCircuit: true,
      source: 'export const supabase = globalThis.inventoryPagingClient',
    }
  },
})

const { fetchBusinessProducts } = await import('../../src/services/inventoryService.ts')
const { fetchBusinessReorderQueue } = await import('../../src/services/reorderService.ts')

const BUSINESS = 'b0b0b0b0-0000-4000-8000-000000000001'
const rowId = (n: number) => `aaaaaaaa-0000-4000-8000-${n.toString(16).padStart(12, '0')}`

const productRow = (n: number): Row => ({
  id: rowId(n),
  business_id: BUSINESS,
  sku: `SKU-${n}`,
  product_name: `Product ${n}`,
  unit_cost: '10.50',
  current_stock: '5.000',
})
const reorderRow = (n: number): Row => ({
  id: rowId(n),
  business_id: BUSINESS,
  product_id: rowId(n),
  suggested_quantity: '2.000',
  received_quantity: '0.000',
  status: 'queued',
})

/** Serves `rows` like the API does, never more than `serverLimit` at a time. */
function serve(rows: readonly Row[], serverLimit = 1000) {
  respond = (from, to) => ({
    data: rows.slice(from, Math.min(to + 1, from + serverLimit)),
    error: null,
  })
}

const services = [
  {
    name: 'fetchBusinessProducts',
    table: 'v_products_with_aging',
    orders: [
      ['order', 'product_name', { ascending: true }],
      ['order', 'id', { ascending: true }],
    ],
    makeRow: productRow,
    load: async () => {
      const { products, error } = await fetchBusinessProducts(BUSINESS)
      return { items: products, error }
    },
  },
  {
    name: 'fetchBusinessReorderQueue',
    table: 'reorder_queue_items',
    orders: [
      ['order', 'created_at', { ascending: false }],
      ['order', 'id', { ascending: true }],
    ],
    makeRow: reorderRow,
    load: () => fetchBusinessReorderQueue(BUSINESS),
  },
]

for (const { name, table, orders, makeRow, load } of services) {
  const make = (count: number) => Array.from({ length: count }, (_, n) => makeRow(n))
  const ranges = () => queries.map(({ ops }) => ops.find(([op]) => op === 'range')?.slice(1))

  describe(name, () => {
    beforeEach(() => {
      queries = []
    })

    const expectComplete = async (count: number) => {
      const { items, error } = await load()
      assert.equal(error, null)
      assert.deepEqual(
        items.map((item) => item.id),
        Array.from({ length: count }, (_, n) => rowId(n)),
        'every record once, in server order',
      )
    }

    it('returns an empty list when there are no records', async () => {
      serve([])
      await expectComplete(0)
      assert.equal(queries.length, 1)
    })

    it('loads exactly 1,000 records', async () => {
      serve(make(1000))
      await expectComplete(1000)
      assert.deepEqual(ranges(), [[0, 999], [1000, 1999]])
    })

    it('loads more than 1,000 records', async () => {
      serve(make(1001))
      await expectComplete(1001)
    })

    it('loads several pages, each with the same filter and fixed order', async () => {
      serve(make(2500))
      await expectComplete(2500)
      assert.deepEqual(ranges(), [[0, 999], [1000, 1999], [2000, 2999], [2500, 3499]])
      for (const query of queries) {
        assert.equal(query.table, table)
        assert.deepEqual(query.ops.filter(([op]) => op === 'eq'), [['eq', 'business_id', BUSINESS]])
        assert.deepEqual(query.ops.filter(([op]) => op === 'order'), orders)
      }
    })

    it('is not cut short by a lower server row limit', async () => {
      serve(make(1200), 500)
      await expectComplete(1200)
    })

    const failsOnSecondPage = async (reply: () => Reply, message: RegExp) => {
      const rows = make(1000)
      respond = (_from, _to, page) => (page === 0 ? { data: rows, error: null } : reply())
      const { items, error } = await load()
      assert.deepEqual(items, [], 'no partial list')
      assert.match(error ?? '', message)
      assert.equal(queries.length, 2, 'stops at the failed page')
    }

    it('fails completely when a later page returns an error', () =>
      failsOnSecondPage(() => ({ data: null, error: { code: '42501', message: 'denied' } }), /^denied$/))

    it('fails completely when a later request is rejected', () =>
      failsOnSecondPage(() => {
        throw new TypeError('Failed to fetch')
      }, /^Network error/))

    it('fails completely when a later page is not a list', () =>
      failsOnSecondPage(() => ({ data: null, error: null }), /could not be loaded reliably/))

    it('fails completely when the list changes and a record repeats', () =>
      failsOnSecondPage(() => ({ data: [makeRow(999)], error: null }), /changed while loading/))
  })
}
