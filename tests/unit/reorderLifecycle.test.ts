// Unit tests for queueing, amending, ordering and cancelling a reorder in
// src/services/reorderService.ts.
//   node --test tests/unit/
//
// The load hook replaces src/lib/supabase.ts with a stand-in, so these tests run
// the real service functions and can never reach a real database. The stand-in has
// no tables: a direct table write would throw.

import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { beforeEach, describe, it } from 'node:test'

interface Reply {
  readonly data: unknown
  readonly error: unknown
}

let calls: { readonly name: string; readonly args: Record<string, unknown> }[] = []
let reply: Reply | Error

;(globalThis as Record<string, unknown>).reorderLifecycleClient = {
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
      source: 'export const supabase = globalThis.reorderLifecycleClient',
    }
  },
})

const { queueProductReorder, transitionReorderQueueStatus, updateReorderQueueDetails } =
  await import('../../src/services/reorderService.ts')

const BUSINESS = 'b0b0b0b0-0000-4000-8000-000000000001'
const PRODUCT = 'aaaaaaaa-0000-4000-8000-000000000001'
const REORDER = 'dddddddd-0000-4000-8000-000000000001'

/** What the functions of migration 014 return: the row without received_quantity (015). */
const ROW = {
  id: REORDER,
  business_id: BUSINESS,
  product_id: PRODUCT,
  suggested_quantity: 4.5,
  status: 'queued',
  note: 'Two bags',
  queued_by: null,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
}
const ok = (data: unknown): Reply => ({ data, error: null })
const refuse = (code: string, message = 'refused'): Reply => ({ data: null, error: { code, message } })

const queue = () =>
  queueProductReorder({ businessId: BUSINESS, productId: PRODUCT, suggestedQuantity: 4.5, note: 'Two bags' })
const amend = () =>
  updateReorderQueueDetails({
    businessId: BUSINESS, reorderId: REORDER, expectedStatus: 'ordered', suggestedQuantity: null, note: null,
  })
const cancel = () =>
  transitionReorderQueueStatus({
    businessId: BUSINESS, reorderId: REORDER, expectedStatus: 'queued', nextStatus: 'cancelled',
  })

beforeEach(() => {
  calls = []
  reply = new Error('no reply prepared')
})

describe('Reorder lifecycle requests', () => {
  it('call one function each, with exactly these arguments', async () => {
    reply = ok(ROW)
    for (const save of [queue, amend, cancel]) {
      const { item, error } = await save()
      assert.equal(error, null)
      assert.equal(item?.id, REORDER)
      assert.equal(item?.suggestedQuantity, 4.5)
      assert.equal(item?.note, 'Two bags')
    }
    assert.deepEqual(calls, [
      {
        name: 'queue_reorder_item',
        args: { p_business_id: BUSINESS, p_product_id: PRODUCT, p_suggested_quantity: 4.5, p_note: 'Two bags' },
      },
      {
        name: 'amend_reorder_item',
        args: {
          p_business_id: BUSINESS, p_reorder_id: REORDER, p_expected_status: 'ordered', p_suggested_quantity: null, p_note: null,
        },
      },
      {
        name: 'transition_reorder_item',
        args: { p_business_id: BUSINESS, p_reorder_id: REORDER, p_expected_status: 'queued', p_next_status: 'cancelled' },
      },
    ])
  })

  it('send only argument names that migration 014 declares', async () => {
    const sql = readFileSync(
      new URL('../../supabase/migrations/014_stage3a_import_batches_cost_rpcs.sql', import.meta.url), 'utf8')
    reply = ok(ROW)
    for (const save of [queue, amend, cancel]) await save()
    for (const { name, args } of calls) {
      const declared = sql.split(`CREATE FUNCTION public.${name}(`)[1].split(')\nRETURNS')[0]
      assert.deepEqual(Object.keys(args), declared.match(/\bp_\w+/g), name)
    }
  })

  it('report a product that is already queued as a duplicate', async () => {
    reply = refuse('23505')
    assert.deepEqual(await queue(), {
      item: null, error: 'This product already has an active queued reorder entry.', isDuplicateQueued: true,
    })
    reply = refuse('23503')
    assert.deepEqual(await queue(), {
      item: null, error: 'Only active products in your store can be queued for reorder.', isDuplicateQueued: false,
    })
  })

  it('report a changed status as a conflict, not as an error of the request', async () => {
    reply = ok(null)
    for (const [save, message] of [[amend, /updated or finalized in another session/], [cancel, /no longer in its previous status/]] as const) {
      const result = await save()
      assert.equal(result.item, null)
      assert.equal(result.isConflict, true)
      assert.match(result.error ?? '', message)
    }
  })

  it('never report success without a saved row', async () => {
    reply = ok(null)
    const result = await queue()
    assert.equal(result.item, null)
    assert.ok(result.error)
  })

  it('show refusals and lost connections as errors', async () => {
    for (const save of [amend, cancel]) {
      reply = refuse('42501', 'Reorder item not found or access denied.')
      assert.deepEqual(await save(), { item: null, error: 'Reorder item not found or access denied.' })
    }
    for (const save of [queue, amend, cancel]) {
      reply = refuse('55P03')
      assert.match((await save()).error ?? '', /being saved right now/)
      reply = new Error('TypeError: Failed to fetch')
      assert.match((await save()).error ?? '', /Network error/)
    }
  })
})

describe('Application source', () => {
  it('never writes reorder_queue_items directly', () => {
    const src = new URL('../../src/', import.meta.url)
    const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f))
    assert.ok(files.length > 100)
    for (const file of files) {
      const text = readFileSync(new URL(file, src), 'utf8')
      assert.doesNotMatch(text, /from\(\s*['"]reorder_queue_items['"]\s*\)\s*\.(insert|update|upsert|delete)\b/, file)
    }
  })
})
