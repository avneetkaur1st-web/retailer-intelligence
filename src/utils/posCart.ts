// Pure POS cart logic for Stage 9 Phase 5.
//
// The cart holds only what the owner chose: product ids (in the order they
// were added) and the quantity exactly as typed. It never holds a price.
// Amounts shown in the cart are estimates computed on demand from the
// catalogue price passed in; record_sale prices every line from the database
// at checkout and its amounts are the only authoritative ones.
//
// Rules
//   - One line per product: adding a product already in the cart adds to its
//     quantity, keeping the line where it is. New products go to the end.
//   - Product ids must be UUIDs; they are stored lower-case so the same
//     product in another letter case is the same line.
//   - Quantities are read exactly as validateSaleDraft reads them (spaces
//     trimmed, then parseQuantityToMilli): greater than 0, at most three
//     decimals, at most 999999999.999. Arithmetic is integer thousandths.
//   - Money uses bigint paise only (money.ts). A line or cart estimate above
//     the database cap is reported, never shown as a number.
//   - Every function returns a new cart; inputs are never mutated. A refused
//     change returns the unchanged cart with a reason.
//
// No React, browser APIs, storage, Supabase or network here.

import type { EstimatedPaise, Paise, PaymentMethod, QuantityMilli, SaleDraft } from '../types/sales.ts'
import {
  MAX_MONEY_PAISE,
  estimateLineTotalPaise,
  formatQuantityMilli,
  parseQuantityToMilli,
  parseUnitPriceToPaise,
  sumEstimatedPaise,
} from './money.ts'
import { MAX_SALE_LINES, isUuid, trimSpacesLikePostgres } from './saleValidation.ts'
import { unitFor } from './plural.ts'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface PosCartLine {
  /** Lower-case product UUID. */
  readonly productId: string
  /** The quantity as typed (may be temporarily invalid while editing). */
  readonly quantityInput: string
}

export interface PosCart {
  /** In the order products were first added. */
  readonly lines: readonly PosCartLine[]
}

export type CartFailure =
  | 'invalid_product'
  | 'invalid_quantity'
  | 'quantity_not_positive'
  | 'quantity_too_large'
  | 'cart_full'
  | 'not_in_cart'

export type CartUpdate =
  | { readonly ok: true; readonly cart: PosCart }
  | { readonly ok: false; readonly reason: CartFailure; readonly cart: PosCart }

export type CartQuantityResult =
  | { readonly ok: true; readonly milli: QuantityMilli }
  | { readonly ok: false; readonly reason: 'invalid_quantity' | 'quantity_not_positive' | 'quantity_too_large' }

/** Catalogue price for a product, exactly as the product service mapped it. */
export type CatalogPriceLookup = (productId: string) => number | string | null | undefined

export type LineEstimateProblem =
  /** The typed quantity is not a valid sale quantity. */
  | 'quantity_invalid'
  /** The product is not in the catalogue passed in. */
  | 'price_unavailable'
  /** The catalogue price is not a valid unit price. */
  | 'price_invalid'
  /** quantity x price exceeds the largest amount a sale can record. */
  | 'amount_too_large'

export interface CartLineEstimate {
  readonly productId: string
  readonly quantityMilli: QuantityMilli | null
  /** The catalogue price used for this estimate (display only, not authoritative). */
  readonly catalogUnitPricePaise: Paise | null
  readonly estimatedTotal: EstimatedPaise | null
  readonly problem: LineEstimateProblem | null
}

export interface CartEstimate {
  readonly lines: readonly CartLineEstimate[]
  /** null unless every line could be estimated and the sum is within the cap. */
  readonly estimatedTotal: EstimatedPaise | null
  readonly problem: 'empty' | 'line_problem' | 'total_too_large' | null
}

export interface CartPaymentDetails {
  readonly paymentMethod: PaymentMethod
  readonly customerName: string
  readonly customerPhone: string
  readonly note: string
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export const EMPTY_CART: PosCart = { lines: [] }

/** Longest quantity text kept while typing; anything longer is refused. */
export const MAX_QUANTITY_INPUT_LENGTH = 32

function unchanged(cart: PosCart, reason: CartFailure): CartUpdate {
  return { ok: false, reason, cart }
}

function normalizeProductId(productId: unknown): string | null {
  return typeof productId === 'string' && isUuid(productId) ? productId.toLowerCase() : null
}

function indexOf(cart: PosCart, productId: string): number {
  return cart.lines.findIndex((line) => line.productId === productId)
}

function withLine(cart: PosCart, index: number, line: PosCartLine): PosCart {
  return { lines: cart.lines.map((existing, i) => (i === index ? line : existing)) }
}

/** Short quantity text for the cart: 2500n -> "2.5", 3000n -> "3". */
export function quantityText(milli: QuantityMilli): string {
  const text = formatQuantityMilli(milli)
  return text.replace(/\.?0+$/, '')
}

/** Reads a typed quantity the way validateSaleDraft does. */
export function parseCartQuantity(input: string): CartQuantityResult {
  if (typeof input !== 'string') return { ok: false, reason: 'invalid_quantity' }
  const text = trimSpacesLikePostgres(input)
  if (text === '') return { ok: false, reason: 'invalid_quantity' }
  const parsed = parseQuantityToMilli(text)
  if (parsed.ok) return { ok: true, milli: parsed.value }
  switch (parsed.reason) {
    case 'negative':
    case 'zero_not_allowed':
      return { ok: false, reason: 'quantity_not_positive' }
    case 'out_of_range':
      return { ok: false, reason: 'quantity_too_large' }
    default:
      return { ok: false, reason: 'invalid_quantity' }
  }
}

// ---------------------------------------------------------------------------
// Cart operations
// ---------------------------------------------------------------------------

/**
 * Adds a product. If it is already in the cart, its quantity grows by
 * `quantity` and the line keeps its position; otherwise a line is appended.
 */
export function addProduct(cart: PosCart, productId: string, quantity = '1'): CartUpdate {
  const id = normalizeProductId(productId)
  if (id === null) return unchanged(cart, 'invalid_product')
  const added = parseCartQuantity(quantity)
  if (!added.ok) return unchanged(cart, added.reason)

  const index = indexOf(cart, id)
  if (index === -1) {
    if (cart.lines.length >= MAX_SALE_LINES) return unchanged(cart, 'cart_full')
    return { ok: true, cart: { lines: [...cart.lines, { productId: id, quantityInput: quantityText(added.milli) }] } }
  }
  return changeBy(cart, index, added.milli)
}

/** Adds `step` (default 1) to a product's quantity. */
export function increaseQuantity(cart: PosCart, productId: string, step = '1'): CartUpdate {
  const id = normalizeProductId(productId)
  if (id === null) return unchanged(cart, 'invalid_product')
  const index = indexOf(cart, id)
  if (index === -1) return unchanged(cart, 'not_in_cart')
  const parsed = parseCartQuantity(step)
  if (!parsed.ok) return unchanged(cart, parsed.reason)
  return changeBy(cart, index, parsed.milli)
}

/**
 * Subtracts `step` (default 1). A result of zero or less is refused: the
 * line is removed only by removeProduct, never as a side effect.
 */
export function decreaseQuantity(cart: PosCart, productId: string, step = '1'): CartUpdate {
  const id = normalizeProductId(productId)
  if (id === null) return unchanged(cart, 'invalid_product')
  const index = indexOf(cart, id)
  if (index === -1) return unchanged(cart, 'not_in_cart')
  const parsed = parseCartQuantity(step)
  if (!parsed.ok) return unchanged(cart, parsed.reason)
  return changeBy(cart, index, -parsed.milli)
}

function changeBy(cart: PosCart, index: number, deltaMilli: bigint): CartUpdate {
  const line = cart.lines[index]
  const current = parseCartQuantity(line.quantityInput)
  // The typed quantity must be valid before it can be stepped.
  if (!current.ok) return unchanged(cart, current.reason)
  const next = current.milli + deltaMilli
  if (next <= 0n) return unchanged(cart, 'quantity_not_positive')
  const checked = parseCartQuantity(formatQuantityMilli(next))
  if (!checked.ok) return unchanged(cart, checked.reason)
  return { ok: true, cart: withLine(cart, index, { productId: line.productId, quantityInput: quantityText(checked.milli) }) }
}

/**
 * Stores the quantity exactly as typed, so a half-typed value such as "2."
 * or "" can be edited. Validity is reported by parseCartQuantity and
 * estimateCart, and checked again by validateSaleDraft before any send.
 */
export function setQuantity(cart: PosCart, productId: string, quantityInput: string): CartUpdate {
  const id = normalizeProductId(productId)
  if (id === null) return unchanged(cart, 'invalid_product')
  const index = indexOf(cart, id)
  if (index === -1) return unchanged(cart, 'not_in_cart')
  if (typeof quantityInput !== 'string' || quantityInput.length > MAX_QUANTITY_INPUT_LENGTH) {
    return unchanged(cart, 'invalid_quantity')
  }
  return { ok: true, cart: withLine(cart, index, { productId: id, quantityInput }) }
}

export function removeProduct(cart: PosCart, productId: string): CartUpdate {
  const id = normalizeProductId(productId)
  if (id === null) return unchanged(cart, 'invalid_product')
  if (indexOf(cart, id) === -1) return unchanged(cart, 'not_in_cart')
  return { ok: true, cart: { lines: cart.lines.filter((line) => line.productId !== id) } }
}

export function clearCart(): PosCart {
  return EMPTY_CART
}

export function findLine(cart: PosCart, productId: string): PosCartLine | null {
  const id = normalizeProductId(productId)
  if (id === null) return null
  return cart.lines.find((line) => line.productId === id) ?? null
}

// ---------------------------------------------------------------------------
// Checkout draft and estimates
// ---------------------------------------------------------------------------

/**
 * The SaleDraft useCheckout expects: lines in cart order, quantities as typed.
 * No price is included. useCheckout validates it with validateSaleDraft.
 */
export function buildSaleDraft(cart: PosCart, payment: CartPaymentDetails): SaleDraft {
  return {
    paymentMethod: payment.paymentMethod,
    customerName: payment.customerName,
    customerPhone: payment.customerPhone,
    note: payment.note,
    lines: cart.lines.map((line) => ({ productId: line.productId, quantityInput: line.quantityInput })),
  }
}

/**
 * Estimated amounts for display, from the catalogue prices passed in. The
 * total is withheld (null) if any line cannot be estimated or the sum is
 * above the largest amount a sale can record.
 */
export function estimateCart(cart: PosCart, priceOf: CatalogPriceLookup): CartEstimate {
  const lines: CartLineEstimate[] = cart.lines.map((line) => {
    const quantity = parseCartQuantity(line.quantityInput)
    const quantityMilli = quantity.ok ? quantity.milli : null

    let raw: number | string | null | undefined
    try {
      raw = priceOf(line.productId)
    } catch {
      raw = null
    }
    if (raw === null || raw === undefined) {
      return { productId: line.productId, quantityMilli, catalogUnitPricePaise: null, estimatedTotal: null, problem: 'price_unavailable' }
    }
    const price = parseUnitPriceToPaise(raw)
    if (!price.ok) {
      return { productId: line.productId, quantityMilli, catalogUnitPricePaise: null, estimatedTotal: null, problem: 'price_invalid' }
    }
    if (quantityMilli === null) {
      return { productId: line.productId, quantityMilli, catalogUnitPricePaise: price.value, estimatedTotal: null, problem: 'quantity_invalid' }
    }
    const total = estimateLineTotalPaise(quantityMilli, price.value)
    if (total > MAX_MONEY_PAISE) {
      return { productId: line.productId, quantityMilli, catalogUnitPricePaise: price.value, estimatedTotal: null, problem: 'amount_too_large' }
    }
    return { productId: line.productId, quantityMilli, catalogUnitPricePaise: price.value, estimatedTotal: total, problem: null }
  })

  if (lines.length === 0) return { lines, estimatedTotal: null, problem: 'empty' }
  if (lines.some((line) => line.problem !== null)) return { lines, estimatedTotal: null, problem: 'line_problem' }
  const total = sumEstimatedPaise(lines.map((line) => line.estimatedTotal as EstimatedPaise))
  if (total > MAX_MONEY_PAISE) return { lines, estimatedTotal: null, problem: 'total_too_large' }
  return { lines, estimatedTotal: total, problem: null }
}

// ---------------------------------------------------------------------------
// Checks against the catalogue (record_sale stays the authority on stock)
// ---------------------------------------------------------------------------

/** Units that are counted, not measured. Unknown labels are left alone. */
const COUNT_UNITS = new Set(
  ('unit units pc pcs piece pieces no nos pack packs packet packets pkt pkts box boxes bag bags ' +
    'bottle bottles can cans jar jars tin tins carton cartons strip strips sachet sachets pouch pouches ' +
    'tube tubes bar bars set sets pair pairs item items').split(' '),
)

/**
 * "packs", "500 g pack" and "box of 12" are counted: the first or last word
 * says what is counted. "kg", "500 g" and unknown labels are not.
 */
export function isCountUnit(unitLabel: string): boolean {
  const words = unitLabel.trim().toLowerCase().replace(/\./g, '').split(/\s+/)
  return COUNT_UNITS.has(words[0]) || COUNT_UNITS.has(words[words.length - 1])
}

/** Eggs and the like: a half or quarter dozen is a whole number of items. */
function isDozen(unitLabel: string): boolean {
  return /^(dozens?|doz|dz)$/.test(unitLabel.trim().toLowerCase().replace(/\./g, ''))
}

export interface StockedProduct {
  readonly unitLabel: string
  /** Stock when the catalogue was read; null when unknown (no stock check). */
  readonly stockMilli: QuantityMilli | null
}

/**
 * Why this quantity cannot be sold, or null. A half-typed or unreadable
 * quantity is reported by estimateCart, not here.
 */
export function cartLineProblem(
  quantityInput: string,
  product: StockedProduct | undefined,
): string | null {
  const quantity = parseCartQuantity(quantityInput)
  if (!quantity.ok || !product) return null
  if (isCountUnit(product.unitLabel) && quantity.milli % 1000n !== 0n) {
    return `Enter a whole number: this product is sold by count (${product.unitLabel}).`
  }
  if (isDozen(product.unitLabel) && quantity.milli % 250n !== 0n) {
    return 'Enter whole, half or quarter dozens (for example 1, 1.5 or 2.25).'
  }
  const stockMilli = product.stockMilli
  if (stockMilli !== null && quantity.milli > stockMilli) {
    return stockMilli <= 0n
      ? 'Out of stock. Remove this item to complete the sale.'
      : `Only ${quantityText(stockMilli)} ${unitFor(Number(stockMilli) / 1000, product.unitLabel)} in stock. Lower the quantity.`
  }
  return null
}

export function hasCartLineProblem(
  cart: PosCart,
  productOf: (productId: string) => StockedProduct | undefined,
): boolean {
  return cart.lines.some((line) => cartLineProblem(line.quantityInput, productOf(line.productId)) !== null)
}

/** Rebuilds a saved cart, dropping anything that is not a well-formed line. */
export function restoreCart(value: unknown): PosCart {
  const lines = (value as { lines?: unknown } | null)?.lines
  if (!Array.isArray(lines)) return EMPTY_CART
  let cart = EMPTY_CART
  for (const line of lines.slice(0, MAX_SALE_LINES) as { productId?: unknown; quantityInput?: unknown }[]) {
    if (typeof line?.productId !== 'string' || typeof line.quantityInput !== 'string') continue
    const added = addProduct(cart, line.productId)
    if (added.ok) cart = setQuantity(added.cart, line.productId, line.quantityInput).cart
  }
  return cart
}
