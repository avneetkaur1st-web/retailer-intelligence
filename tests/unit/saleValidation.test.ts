// Unit tests for src/utils/saleValidation.ts.
// Run with Node's built-in test runner (no extra dependencies):
//   node --test tests/unit/

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { PaymentMethod, SaleDraft, SaleDraftLine } from '../../src/types/sales.ts'
import {
  MAX_SALE_LINES,
  buildRecordSalePayload,
  countCodePoints,
  errorsForField,
  normalizePhone,
  trimSpacesLikePostgres,
  validateSaleDraft,
  type SaleValidationCode,
  type SaleValidationIssue,
  type SaleValidationResult,
  type ValidatedSale,
} from '../../src/utils/saleValidation.ts'

const P1 = '11111111-1111-4111-8111-111111111111'
const P2 = '22222222-2222-4222-8222-222222222222'
const P3 = '33333333-3333-4333-8333-333333333333'
const BUSINESS = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const KEY = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'

/** Distinct valid UUID for line n (1-based). */
function productId(n: number): string {
  return `9a1e5000-0000-4000-8001-${n.toString(16).padStart(12, '0')}`
}

function draft(overrides: Partial<SaleDraft> = {}): SaleDraft {
  return {
    paymentMethod: 'cash',
    lines: [{ productId: P1, quantityInput: '1' }],
    customerName: '',
    customerPhone: '',
    note: '',
    ...overrides,
  }
}

function lines(count: number): SaleDraftLine[] {
  return Array.from({ length: count }, (_, i) => ({ productId: productId(i + 1), quantityInput: '1' }))
}

function valid(result: SaleValidationResult): ValidatedSale {
  if (!result.ok) {
    assert.fail(`expected valid, got: ${result.errors.map((e) => e.code).join(', ')}`)
  }
  return result.value
}

function errors(result: SaleValidationResult): readonly SaleValidationIssue[] {
  assert.equal(result.ok, false, 'expected validation errors')
  return result.ok ? [] : result.errors
}

function codes(result: SaleValidationResult): SaleValidationCode[] {
  return errors(result).map((e) => e.code)
}

function onlyError(result: SaleValidationResult, code: SaleValidationCode, line?: number) {
  const list = errors(result)
  assert.equal(list.length, 1, `expected one error, got: ${list.map((e) => e.code).join(', ')}`)
  assert.equal(list[0].code, code)
  assert.equal(list[0].line, line)
  assert.ok(list[0].message.length > 0)
}

describe('payment methods', () => {
  for (const method of ['cash', 'upi', 'card'] as const) {
    it(`${method} without customer details is valid`, () => {
      const sale = valid(validateSaleDraft(draft({ paymentMethod: method })))
      assert.equal(sale.paymentMethod, method)
      assert.equal(sale.customerName, null)
      assert.equal(sale.customerPhone, null)
      assert.equal(sale.note, null)
    })
  }

  it('credit with a customer name is valid', () => {
    const sale = valid(validateSaleDraft(draft({ paymentMethod: 'credit', customerName: 'Ramesh' })))
    assert.equal(sale.paymentMethod, 'credit')
    assert.equal(sale.customerName, 'Ramesh')
  })

  it('credit without a customer name is rejected', () => {
    onlyError(validateSaleDraft(draft({ paymentMethod: 'credit' })), 'customer_name_required_for_credit')
  })

  it('credit with a blank (spaces only) name is rejected', () => {
    const result = validateSaleDraft(draft({ paymentMethod: 'credit', customerName: '    ' }))
    onlyError(result, 'customer_name_required_for_credit')
    assert.equal(errorsForField(errors(result), 'customerName').length, 1)
  })

  for (const bad of ['Cash', ' cash', 'khata', '', 'bank']) {
    it(`unknown or non-canonical method ${JSON.stringify(bad)} is rejected`, () => {
      onlyError(
        validateSaleDraft(draft({ paymentMethod: bad as PaymentMethod })),
        'payment_method_invalid',
      )
    })
  }
})

describe('customer name', () => {
  it('trims surrounding spaces', () => {
    assert.equal(valid(validateSaleDraft(draft({ customerName: '  Asha Devi  ' }))).customerName, 'Asha Devi')
  })

  it('trims only spaces, like PostgreSQL btrim', () => {
    assert.equal(trimSpacesLikePostgres('  a b  '), 'a b')
    assert.equal(trimSpacesLikePostgres(' a '), ' a ')
    assert.equal(trimSpacesLikePostgres('\ta\t'), '\ta\t')
  })

  it('blank name on a paid sale becomes null', () => {
    assert.equal(valid(validateSaleDraft(draft({ customerName: '   ' }))).customerName, null)
  })

  it('accepts exactly 120 characters', () => {
    const name = 'a'.repeat(120)
    assert.equal(valid(validateSaleDraft(draft({ customerName: name }))).customerName, name)
  })

  it('accepts 120 characters with surrounding spaces', () => {
    const name = 'a'.repeat(120)
    assert.equal(valid(validateSaleDraft(draft({ customerName: `  ${name}  ` }))).customerName, name)
  })

  it('rejects 121 characters', () => {
    onlyError(validateSaleDraft(draft({ customerName: 'a'.repeat(121) })), 'customer_name_too_long')
  })

  it('counts code points like char_length (emoji and Devanagari)', () => {
    assert.equal(countCodePoints('😀'), 1)
    assert.equal(countCodePoints('राम'), 3)
    valid(validateSaleDraft(draft({ customerName: '😀'.repeat(120) })))
    onlyError(validateSaleDraft(draft({ customerName: '😀'.repeat(121) })), 'customer_name_too_long')
  })

  it('rejects control characters and lone surrogates', () => {
    for (const bad of ['A\tB', 'A\nB', 'A\u0000B', 'A\u007fB', 'A\ud800B']) {
      onlyError(validateSaleDraft(draft({ customerName: bad })), 'customer_name_invalid_characters')
    }
  })
})

describe('customer phone', () => {
  const validCases: Array<[string, string | null]> = [
    ['', null],
    ['   ', null],
    ['()-', null],
    ['9876543210', '9876543210'],
    ['+919876543210', '+919876543210'],
    ['+91 98765 43210', '+919876543210'],
    ['(022) 2345-6789', '02223456789'],
    ['98765\t43210', '9876543210'],
    ['98765\n43210\r', '9876543210'],
    ['98765\v4321\f0', '9876543210'],
    ['123456', '123456'],
    ['123456789012345', '123456789012345'],
    ['+123456789012345', '+123456789012345'],
  ]
  for (const [input, expected] of validCases) {
    it(`accepts ${JSON.stringify(input)} -> ${JSON.stringify(expected)}`, () => {
      assert.deepEqual(normalizePhone(input), { ok: true, value: expected })
      assert.equal(valid(validateSaleDraft(draft({ customerPhone: input }))).customerPhone, expected)
    })
  }

  const invalidCases: Array<[string, string]> = [
    ['12345', 'five digits'],
    ['1234567890123456', 'sixteen digits'],
    ['+', 'plus only'],
    ['++919876543210', 'double plus'],
    ['91+9876543210', 'plus not first'],
    ['98765.43210', 'full stop'],
    ['98765/43210', 'slash'],
    ['[022]23456789', 'square brackets'],
    ['{022}23456789', 'curly brackets'],
    ['98765_43210', 'underscore'],
    ['98765 43210', 'no-break space'],
    ['98765 43210', 'thin space'],
    ['98765　43210', 'ideographic space'],
    ['98765 43210', 'narrow no-break space'],
    ['98765–43210', 'en dash'],
    ['98765—43210', 'em dash'],
    ['98765−43210', 'minus sign'],
    ['९८७६५४३२१०', 'Devanagari digits'],
    ['９８７６５４３２１０', 'full-width digits'],
    ['98765abcde', 'letters'],
    ['tel:9876543210', 'prefix'],
  ]
  for (const [input, label] of invalidCases) {
    it(`rejects ${label}`, () => {
      assert.deepEqual(normalizePhone(input), { ok: false })
      onlyError(validateSaleDraft(draft({ customerPhone: input })), 'customer_phone_invalid')
    })
  }
})

describe('note', () => {
  it('trims surrounding spaces and keeps line breaks inside', () => {
    assert.equal(valid(validateSaleDraft(draft({ note: '  Deliver\nafter 5pm  ' }))).note, 'Deliver\nafter 5pm')
  })

  it('blank note becomes null', () => {
    assert.equal(valid(validateSaleDraft(draft({ note: '     ' }))).note, null)
  })

  it('accepts exactly 300 characters', () => {
    assert.equal(valid(validateSaleDraft(draft({ note: 'n'.repeat(300) }))).note?.length, 300)
  })

  it('rejects 301 characters', () => {
    onlyError(validateSaleDraft(draft({ note: 'n'.repeat(301) })), 'note_too_long')
  })

  it('allows tab and carriage return, rejects NUL and other controls', () => {
    valid(validateSaleDraft(draft({ note: 'a\tb\r\nc' })))
    for (const bad of ['a\u0000b', 'a\u0007b', 'a\u001bb', 'a\u007fb', 'a\udc00b']) {
      onlyError(validateSaleDraft(draft({ note: bad })), 'note_invalid_characters')
    }
  })
})

describe('cart lines: count', () => {
  it('rejects an empty cart', () => {
    const result = validateSaleDraft(draft({ lines: [] }))
    onlyError(result, 'lines_empty')
    assert.equal(errorsForField(errors(result), 'lines').length, 1)
  })

  it('accepts exactly 200 lines', () => {
    const sale = valid(validateSaleDraft(draft({ lines: lines(MAX_SALE_LINES) })))
    assert.equal(sale.lines.length, 200)
  })

  it('rejects 201 lines', () => {
    onlyError(validateSaleDraft(draft({ lines: lines(MAX_SALE_LINES + 1) })), 'lines_too_many')
  })
})

describe('cart lines: product ids', () => {
  it('accepts upper-case UUIDs and sends them lower-case', () => {
    const sale = valid(validateSaleDraft(draft({ lines: [{ productId: P1.toUpperCase(), quantityInput: '1' }] })))
    assert.equal(sale.lines[0].productId, P1)
  })

  const invalid: Array<[string, string]> = [
    ['not-a-uuid', 'plain text'],
    ['11111111111141118111111111111111', 'no hyphens'],
    ['{11111111-1111-4111-8111-111111111111}', 'braces'],
    [' 11111111-1111-4111-8111-111111111111', 'leading space'],
    ['11111111-1111-4111-8111-11111111111', 'too short'],
    ['g1111111-1111-4111-8111-111111111111', 'non-hex'],
  ]
  for (const [input, label] of invalid) {
    it(`rejects ${label}`, () => {
      onlyError(
        validateSaleDraft(draft({ lines: [{ productId: input, quantityInput: '1' }] })),
        'line_product_invalid',
        1,
      )
    })
  }

  it('rejects a missing product id', () => {
    onlyError(validateSaleDraft(draft({ lines: [{ productId: '', quantityInput: '1' }] })), 'line_product_missing', 1)
  })

  it('rejects duplicate product ids on the later line', () => {
    const result = validateSaleDraft(
      draft({
        lines: [
          { productId: P1, quantityInput: '1' },
          { productId: P2, quantityInput: '1' },
          { productId: P1, quantityInput: '2' },
        ],
      }),
    )
    onlyError(result, 'line_product_duplicate', 3)
    assert.match(errors(result)[0].message, /line 1/)
    assert.equal(errorsForField(errors(result), 'lines', 3).length, 1)
    assert.equal(errorsForField(errors(result), 'lines', 1).length, 0)
  })

  it('treats ids differing only in letter case as duplicates', () => {
    const id = 'abcdefab-cdef-4abc-8def-abcdefabcdef'
    onlyError(
      validateSaleDraft(
        draft({
          lines: [
            { productId: id, quantityInput: '1' },
            { productId: id.toUpperCase(), quantityInput: '1' },
          ],
        }),
      ),
      'line_product_duplicate',
      2,
    )
  })
})

describe('cart lines: quantities', () => {
  const validCases: Array<[string, bigint, string]> = [
    ['1', 1000n, '1.000'],
    ['2.5', 2500n, '2.500'],
    ['0.001', 1n, '0.001'],
    ['1.333', 1333n, '1.333'],
    ['  3  ', 3000n, '3.000'],
    ['999999999.999', 999999999999n, '999999999.999'],
  ]
  for (const [input, milli, canonical] of validCases) {
    it(`accepts ${JSON.stringify(input)} -> ${canonical}`, () => {
      const sale = valid(validateSaleDraft(draft({ lines: [{ productId: P1, quantityInput: input }] })))
      assert.equal(sale.lines[0].quantityMilli, milli)
      assert.equal(sale.lines[0].quantity, canonical)
    })
  }

  const invalidCases: Array<[string, SaleValidationCode]> = [
    ['', 'line_quantity_missing'],
    ['   ', 'line_quantity_missing'],
    ['0', 'line_quantity_not_positive'],
    ['0.000', 'line_quantity_not_positive'],
    ['-1', 'line_quantity_not_positive'],
    ['-0.5', 'line_quantity_not_positive'],
    ['0.0001', 'line_quantity_too_many_decimals'],
    ['1.2345', 'line_quantity_too_many_decimals'],
    ['1000000000', 'line_quantity_too_large'],
    ['999999999.9991', 'line_quantity_too_many_decimals'],
    ['1e3', 'line_quantity_invalid'],
    ['+1', 'line_quantity_invalid'],
    ['.5', 'line_quantity_invalid'],
    ['5.', 'line_quantity_invalid'],
    ['1,000', 'line_quantity_invalid'],
    ['abc', 'line_quantity_invalid'],
    ['NaN', 'line_quantity_invalid'],
    ['Infinity', 'line_quantity_invalid'],
    ['१', 'line_quantity_invalid'],
    ['1 ', 'line_quantity_invalid'],
  ]
  for (const [input, code] of invalidCases) {
    it(`rejects ${JSON.stringify(input)} as ${code}`, () => {
      onlyError(validateSaleDraft(draft({ lines: [{ productId: P1, quantityInput: input }] })), code, 1)
    })
  }
})

describe('cart order and multiple errors', () => {
  it('preserves cart order exactly', () => {
    const sale = valid(
      validateSaleDraft(
        draft({
          lines: [
            { productId: P3, quantityInput: '3' },
            { productId: P1, quantityInput: '1' },
            { productId: P2, quantityInput: '2' },
          ],
        }),
      ),
    )
    assert.deepEqual(
      sale.lines.map((l) => [l.lineNumber, l.productId, l.quantity]),
      [
        [1, P3, '3.000'],
        [2, P1, '1.000'],
        [3, P2, '2.000'],
      ],
    )
  })

  it('preserves the order of 200 lines', () => {
    const input = lines(200).reverse()
    const sale = valid(validateSaleDraft(draft({ lines: input })))
    assert.deepEqual(
      sale.lines.map((l) => l.productId),
      input.map((l) => l.productId),
    )
  })

  it('reports every problem at once, each against its field and line', () => {
    const result = validateSaleDraft({
      paymentMethod: 'credit',
      customerName: '',
      customerPhone: '12',
      note: 'x'.repeat(301),
      lines: [
        { productId: P1, quantityInput: '1' },
        { productId: 'bad', quantityInput: '1' },
        { productId: P2, quantityInput: '0' },
        { productId: P1, quantityInput: '1' },
      ],
    })
    assert.deepEqual(codes(result).sort(), [
      'customer_name_required_for_credit',
      'customer_phone_invalid',
      'line_product_duplicate',
      'line_product_invalid',
      'line_quantity_not_positive',
      'note_too_long',
    ])
    const list = errors(result)
    assert.equal(errorsForField(list, 'lines', 2)[0].code, 'line_product_invalid')
    assert.equal(errorsForField(list, 'lines', 3)[0].code, 'line_quantity_not_positive')
    assert.equal(errorsForField(list, 'lines', 4)[0].code, 'line_product_duplicate')
    assert.equal(errorsForField(list, 'customerPhone').length, 1)
    assert.equal(errorsForField(list, 'note').length, 1)
  })
})

describe('buildRecordSalePayload', () => {
  it('builds all seven arguments in cart order, with no prices', () => {
    const sale = valid(
      validateSaleDraft({
        paymentMethod: 'credit',
        customerName: ' Ramesh ',
        customerPhone: '+91 98765-43210',
        note: ' Pay Friday ',
        lines: [
          { productId: P2, quantityInput: '2.5' },
          { productId: P1.toUpperCase(), quantityInput: '1' },
        ],
      }),
    )
    const built = buildRecordSalePayload(sale, BUSINESS.toUpperCase(), KEY)
    assert.ok(built.ok)
    assert.deepEqual(built.value, {
      p_business_id: BUSINESS,
      p_idempotency_key: KEY,
      p_payment_method: 'credit',
      p_items: [
        { product_id: P2, quantity: '2.500' },
        { product_id: P1, quantity: '1.000' },
      ],
      p_customer_name: 'Ramesh',
      p_customer_phone: '+919876543210',
      p_note: 'Pay Friday',
    })
    assert.equal(JSON.stringify(built.value).includes('price'), false)
  })

  it('sends null for blank optional fields', () => {
    const built = buildRecordSalePayload(valid(validateSaleDraft(draft())), BUSINESS, KEY)
    assert.ok(built.ok)
    assert.equal(built.value.p_customer_name, null)
    assert.equal(built.value.p_customer_phone, null)
    assert.equal(built.value.p_note, null)
  })

  it('rejects an invalid business id or idempotency key', () => {
    const sale = valid(validateSaleDraft(draft()))
    const result = buildRecordSalePayload(sale, 'nope', '')
    assert.equal(result.ok, false)
    assert.deepEqual(
      result.ok ? [] : result.errors.map((e) => e.code),
      ['business_invalid', 'idempotency_key_invalid'],
    )
  })
})
