// Unit tests for the cost-change reason (src/utils/costChangeReason.ts) and the
// edit rules in src/utils/productValidation.ts.
//   node --test tests/unit/

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import type { ProductFormInput } from '../../src/types/inventory.ts'
import {
  isInvisibleCharacter,
  isReasonSpace,
  normalizeCostChangeReason,
} from '../../src/utils/costChangeReason.ts'
import { isUnitCostChange, validateProductForm } from '../../src/utils/productValidation.ts'

const form = (changes: Partial<ProductFormInput> = {}): ProductFormInput => ({
  sku: 'RICE-1',
  productName: 'Rice',
  category: 'Grocery',
  unitLabel: 'kg',
  unitCost: '40',
  sellingPrice: '55',
  initialStock: '10',
  reorderThreshold: '',
  recoveryTip: '',
  costChangeReason: '',
  ...changes,
})

describe('normalizeCostChangeReason', () => {
  const accepted: [string, string, string][] = [
    ['plain text', 'Supplier raised price', 'Supplier raised price'],
    ['exactly 5 characters', 'abcde', 'abcde'],
    ['exactly 300 characters', 'x'.repeat(300), 'x'.repeat(300)],
    ['300 characters plus outer spaces', ` ${'x'.repeat(300)}\n`, 'x'.repeat(300)],
    ['no-break and ideographic spaces around it', '\u00a0\u3000price up\u2003', 'price up'],
    ['an invisible character inside, which is kept', 'price\u200bup', 'price\u200bup'],
    ['300 emoji, counted as characters', '\u{1f600}'.repeat(300), '\u{1f600}'.repeat(300)],
    ['Hindi text', '\u0915\u0940\u092e\u0924 \u092c\u0922\u093c\u0940', '\u0915\u0940\u092e\u0924 \u092c\u0922\u093c\u0940'],
  ]
  for (const [name, raw, stored] of accepted) {
    it(`accepts ${name}`, () => assert.equal(normalizeCostChangeReason(raw), stored))
  }

  const refused: [string, string][] = [
    ['an empty reason', ''],
    ['only spaces', '        '],
    ['4 characters', 'abcd'],
    ['4 characters padded with spaces', '   abcd   '],
    ['5 invisible characters', '\u200b'.repeat(5)],
    ['4 visible characters padded with invisible ones', 'abcd\u200b\u200b'],
    ['spaces hidden behind invisible characters', '\u200b   abcd   \u200b'],
    ['301 characters', 'x'.repeat(301)],
  ]
  for (const [name, raw] of refused) {
    it(`refuses ${name}`, () => assert.equal(normalizeCostChangeReason(raw), null))
  }
})

describe('the database uses the same character lists', () => {
  const sql = readFileSync(
    new URL('../../supabase/migrations/014_stage3a_import_batches_cost_rpcs.sql', import.meta.url),
    'utf8',
  )
  const trimPatterns = [...sql.matchAll(/'\^\[(\[:space:\][^\]]*)\]\+\|\[(\[:space:\][^\]]*)\]\+\$'/g)]
  const invisiblePatterns = [...sql.matchAll(/'\[(\\u0001-[^\]]*)\]'/g)]

  /** The code points named by \uXXXX and \uXXXX-\uXXXX in a SQL pattern. */
  function codePoints(pattern: string): Set<number> {
    const found = new Set<number>()
    for (const [, first, last] of pattern.matchAll(/\\u([0-9A-F]{4})(?:-\\u([0-9A-F]{4}))?/g)) {
      for (let c = parseInt(first, 16); c <= parseInt(last ?? first, 16); c += 1) found.add(c)
    }
    return found
  }

  const differences = (expected: Set<number>, actual: (char: string) => boolean) => {
    const wrong: string[] = []
    // U+0000 cannot be stored in PostgreSQL text, and surrogates are not characters.
    for (let c = 1; c <= 0x1ffff; c += 1) {
      if (c >= 0xd800 && c <= 0xdfff) continue
      if (expected.has(c) !== actual(String.fromCodePoint(c))) wrong.push(c.toString(16))
    }
    return wrong
  }

  it('finds the patterns in both the function and the table rule', () => {
    assert.equal(trimPatterns.length, 3)
    assert.equal(invisiblePatterns.length, 2)
    assert.equal(new Set(trimPatterns.flatMap(([, a, b]) => [a, b])).size, 1)
    assert.equal(new Set(invisiblePatterns.map(([, a]) => a)).size, 1)
  })

  it('trims the same spaces', () => {
    const spaces = codePoints(trimPatterns[0][1])
    // [:space:] in every PostgreSQL locale: tab, LF, VT, FF, CR and space.
    for (const c of [9, 10, 11, 12, 13, 32]) spaces.add(c)
    assert.deepEqual(differences(spaces, isReasonSpace), [])
  })

  it('ignores the same invisible characters', () => {
    assert.deepEqual(
      differences(codePoints(invisiblePatterns[0][1]), isInvisibleCharacter),
      [],
    )
  })
})

describe('editing a product', () => {
  it('needs no reason when the cost stays the same, however it is written', () => {
    for (const unitCost of ['40', '40.00', ' 40.0 ']) {
      const { data, error } = validateProductForm(form({ unitCost }), 'edit', 40)
      assert.equal(error, null)
      assert.equal(data?.costChange, null)
    }
  })

  it('needs a reason when the cost changes', () => {
    const { data, error } = validateProductForm(form({ unitCost: '42' }), 'edit', 40)
    assert.equal(data, null)
    assert.equal(error, 'Enter a reason for the new unit cost (5 to 300 characters).')
  })

  it('returns the new cost with the trimmed reason', () => {
    const { data } = validateProductForm(
      form({ unitCost: '42.50', costChangeReason: '  Supplier raised price ' }),
      'edit',
      40,
    )
    assert.deepEqual(data?.costChange, { unitCost: 42.5, reason: 'Supplier raised price' })
    assert.equal('unitCost' in (data ?? {}), false)
  })

  it('treats every cost as a change while the saved cost is unknown', () => {
    assert.equal(isUnitCostChange('40', null), true)
    assert.notEqual(validateProductForm(form(), 'edit', null).error, null)
  })

  it('does not ask for a reason while the cost is not a number', () => {
    assert.equal(isUnitCostChange('', 40), false)
    assert.equal(isUnitCostChange('abc', 40), false)
  })

  it('creates a product without a reason', () => {
    const { data, error } = validateProductForm(form(), 'create')
    assert.equal(error, null)
    assert.equal(data?.unitCost, 40)
  })
})
