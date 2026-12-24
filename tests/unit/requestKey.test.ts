// Unit tests for src/utils/requestKey.ts.
//   node --test tests/unit/

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createRequestKeys } from '../../src/utils/requestKey.ts'

function countingKeys() {
  let n = 0
  return createRequestKeys(() => `key-${(n += 1)}`)
}

describe('createRequestKeys', () => {
  it('gives identical details the same key', () => {
    const keys = countingKeys()
    assert.equal(keys.keyFor({ delta: 5, note: null }), 'key-1')
    assert.equal(keys.keyFor({ delta: 5, note: null }), 'key-1')
  })

  it('gives changed details a new key', () => {
    const keys = countingKeys()
    assert.equal(keys.keyFor({ delta: 5 }), 'key-1')
    assert.equal(keys.keyFor({ delta: 6 }), 'key-2')
  })

  it('returns to the earlier key when the earlier details come back', () => {
    const keys = countingKeys()
    const first = keys.keyFor({ delta: 5 })
    keys.keyFor({ delta: 6 })
    assert.equal(keys.keyFor({ delta: 5 }), first)
  })

  it('starts again after clear, so a deliberate repeat is a new request', () => {
    const keys = countingKeys()
    const first = keys.keyFor({ delta: 5 })
    keys.clear()
    assert.notEqual(keys.keyFor({ delta: 5 }), first)
  })

  it('keeps separate forms apart and makes UUIDs by default', () => {
    const a = createRequestKeys().keyFor('sample')
    const b = createRequestKeys().keyFor('sample')
    assert.match(a, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    assert.notEqual(a, b)
  })
})
