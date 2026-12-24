// Unit tests for receiving reorders in parts (src/services/reorderService.ts and
// remainingReorderQuantity).
//   node --test tests/unit/
//
// The load hook replaces src/lib/supabase.ts with a stand-in, so these tests run
// the real service function and can never reach a real database.

import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { beforeEach, describe, it } from 'node:test'

let calls: { name: string; args: Record<string, unknown> }[] = []
let reply: { data: unknown; error: unknown } | Error

;(globalThis as Record<string, unknown>).reorderReceiptClient = {
  rpc: async (name: string, args: Record<string, unknown>) => {
    calls.push({ name, args })
    if (reply instanceof Error) throw reply
    return reply
  },
}
registerHooks({
  load(url, context, nextLoad) {
    if (!url.endsWith('/src/lib/supabase.ts')) return nextLoad(url, context)
    return {
      format: 'module',
      shortCircuit: true,
      source: 'export const supabase = globalThis.reorderReceiptClient',
    }
  },
})

const { receiveReorderItemRpc } = await import('../../src/services/reorderService.ts')
const { UNCONFIRMED_SAVE_MESSAGE } = await import('../../src/services/inventoryService.ts')
const { recordStockReceipt } = await import('../../src/services/stockReceiptService.ts')
const { remainingReorderQuantity } = await import('../../src/utils/inventoryAnalytics.ts')
const { validPurchaseCost } = await import('../../src/utils/productValidation.ts')

const request = { requestKey: 'key-1', reorderId: 'reorder-1', receivedQuantity: 4, note: 'First box' }
const refusal = (code: string, message: string) => ({ data: null, error: { code, message } })

describe('receiveReorderItemRpc', () => {
  beforeEach(() => {
    calls = []
  })

  it('sends the request key and returns what is still expected', async () => {
    reply = {
      data: {
        reorder_id: 'reorder-1', product_id: 'product-1', movement_id: 'movement-1',
        stock_before: '10.000', stock_after: '14.000', quantity: '4.000',
        remaining_quantity: '6.000', status: 'ordered', replayed: false,
      },
      error: null,
    }
    const { result, error } = await receiveReorderItemRpc(request)
    assert.equal(error, null)
    assert.deepEqual(calls, [{
      name: 'receive_reorder_item_v2',
      args: { p_idempotency_key: 'key-1', p_reorder_id: 'reorder-1', p_received_quantity: 4, p_note: 'First box' },
    }])
    assert.deepEqual(result, {
      reorderId: 'reorder-1', productId: 'product-1', movementId: 'movement-1',
      stockBefore: 10, stockAfter: 14, quantity: 4, remainingQuantity: 6, status: 'ordered', replayed: false,
    })
  })

  it('sends the selected purchase unit and explicit zero cost through the cost-aware overload', async () => {
    reply = refusal('22023', 'Test refusal')
    await receiveReorderItemRpc({ ...request, purchaseUnitId: 'unit-1', purchaseUnitCost: 0 })
    assert.deepEqual(calls[0]?.args, {
      p_idempotency_key: 'key-1', p_reorder_id: 'reorder-1', p_received_quantity: 4,
      p_note: 'First box', p_purchase_unit_id: 'unit-1', p_purchase_unit_cost: 0,
    })
  })

  it('shows the reason when the database refuses the receipt', async () => {
    reply = refusal('22023', 'Only 3.000 of this reorder is still expected.')
    const outcome = await receiveReorderItemRpc(request)
    assert.equal(outcome.result, null)
    assert.equal(outcome.error, 'Only 3.000 of this reorder is still expected.')
    assert.equal(outcome.unconfirmed, false)
  })

  for (const [name, answer] of [
    ['the connection is lost', new TypeError('fetch failed')],
    ['the answer is empty', { data: null, error: null }],
  ] as const) {
    it(`says the outcome is unknown when ${name}, and does not repeat the call`, async () => {
      reply = answer
      const outcome = await receiveReorderItemRpc(request)
      assert.equal(outcome.result, null)
      assert.equal(outcome.error, UNCONFIRMED_SAVE_MESSAGE)
      assert.equal(outcome.unconfirmed, true)
      assert.equal(calls.length, 1)
    })
  }
})

describe('remainingReorderQuantity', () => {
  it('subtracts what has arrived, without rounding noise', () => {
    assert.equal(remainingReorderQuantity({ suggestedQuantity: 10, receivedQuantity: 0 }), 10)
    assert.equal(remainingReorderQuantity({ suggestedQuantity: 0.3, receivedQuantity: 0.1 }), 0.2)
    assert.equal(remainingReorderQuantity({ suggestedQuantity: 5, receivedQuantity: 5 }), 0)
  })
  it('does not invent a remaining quantity for a pre-015 completed reorder', () => {
    assert.equal(remainingReorderQuantity({ suggestedQuantity: 10, receivedQuantity: 0, receivedQuantityKnown: false }), null)
  })
  it('is unknown for a reorder without a quantity', () => {
    assert.equal(remainingReorderQuantity({ suggestedQuantity: null, receivedQuantity: 0 }), null)
  })
})

describe('recordStockReceipt', () => {
  it('preserves cost, conversion and request key and maps the confirmed stock quantity', async () => {
    calls = []
    reply = { data: { quantity: '5.000', replayed: false }, error: null }
    const result = await recordStockReceipt({
      requestKey: 'receipt-key', productId: 'product-1', quantity: 2.5,
      note: null, purchaseUnitId: 'sack', purchaseUnitCost: 120,
    })
    assert.deepEqual(calls, [{ name: 'record_stock_receipt', args: {
      p_idempotency_key: 'receipt-key', p_product_id: 'product-1', p_received_quantity: 2.5,
      p_note: null, p_purchase_unit_id: 'sack', p_purchase_unit_cost: 120,
    }}])
    assert.deepEqual(result, { result: { quantity: 5, replayed: false }, error: null })
  })
})

describe('receipt price validation', () => {
  it('accepts explicit zero and paise precision without accepting blank, fractional paise or overflow', () => {
    for (const value of ['0', '0.01', '120.50', '999999999.99']) assert.equal(validPurchaseCost(value), true)
    for (const value of ['', '-1', '1.001', 'NaN', '1e3', '1000000000']) assert.equal(validPurchaseCost(value), false)
  })
})
