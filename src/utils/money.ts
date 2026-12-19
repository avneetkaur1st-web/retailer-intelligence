// Exact money and quantity arithmetic for Stage 9 sales.
//
// Representation
//   money     -> integer paise (bigint)            1 rupee = 100n
//   quantity  -> integer thousandths (bigint)      2.5 units = 2500n
//
// Conversion never multiplies a JavaScript floating-point value by 100 or
// 1000. A value is turned into its decimal text first and the digits are then
// read with integer arithmetic.
//
// Why numbers from the product service are safe to convert
//   mapProductRow() turns numeric(12,2) prices into JavaScript numbers. A
//   double does not equal the database decimal (0.29 is stored as
//   0.28999999999999998...), but every decimal with at most 15 significant
//   digits maps to a different double, and String(x) returns the shortest
//   decimal that maps back to x. For a value parsed straight from such a
//   decimal, that shortest text is the original decimal (trailing zeros
//   dropped). The database limits are well inside 15 digits:
//     product price / cost   <= 999999999.99      (11 digits)
//     stock / quantity       <= 999999999.999     (12 digits)
//     sale totals            <= 999999999999.99   (14 digits)
//   This holds only for values that were parsed, not computed: a computed
//   value such as 0.1 + 0.2 has a longer shortest text and is rejected.
//
// Server-returned amounts are authoritative. Browser estimates are typed as
// EstimatedPaise (see types/sales.ts).

import type { EstimatedPaise, Paise, QuantityMilli } from '../types/sales.ts'

/** sales.total_amount / amount_paid / total_cost cap: 999999999999.99 */
export const MAX_MONEY_PAISE: Paise = 99_999_999_999_999n

/** products.selling_price / unit_cost and sale_items.unit_price cap: 999999999.99 */
export const MAX_UNIT_PRICE_PAISE: Paise = 99_999_999_999n

/** sale_items.quantity / products.current_stock cap: 999999999.999 */
export const MAX_QUANTITY_MILLI: QuantityMilli = 999_999_999_999n

export type DecimalParseFailure =
  | 'empty'
  | 'not_a_number'
  | 'not_finite'
  | 'negative'
  | 'exponent'
  | 'invalid_format'
  | 'too_many_decimals'
  | 'out_of_range'
  | 'zero_not_allowed'

export type DecimalParseResult =
  | { readonly ok: true; readonly value: bigint }
  | { readonly ok: false; readonly reason: DecimalParseFailure }

const DECIMAL_TEXT_RE = /^(\d{1,15})(?:\.(\d+))?$/

function fail(reason: DecimalParseFailure): DecimalParseResult {
  return { ok: false, reason }
}

/**
 * Parses a non-negative decimal (string, or a number that was parsed from a
 * decimal) into integer minor units with the given scale.
 *
 * Strings must be plain decimal text: digits, an optional '.' and fraction.
 * No sign, whitespace, exponent or thousands separators. More fraction digits
 * than `scale` are rejected, even when they are zeros.
 */
export function parseDecimalToMinorUnits(
  value: string | number,
  scale: 2 | 3,
  max: bigint,
  options: { readonly allowZero?: boolean } = {},
): DecimalParseResult {
  let text: string

  if (typeof value === 'number') {
    if (Number.isNaN(value)) return fail('not_a_number')
    if (!Number.isFinite(value)) return fail('not_finite')
    if (value < 0) return fail('negative')
    // Shortest round-trip text of the double; no float arithmetic involved.
    text = String(value)
  } else if (typeof value === 'string') {
    text = value
  } else {
    return fail('invalid_format')
  }

  if (text.length === 0) return fail('empty')
  if (text.startsWith('-')) return fail('negative')
  if (/[eE]/.test(text)) return fail('exponent')

  const match = DECIMAL_TEXT_RE.exec(text)
  if (!match) return fail('invalid_format')

  const wholeDigits = match[1]
  const fractionDigits = match[2] ?? ''
  if (fractionDigits.length > scale) return fail('too_many_decimals')

  const factor = scale === 2 ? 100n : 1000n
  const minor =
    BigInt(wholeDigits) * factor + BigInt(fractionDigits.padEnd(scale, '0') || '0')

  if (minor > max) return fail('out_of_range')
  if (minor === 0n && options.allowZero === false) return fail('zero_not_allowed')

  return { ok: true, value: minor }
}

/**
 * Server money (sales totals, amount_paid, total_cost, line totals):
 * up to 999999999999.99, two decimals.
 */
export function parseMoneyToPaise(value: string | number): DecimalParseResult {
  return parseDecimalToMinorUnits(value, 2, MAX_MONEY_PAISE)
}

/**
 * Product selling price or unit cost (numeric(12,2), up to 999999999.99),
 * e.g. ProductRecord.sellingPrice from the existing product service. Pass the
 * value exactly as mapped; never a computed value.
 */
export function parseUnitPriceToPaise(value: string | number): DecimalParseResult {
  return parseDecimalToMinorUnits(value, 2, MAX_UNIT_PRICE_PAISE)
}

/** Sale quantity: greater than 0, up to 999999999.999, three decimals. */
export function parseQuantityToMilli(value: string | number): DecimalParseResult {
  return parseDecimalToMinorUnits(value, 3, MAX_QUANTITY_MILLI, { allowZero: false })
}

function assertNonNegative(value: bigint, label: string): void {
  if (value < 0n) {
    throw new RangeError(`${label} must not be negative.`)
  }
}

/** Canonical quantity text sent to record_sale, e.g. 2500n -> "2.500". */
export function formatQuantityMilli(milli: QuantityMilli): string {
  assertNonNegative(milli, 'Quantity')
  const whole = milli / 1000n
  const fraction = (milli % 1000n).toString().padStart(3, '0')
  return `${whole.toString()}.${fraction}`
}

/** Plain decimal text, e.g. 12345n -> "123.45", -150n -> "-1.50". */
export function paiseToDecimalString(paise: Paise): string {
  const negative = paise < 0n
  const magnitude = negative ? -paise : paise
  const whole = (magnitude / 100n).toString()
  const fraction = (magnitude % 100n).toString().padStart(2, '0')
  return `${negative ? '-' : ''}${whole}.${fraction}`
}

/** Indian digit grouping: 1234567 -> "12,34,567". */
function groupIndianDigits(digits: string): string {
  if (digits.length <= 3) return digits
  const lastThree = digits.slice(-3)
  let rest = digits.slice(0, -3)
  const groups: string[] = []
  while (rest.length > 2) {
    groups.unshift(rest.slice(-2))
    rest = rest.slice(0, -2)
  }
  if (rest.length > 0) groups.unshift(rest)
  return `${groups.join(',')},${lastThree}`
}

/**
 * INR display text from paise, using integer arithmetic only.
 * Default mirrors formatInr(): decimals shown only when the amount has paise.
 * fixedDecimals: always two decimals (receipts, tables).
 */
export function formatPaiseInr(
  paise: Paise,
  options: { readonly fixedDecimals?: boolean } = {},
): string {
  const negative = paise < 0n
  const magnitude = negative ? -paise : paise
  const whole = groupIndianDigits((magnitude / 100n).toString())
  const fractionValue = magnitude % 100n
  const showFraction = options.fixedDecimals === true || fractionValue !== 0n
  const fraction = showFraction
    ? `.${fractionValue.toString().padStart(2, '0')}`
    : ''
  return `${negative ? '-' : ''}₹${whole}${fraction}`
}

/** Exact sum of paise values. */
export function sumPaise(values: Iterable<Paise>): Paise {
  let total = 0n
  for (const value of values) total += value
  return total
}

/**
 * Browser estimate of one line: round(quantity x unit price, 2), rounding
 * half away from zero like PostgreSQL round(numeric, 2) for non-negative
 * values. The server recomputes this at checkout and its amount wins.
 */
export function estimateLineTotalPaise(
  quantityMilli: QuantityMilli,
  unitPricePaise: Paise,
): EstimatedPaise {
  assertNonNegative(quantityMilli, 'Quantity')
  assertNonNegative(unitPricePaise, 'Unit price')
  return ((quantityMilli * unitPricePaise + 500n) / 1000n) as EstimatedPaise
}

/** Sum of line estimates; still only an estimate. */
export function sumEstimatedPaise(values: Iterable<EstimatedPaise>): EstimatedPaise {
  return sumPaise(values) as EstimatedPaise
}
