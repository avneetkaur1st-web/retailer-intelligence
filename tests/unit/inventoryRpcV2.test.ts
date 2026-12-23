// Unit tests for the saves in src/services/inventoryService.ts that carry a
// request key.
//   node --test tests/unit/
//
// The load hook replaces src/lib/supabase.ts with a stand-in, so these tests run
// the real service functions and can never reach a real database.

import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { beforeEach, describe, it } from 'node:test'

interface Reply {
  readonly data: unknown
  readonly error: unknown
}
type Call =
  | { readonly kind: 'rpc'; readonly name: string; readonly args: Record<string, unknown> }
  | { readonly kind: 'update'; readonly table: string; readonly values: Record<string, unknown> }

let calls: Call[] = []
let replies: (Reply | Error)[] = []

async function answer(call: Call): Promise<Reply> {
  calls.push(call)
  const reply = replies.shift()
  assert.ok(reply, `unexpected request: ${JSON.stringify(call)}`)
  if (reply instanceof Error) throw reply
  return reply
}

;(globalThis as Record<string, unknown>).inventoryRpcClient = {
  rpc: (name: string, args: Record<string, unknown>) => answer({ kind: 'rpc', name, args }),
  from: (table: string) => ({
    update(values: Record<string, unknown>) {
      const builder = {
        eq: () => builder,
        select: () => builder,
        single: () => answer({ kind: 'update', table, values }),
      }
      return builder
    },
  }),
}
registerHooks({
  load(url, context, nextLoad) {
    if (!url.endsWith('/src/lib/supabase.ts')) return nextLoad(url, context)
    return {
      format: 'module',
      shortCircuit: true,
      source: 'export const supabase = globalThis.inventoryRpcClient',
    }
  },
})

const {
  adjustProductStockRpc,
  createProductViaBatchRpc,
  importInventoryBatchRpc,
  setProductActiveState,
  loadSampleInventoryRpc,
  updateProductMetadata,
  UNCONFIRMED_DETAILS_MESSAGE,
  UNCONFIRMED_SAVE_MESSAGE,
} = await import('../../src/services/inventoryService.ts')

const BUSINESS = 'b0b0b0b0-0000-4000-8000-000000000001'
const PRODUCT = 'aaaaaaaa-0000-4000-8000-000000000001'
const KEY = 'cccccccc-0000-4000-8000-000000000001'
const BUSY =
  'Another change to this inventory is being saved right now. Wait a moment and try again.'

const ok = (data: unknown): Reply => ({ data, error: null })
const refuse = (code: string, message = 'refused', hint: string | null = null): Reply => ({
  data: null,
  error: { code, message, hint, details: null },
})
/** What supabase-js returns when the connection drops: no database error code. */
const LOST: Reply = {
  data: null,
  error: { code: '', message: 'TypeError: Failed to fetch', hint: '', details: '' },
}

beforeEach(() => {
  calls = []
  replies = []
})

const adjust = () =>
  adjustProductStockRpc({
    productId: PRODUCT,
    quantityDelta: 5,
    movementType: 'restock',
    note: null,
    requestKey: KEY,
  })
const ITEM = {
  sku: 'RICE-1',
  productName: 'Rice',
  category: 'Grocery',
  currentStock: 10,
  unitLabel: 'kg',
  unitCost: 40,
  sellingPrice: 55,
  unsoldDays: 0,
}
const importItems = () =>
  importInventoryBatchRpc({
    businessId: BUSINESS,
    items: [ITEM],
    existingPolicy: 'skip',
    requestKey: KEY,
  })

describe('stock adjustment', () => {
  it('calls adjust_inventory_stock_v2 with the request key', async () => {
    const saved = {
      product_id: PRODUCT,
      movement_id: KEY,
      stock_before: 1,
      stock_after: 6,
      replayed: true,
    }
    replies = [ok(saved)]
    assert.deepEqual(await adjust(), { data: saved, error: null })
    assert.deepEqual(calls, [
      {
        kind: 'rpc',
        name: 'adjust_inventory_stock_v2',
        args: {
          p_idempotency_key: KEY,
          p_product_id: PRODUCT,
          p_quantity_delta: 5,
          p_movement_type: 'restock',
          p_note: null,
        },
      },
    ])
  })
})

describe('imports', () => {
  it('calls import_inventory_batch_v2 with the request key', async () => {
    replies = [ok({ batch_id: KEY, added_count: 0, updated_count: 0, skipped_count: 0, replayed: false })]
    await importItems()
    const [call] = calls
    assert.ok(call.kind === 'rpc')
    assert.equal(call.name, 'import_inventory_batch_v2')
    assert.equal(call.args.p_idempotency_key, KEY)
    assert.equal(call.args.p_is_sample_data, false)
  })

  it('passes the key when creating one product and when loading sample data', async () => {
    replies = [
      ok({ batch_id: KEY, added_count: 1, updated_count: 0, skipped_count: 0, replayed: false }),
      ok({ batch_id: KEY, added_count: 1, updated_count: 0, skipped_count: 0, replayed: false }),
    ]
    await createProductViaBatchRpc(
      BUSINESS,
      {
        sku: 'RICE-1',
        productName: 'Rice',
        category: 'Grocery',
        unitLabel: 'kg',
        unitCost: 40,
        sellingPrice: 55,
        initialStock: 10,
      },
      KEY,
    )
    await loadSampleInventoryRpc(BUSINESS, KEY)
    for (const call of calls) {
      assert.ok(call.kind === 'rpc')
      assert.equal(call.name, 'import_inventory_batch_v2')
      assert.equal(call.args.p_idempotency_key, KEY)
    }
    assert.equal(calls.length, 2)
  })
})

describe('errors of saves with a request key', () => {
  const saves = [
    { name: 'adjustment', run: adjust },
    { name: 'import', run: importItems },
  ]
  for (const { name, run } of saves) {
    for (const code of ['55P03', '40P01', '40001']) {
      it(`${name}: ${code} means busy`, async () => {
        replies = [refuse(code)]
        assert.equal((await run()).error, BUSY)
      })
    }

    it(`${name}: a key used for other details is explained`, async () => {
      replies = [refuse('22023', 'This idempotency key was already used.', 'idempotency_key_conflict')]
      assert.match((await run()).error ?? '', /^An earlier attempt was already saved/)
    })

    it(`${name}: a lost response is never reported as a failure`, async () => {
      replies = [LOST, new TypeError('Failed to fetch')]
      for (let i = 0; i < 2; i += 1) {
        const res = await run()
        assert.equal(res.error, UNCONFIRMED_SAVE_MESSAGE)
        assert.equal(res.unconfirmed, true)
      }
    })

    it(`${name}: another refusal keeps the database message`, async () => {
      replies = [refuse('22023', 'Resulting stock must be between 0 and 999999999.999.')]
      assert.equal((await run()).error, 'Resulting stock must be between 0 and 999999999.999.')
    })
  }
})

describe('updateProductMetadata', () => {
  const details = {
    productName: 'Rice',
    category: 'Grocery',
    unitLabel: 'kg',
    sellingPrice: 55,
    reorderThreshold: null,
    recoveryTip: null,
  }
  const costChange = { unitCost: 42.5, reason: 'Supplier raised price' }
  const save = (change: typeof costChange | null) =>
    updateProductMetadata(BUSINESS, PRODUCT, { ...details, costChange: change }, KEY)

  it('saves only the details when the cost stays the same', async () => {
    replies = [ok({ id: PRODUCT })]
    assert.deepEqual(await save(null), { error: null, costState: 'unchanged', detailsState: 'saved' })
    assert.equal(calls.length, 1)
    const [call] = calls
    assert.ok(call.kind === 'update')
    assert.equal(call.table, 'products')
    assert.equal('unit_cost' in call.values, false)
  })

  it('saves the cost first, then the details without the cost', async () => {
    replies = [ok({ replayed: false }), ok({ id: PRODUCT })]
    assert.deepEqual(await save(costChange), { error: null, costState: 'saved', detailsState: 'saved' })
    assert.deepEqual(calls[0], {
      kind: 'rpc',
      name: 'update_product_unit_cost',
      args: {
        p_product_id: PRODUCT,
        p_idempotency_key: KEY,
        p_new_unit_cost: 42.5,
        p_reason: 'Supplier raised price',
      },
    })
    const second = calls[1]
    assert.ok(second.kind === 'update')
    assert.equal('unit_cost' in second.values, false)
  })

  it('sends nothing else when the cost is refused', async () => {
    replies = [refuse('55P03')]
    assert.deepEqual(await save(costChange), { error: BUSY, costState: 'unchanged', detailsState: 'not_sent' })
    assert.equal(calls.length, 1)
  })

  it('reports an unknown cost when the response is lost', async () => {
    replies = [LOST]
    assert.deepEqual(await save(costChange), {
      error: UNCONFIRMED_SAVE_MESSAGE,
      costState: 'unconfirmed',
      detailsState: 'not_sent',
    })
    assert.equal(calls.length, 1)
  })

  it('says so when only the cost was saved', async () => {
    replies = [ok({ replayed: false }), refuse('42501', 'Not allowed.')]
    assert.deepEqual(await save(costChange), {
      error: 'The new unit cost was saved, but the other details were not. Not allowed.',
      costState: 'saved',
      detailsState: 'not_saved',
    })
  })

  it('continues when the product already has this cost', async () => {
    replies = [refuse('22023', 'The new unit cost equals the current unit cost.', 'cost_unchanged'), ok({ id: PRODUCT })]
    assert.deepEqual(await save(costChange), { error: null, costState: 'saved', detailsState: 'saved' })
    assert.equal(calls.length, 2)
  })

  const lostReplies: [string, Reply | Error][] = [
    ['a dropped connection', LOST],
    ['an exception', new TypeError('Failed to fetch')],
    ['a gateway error page', { data: null, error: { message: '504 Gateway Time-out' } }],
    ['a server that lost the outcome (08006)', refuse('08006')],
    ['a server that lost the outcome (40003)', refuse('40003')],
    ['a server that lost the outcome (PGRST001)', refuse('PGRST001')],
  ]
  for (const [name, reply] of lostReplies) {
    it(`does not call the details failed, or repeat them, after ${name}`, async () => {
      replies = [ok({ replayed: false }), reply]
      assert.deepEqual(await save(costChange), {
        error: UNCONFIRMED_DETAILS_MESSAGE,
        costState: 'saved',
        detailsState: 'unconfirmed',
      })
      assert.equal(calls.length, 2)
    })
  }

  it('treats an API error code as a definite refusal', async () => {
    replies = [refuse('PGRST116', 'No rows')]
    assert.equal((await save(null)).detailsState, 'not_saved')
  })
})

describe('setProductActiveState', () => {
  it('separates a refusal from a lost response', async () => {
    replies = [refuse('42501', 'Not allowed.'), LOST, ok({ id: PRODUCT })]
    const run = () => setProductActiveState(BUSINESS, PRODUCT, false)
    assert.deepEqual(await run(), { error: 'Not allowed.', unconfirmed: false })
    assert.deepEqual(await run(), { error: UNCONFIRMED_DETAILS_MESSAGE, unconfirmed: true })
    assert.deepEqual(await run(), { error: null, unconfirmed: false })
  })
})
