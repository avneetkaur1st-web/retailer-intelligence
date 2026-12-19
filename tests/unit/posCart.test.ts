// Unit tests for src/utils/posCart.ts.
// Run with Node's built-in test runner (no extra dependencies):
//   node --test tests/unit/

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { SaleDraft } from '../../src/types/sales.ts'
import { MAX_MONEY_PAISE } from '../../src/utils/money.ts'
import {
  EMPTY_CART,
  MAX_QUANTITY_INPUT_LENGTH,
  addProduct,
  buildSaleDraft,
  clearCart,
  decreaseQuantity,
  estimateCart,
  findLine,
  increaseQuantity,
  parseCartQuantity,
  quantityText,
  removeProduct,
  setQuantity,
  type CartUpdate,
  type PosCart,
} from '../../src/utils/posCart.ts'
import { MAX_SALE_LINES, validateSaleDraft } from '../../src/utils/saleValidation.ts'

const P1 = '11111111-1111-4111-8111-111111111111'
const P2 = '22222222-2222-4222-8222-222222222222'
const P3 = '33333333-3333-4333-8333-333333333333'
const pid = (n: number) => `aaaaaaaa-0000-4000-8000-${n.toString(16).padStart(12, '0')}`

function cartOf(update: CartUpdate): PosCart {
  if (!update.ok) assert.fail(`expected ok, got ${update.reason}`)
  return update.cart
}

function refused(update: CartUpdate, reason: string, before: PosCart): void {
  assert.equal(update.ok, false)
  if (!update.ok) assert.equal(update.reason, reason)
  assert.equal(update.cart, before, 'the unchanged cart is returned')
}

/** Builds a cart by adding products in order. */
function build(...items: Array<[string, string?]>): PosCart {
  let cart = EMPTY_CART
  for (const [id, quantity] of items) cart = cartOf(addProduct(cart, id, quantity))
  return cart
}

const lines = (cart: PosCart) => cart.lines.map((line) => [line.productId, line.quantityInput])

describe('adding products', () => {
  it('appends new products in order, with quantity 1 by default', () => {
    const cart = build([P1], [P2, '2.5'], [P3, '0.125'])
    assert.deepEqual(lines(cart), [[P1, '1'], [P2, '2.5'], [P3, '0.125']])
  })

  it('adding an existing product adds to its quantity and keeps its position', () => {
    const cart = build([P1], [P2], [P3])
    const next = cartOf(addProduct(cart, P2, '1.5'))
    assert.deepEqual(lines(next), [[P1, '1'], [P2, '2.5'], [P3, '1']])
    assert.equal(next.lines.length, 3, 'no duplicate line')
  })

  it('the same product in another letter case is the same line', () => {
    const cart = cartOf(addProduct(EMPTY_CART, P1.toUpperCase()))
    const next = cartOf(addProduct(cart, P1))
    assert.deepEqual(lines(next), [[P1, '2']])
    assert.equal(findLine(next, P1.toUpperCase())?.quantityInput, '2')
  })

  it('refuses invalid product ids', () => {
    for (const bad of ['', 'not-a-uuid', '11111111-1111-4111-8111-11111111111', ` ${P1}`, null, undefined, 42]) {
      refused(addProduct(EMPTY_CART, bad as string), 'invalid_product', EMPTY_CART)
    }
  })

  it('refuses invalid amounts to add', () => {
    const cart = build([P1])
    refused(addProduct(cart, P2, '0'), 'quantity_not_positive', cart)
    refused(addProduct(cart, P2, '-1'), 'quantity_not_positive', cart)
    refused(addProduct(cart, P2, '1.2345'), 'invalid_quantity', cart)
    refused(addProduct(cart, P2, 'abc'), 'invalid_quantity', cart)
    refused(addProduct(cart, P2, ''), 'invalid_quantity', cart)
    refused(addProduct(cart, P2, '1000000000'), 'quantity_too_large', cart)
    refused(addProduct(cart, P1, '1e3'), 'invalid_quantity', cart)
  })

  it(`refuses a new line beyond ${MAX_SALE_LINES} lines, but an existing line can still grow`, () => {
    let cart = EMPTY_CART
    for (let i = 1; i <= MAX_SALE_LINES; i += 1) cart = cartOf(addProduct(cart, pid(i)))
    refused(addProduct(cart, pid(MAX_SALE_LINES + 1)), 'cart_full', cart)
    const grown = cartOf(addProduct(cart, pid(7)))
    assert.equal(findLine(grown, pid(7))?.quantityInput, '2')
  })

  it('never mutates the cart it was given', () => {
    const cart = build([P1], [P2])
    const snapshot = JSON.stringify(cart)
    addProduct(cart, P1, '2')
    addProduct(cart, P3)
    increaseQuantity(cart, P1)
    decreaseQuantity(cart, P2, '0.5')
    setQuantity(cart, P1, '9')
    removeProduct(cart, P1)
    assert.equal(JSON.stringify(cart), snapshot)
  })
})

describe('changing quantities', () => {
  it('increase and decrease by 1 or by a decimal step, exactly', () => {
    let cart = build([P1, '2'])
    cart = cartOf(increaseQuantity(cart, P1))
    assert.equal(findLine(cart, P1)?.quantityInput, '3')
    cart = cartOf(decreaseQuantity(cart, P1, '0.5'))
    assert.equal(findLine(cart, P1)?.quantityInput, '2.5')
    cart = cartOf(increaseQuantity(cart, P1, '0.001'))
    assert.equal(findLine(cart, P1)?.quantityInput, '2.501')
  })

  it('decreasing to zero or below is refused; removal is explicit', () => {
    const cart = build([P1, '1'], [P2, '0.5'])
    refused(decreaseQuantity(cart, P1), 'quantity_not_positive', cart)
    refused(decreaseQuantity(cart, P2), 'quantity_not_positive', cart)
    assert.equal(cart.lines.length, 2)
  })

  it('stepping above the maximum quantity is refused', () => {
    const cart = build([P1, '999999999.999'])
    refused(increaseQuantity(cart, P1, '0.001'), 'quantity_too_large', cart)
    refused(addProduct(cart, P1, '1'), 'quantity_too_large', cart)
  })

  it('steps on unknown products or with invalid steps are refused', () => {
    const cart = build([P1])
    refused(increaseQuantity(cart, P2), 'not_in_cart', cart)
    refused(decreaseQuantity(cart, P2), 'not_in_cart', cart)
    refused(increaseQuantity(cart, 'nope'), 'invalid_product', cart)
    refused(increaseQuantity(cart, P1, '0'), 'quantity_not_positive', cart)
    refused(decreaseQuantity(cart, P1, '1.0001'), 'invalid_quantity', cart)
  })

  it('setQuantity keeps the text as typed, even while it is not yet valid', () => {
    let cart = build([P1], [P2])
    for (const typed of ['', '2.', ' 3 ', '0', 'abc', '1.2345']) {
      cart = cartOf(setQuantity(cart, P1, typed))
      assert.equal(findLine(cart, P1)?.quantityInput, typed)
    }
    assert.deepEqual(cart.lines.map((l) => l.productId), [P1, P2], 'order kept')
  })

  it('a half-typed quantity cannot be stepped until it is valid', () => {
    const cart = cartOf(setQuantity(build([P1]), P1, '2.'))
    refused(increaseQuantity(cart, P1), 'invalid_quantity', cart)
    refused(addProduct(cart, P1), 'invalid_quantity', cart)
    const fixed = cartOf(setQuantity(cart, P1, ' 2 '))
    assert.equal(findLine(cartOf(increaseQuantity(fixed, P1)), P1)?.quantityInput, '3', 'spaces trimmed like validateSaleDraft')
  })

  it('setQuantity refuses unknown products and over-long input', () => {
    const cart = build([P1])
    refused(setQuantity(cart, P2, '1'), 'not_in_cart', cart)
    refused(setQuantity(cart, P1, '1'.repeat(MAX_QUANTITY_INPUT_LENGTH + 1)), 'invalid_quantity', cart)
    refused(setQuantity(cart, P1, 5 as unknown as string), 'invalid_quantity', cart)
  })
})

describe('removing and clearing', () => {
  it('removes one product and keeps the others in order', () => {
    const cart = build([P1], [P2], [P3])
    assert.deepEqual(lines(cartOf(removeProduct(cart, P2))), [[P1, '1'], [P3, '1']])
    refused(removeProduct(cart, pid(9)), 'not_in_cart', cart)
    refused(removeProduct(cart, 'x'), 'invalid_product', cart)
  })

  it('a removed product can be added again (at the end)', () => {
    const cart = cartOf(addProduct(cartOf(removeProduct(build([P1], [P2]), P1)), P1))
    assert.deepEqual(lines(cart), [[P2, '1'], [P1, '1']])
  })

  it('clearCart returns an empty cart', () => {
    assert.deepEqual(clearCart(), { lines: [] })
    assert.equal(findLine(clearCart(), P1), null)
  })
})

describe('quantity reading matches Phase 4 validation', () => {
  it('parses the same way validateSaleDraft does', () => {
    assert.deepEqual(parseCartQuantity('2.5'), { ok: true, milli: 2500n })
    assert.deepEqual(parseCartQuantity(' 1 '), { ok: true, milli: 1000n })
    assert.deepEqual(parseCartQuantity('0.001'), { ok: true, milli: 1n })
    for (const [input, reason] of [
      ['', 'invalid_quantity'],
      ['  ', 'invalid_quantity'],
      ['.5', 'invalid_quantity'],
      ['2.', 'invalid_quantity'],
      ['1,000', 'invalid_quantity'],
      ['0', 'quantity_not_positive'],
      ['0.000', 'quantity_not_positive'],
      ['-2', 'quantity_not_positive'],
      ['1.0000', 'invalid_quantity'],
      ['1000000000', 'quantity_too_large'],
    ] as const) {
      assert.deepEqual(parseCartQuantity(input), { ok: false, reason }, input)
    }
  })

  it('quantityText drops trailing zeros only', () => {
    assert.equal(quantityText(3000n), '3')
    assert.equal(quantityText(2500n), '2.5')
    assert.equal(quantityText(1n), '0.001')
    assert.equal(quantityText(100_000n), '100')
    assert.equal(quantityText(1_010_000n), '1010')
    assert.equal(quantityText(999_999_999_999n), '999999999.999')
  })
})

describe('buildSaleDraft', () => {
  const payment = { paymentMethod: 'credit' as const, customerName: 'Ramesh', customerPhone: '98765 43210', note: 'deliver' }

  it('produces the exact SaleDraft useCheckout expects, in cart order, with no prices', () => {
    const cart = cartOf(setQuantity(build([P2, '2']), P2, ' 2.5 '))
    const draft: SaleDraft = buildSaleDraft(cartOf(addProduct(cart, P1, '1')), payment)
    assert.deepEqual(draft, {
      paymentMethod: 'credit',
      customerName: 'Ramesh',
      customerPhone: '98765 43210',
      note: 'deliver',
      lines: [
        { productId: P2, quantityInput: ' 2.5 ' },
        { productId: P1, quantityInput: '1' },
      ],
    })
    assert.equal(JSON.stringify(draft).includes('price'), false)
    const validated = validateSaleDraft(draft)
    assert.ok(validated.ok, 'Phase 4 validation accepts it')
    if (validated.ok) assert.deepEqual(validated.value.lines.map((l) => l.quantity), ['2.500', '1.000'])
  })

  it('an empty cart or an invalid quantity is caught by Phase 4 validation, not hidden', () => {
    assert.equal(validateSaleDraft(buildSaleDraft(EMPTY_CART, { ...payment, paymentMethod: 'cash' })).ok, false)
    const bad = cartOf(setQuantity(build([P1]), P1, '2.'))
    const result = validateSaleDraft(buildSaleDraft(bad, { ...payment, paymentMethod: 'cash' }))
    assert.equal(result.ok, false)
    if (!result.ok) assert.equal(result.errors[0].line, 1)
  })
})

describe('estimates (bigint paise; never authoritative)', () => {
  const prices: Record<string, number | string> = { [P1]: 50, [P2]: 0.29, [P3]: '19.99' }
  const priceOf = (id: string) => prices[id]

  it('line and cart estimates are exact paise', () => {
    const cart = build([P1, '2'], [P2, '3'], [P3, '1.5'])
    const estimate = estimateCart(cart, priceOf)
    assert.deepEqual(estimate.lines.map((l) => l.estimatedTotal), [10000n, 87n, 2999n])
    assert.deepEqual(estimate.lines.map((l) => l.catalogUnitPricePaise), [5000n, 29n, 1999n])
    assert.equal(estimate.estimatedTotal, 13086n)
    assert.equal(estimate.problem, null)
  })

  it('0.29 x 3 is 0.87, not 0.8699999 (no floating point)', () => {
    const estimate = estimateCart(build([P2, '3']), priceOf)
    assert.equal(estimate.estimatedTotal, 87n)
    assert.equal(0.29 * 3 === 0.87, false, 'floating point would be wrong here')
  })

  it('rounds each line half up to the paisa, like the database', () => {
    // 19.99 x 1.5 = 29.985 -> 29.99; 0.29 x 0.005 = 0.00145 -> 0.00
    const cart = build([P3, '1.5'], [P2, '0.005'])
    assert.deepEqual(estimateCart(cart, priceOf).lines.map((l) => l.estimatedTotal), [2999n, 0n])
    // 0.01 x 0.5 = 0.005 -> 0.01 (half up)
    assert.equal(estimateCart(build([P1, '0.5']), () => '0.01').estimatedTotal, 1n)
    // 0.01 x 0.499 = 0.00499 -> 0.00
    assert.equal(estimateCart(build([P1, '0.499']), () => '0.01').estimatedTotal, 0n)
  })

  it('an empty cart has no total', () => {
    assert.deepEqual(estimateCart(EMPTY_CART, priceOf), { lines: [], estimatedTotal: null, problem: 'empty' })
  })

  it('a zero price is a valid estimate of 0', () => {
    assert.equal(estimateCart(build([P1, '4']), () => 0).estimatedTotal, 0n)
  })

  it('missing or invalid prices withhold the total and say why', () => {
    const cart = build([P1], [P2])
    const cases: Array<[unknown, string]> = [
      [undefined, 'price_unavailable'],
      [null, 'price_unavailable'],
      [-1, 'price_invalid'],
      [Number.NaN, 'price_invalid'],
      [Number.POSITIVE_INFINITY, 'price_invalid'],
      [0.1 + 0.2, 'price_invalid'],
      [1e21, 'price_invalid'],
      ['12.345', 'price_invalid'],
      ['abc', 'price_invalid'],
      ['1000000000.00', 'price_invalid'],
    ]
    for (const [price, problem] of cases) {
      const estimate = estimateCart(cart, (id) => (id === P2 ? (price as number) : 10))
      assert.equal(estimate.lines[0].estimatedTotal, 1000n)
      assert.equal(estimate.lines[1].problem, problem, String(price))
      assert.equal(estimate.lines[1].estimatedTotal, null)
      assert.equal(estimate.estimatedTotal, null, 'no partial total is shown')
      assert.equal(estimate.problem, 'line_problem')
    }
  })

  it('a lookup that throws is treated as an unavailable price', () => {
    const estimate = estimateCart(build([P1]), () => {
      throw new Error('boom')
    })
    assert.equal(estimate.lines[0].problem, 'price_unavailable')
  })

  it('an invalid typed quantity withholds the total', () => {
    const cart = cartOf(setQuantity(build([P1], [P2]), P1, '2.'))
    const estimate = estimateCart(cart, priceOf)
    assert.equal(estimate.lines[0].problem, 'quantity_invalid')
    assert.equal(estimate.lines[0].quantityMilli, null)
    assert.equal(estimate.lines[0].catalogUnitPricePaise, 5000n)
    assert.equal(estimate.estimatedTotal, null)
  })

  it('a line above the largest recordable amount is reported, not shown', () => {
    // 999999999.999 x 999999999.99 is far above 999999999999.99
    const estimate = estimateCart(build([P1, '999999999.999']), () => '999999999.99')
    assert.equal(estimate.lines[0].problem, 'amount_too_large')
    assert.equal(estimate.lines[0].estimatedTotal, null)
    assert.equal(estimate.estimatedTotal, null)
  })

  it('the largest recordable line is exact; one paisa more is refused', () => {
    // 1000 x 999999999.99 = 999999999990.00 (within the cap)
    const ok = estimateCart(build([P1, '1000']), () => '999999999.99')
    assert.equal(ok.estimatedTotal, 99_999_999_999_000n)
    assert.ok(ok.estimatedTotal !== null && ok.estimatedTotal <= MAX_MONEY_PAISE)
    // 1000.001 x 999999999.99 = 1000000999989.99... above the cap
    assert.equal(estimateCart(build([P1, '1000.001']), () => '999999999.99').lines[0].problem, 'amount_too_large')
  })

  it('a cart whose lines fit but whose sum does not is reported', () => {
    // Two lines of 999999999990.00 each: each fits, the sum does not.
    const cart = build([P1, '1000'], [P2, '1000'])
    const estimate = estimateCart(cart, () => '999999999.99')
    assert.deepEqual(estimate.lines.map((l) => l.problem), [null, null])
    assert.equal(estimate.estimatedTotal, null)
    assert.equal(estimate.problem, 'total_too_large')
  })

  it('200 lines of the largest price add up exactly', () => {
    let cart = EMPTY_CART
    for (let i = 1; i <= MAX_SALE_LINES; i += 1) cart = cartOf(addProduct(cart, pid(i), '0.001'))
    // 200 x round(0.001 x 999999999.99) = 200 x 1000000.00
    assert.equal(estimateCart(cart, () => '999999999.99').estimatedTotal, 20_000_000_000n)
  })
})
