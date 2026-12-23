// Unit tests for src/utils/productSaveOutcome.ts: what the user is told after an
// edit, above all when a response was lost.
//   node --test tests/unit/

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { ProductUpdateResult } from '../../src/services/inventoryService.ts'
import type { ProductRecord } from '../../src/types/inventory.ts'
import {
  confirmActiveState,
  confirmProductUpdate,
  type ReloadedProducts,
} from '../../src/utils/productSaveOutcome.ts'

const ID = 'rice'
const payload = {
  productName: 'Rice',
  category: 'Grocery',
  unitLabel: 'kg',
  sellingPrice: 60,
  reorderThreshold: null,
  recoveryTip: null,
  costChange: { unitCost: 42, reason: 'Supplier raised price' },
}
/** The product as saved: by default exactly what was requested. */
const saved = (changes: Partial<ProductRecord> = {}): ReloadedProducts => ({
  products: [
    { id: ID, productName: 'Rice', category: 'Grocery', unitLabel: 'kg', sellingPrice: 60, unitCost: 42, isActive: true, ...changes } as ProductRecord,
  ],
  error: null,
})
const result = (
  costState: ProductUpdateResult['costState'],
  detailsState: ProductUpdateResult['detailsState'],
  error: string | null = 'original',
): ProductUpdateResult => ({ error, costState, detailsState })

async function confirm(res: ProductUpdateResult, reloaded: ReloadedProducts) {
  let reloads = 0
  const out = await confirmProductUpdate(ID, payload, res, async () => {
    reloads += 1
    return reloaded
  })
  return { ...out, reloads }
}
const NOT_RELOADED: [string, ReloadedProducts][] = [
  ['fails', { products: [], error: 'offline' }],
  ['does not finish', null],
  ['no longer has the product', { products: [], error: null }],
]

describe('confirmed outcomes keep their message', () => {
  it('complete success', async () => {
    assert.deepEqual(await confirm(result('saved', 'saved', null), saved()), {
      error: null, costState: 'saved', detailsState: 'saved', reloads: 1,
    })
  })
  it('cost saved, details refused', async () => {
    assert.deepEqual(await confirm(result('saved', 'not_saved'), saved()), {
      error: 'original', costState: 'saved', detailsState: 'not_saved', reloads: 1,
    })
  })
  it('nothing saved: no reload is needed', async () => {
    for (const state of ['not_saved', 'not_sent'] as const) {
      assert.equal((await confirm(result('unchanged', state), saved())).reloads, 0)
    }
  })
})

describe('details with a lost response', () => {
  it('is a success when the reloaded product has all details', async () => {
    assert.deepEqual(await confirm(result('saved', 'unconfirmed'), saved()), {
      error: null, costState: 'saved', detailsState: 'saved', reloads: 1,
    })
  })
  it('shows the saved values when they differ, without calling it a failure', async () => {
    const out = await confirm(result('saved', 'unconfirmed'), saved({ sellingPrice: 55, recoveryTip: 'Discount' }))
    assert.equal(out.detailsState, 'unconfirmed')
    assert.match(out.error ?? '', /^The new unit cost was saved\. The connection was lost/)
    assert.match(out.error ?? '', /shows: selling price: 55; recovery tip: Discount\./)
    assert.doesNotMatch(out.error ?? '', /failed|were not saved/)
  })
  it('does not mention the cost when the cost was not changed', async () => {
    const out = await confirm(result('unchanged', 'unconfirmed'), saved({ sellingPrice: 55 }))
    assert.match(out.error ?? '', /^The connection was lost/)
  })
  for (const [name, reloaded] of NOT_RELOADED) {
    it(`says the outcome is not known when the reload ${name}`, async () => {
      const out = await confirm(result('saved', 'unconfirmed'), reloaded)
      assert.equal(out.detailsState, 'unconfirmed')
      assert.match(out.error ?? '', /^The new unit cost was saved\. We could not confirm whether the other details were saved\./)
      assert.match(out.error ?? '', /outcome is not known/)
    })
  }
})

describe('cost with a lost response', () => {
  it('asks to save again when the cost is there but the details were never sent', async () => {
    const out = await confirm(result('unconfirmed', 'not_sent'), saved({ sellingPrice: 55 }))
    assert.equal(out.costState, 'saved')
    assert.match(out.error ?? '', /has the new unit cost\. The other details were not sent\. Saved now: selling price: 55\./)
  })
  it('is complete when nothing else had to change', async () => {
    const out = await confirm(result('unconfirmed', 'not_sent'), saved())
    assert.deepEqual([out.error, out.costState, out.detailsState], [null, 'saved', 'saved'])
  })
  it('stays unconfirmed when the old cost is still shown, so the same key is used again', async () => {
    const out = await confirm(result('unconfirmed', 'not_sent'), saved({ unitCost: 40 }))
    assert.equal(out.costState, 'unconfirmed')
    assert.match(out.error ?? '', /still shows 40\..*will not be changed twice/)
  })
  for (const [name, reloaded] of NOT_RELOADED) {
    it(`says the outcome is not known when the reload ${name}`, async () => {
      const out = await confirm(result('unconfirmed', 'not_sent'), reloaded)
      assert.equal(out.costState, 'unconfirmed')
      assert.match(out.error ?? '', /could not confirm whether the new unit cost was saved.*outcome is not known/)
    })
  }
})

describe('archiving with a lost response', () => {
  it('uses the reloaded product', () => {
    assert.deepEqual(confirmActiveState(ID, true, saved()), { error: null, unconfirmed: false })
    assert.match(confirmActiveState(ID, false, saved()).error ?? '', /is still active/)
    assert.match(confirmActiveState(ID, false, null).error ?? '', /outcome is not known/)
  })
})
