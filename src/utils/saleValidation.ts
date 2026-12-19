// Browser-side validation of a sale before it is sent to public.record_sale.
//
// Contract source: supabase/migrations/004_stage9_sales_pos.sql, record_sale
// sections A (scalar input) and B (line items). Every rule here either matches
// the database exactly or is stricter than it, so a draft that passes here can
// never be rejected by those sections. Where this file is stricter, the reason
// is noted next to the rule.
//
// The values returned are already in the form the database stores, so the
// database's own normalisation (btrim, regexp_replace, numeric cast) changes
// nothing and the stored values and request fingerprint equal what was sent.
//
// No floating-point arithmetic is used: quantities are parsed to bigint
// thousandths with money.ts.

import type {
  PaymentMethod,
  QuantityMilli,
  RecordSaleItemPayload,
  RecordSalePayload,
  SaleDraft,
  SaleField,
  SaleFieldError,
} from '../types/sales.ts'
import { PAYMENT_METHODS } from '../types/sales.ts'
import {
  MAX_QUANTITY_MILLI,
  formatQuantityMilli,
  parseQuantityToMilli,
} from './money.ts'

// ---------------------------------------------------------------------------
// Limits (from migration 004)
// ---------------------------------------------------------------------------

export const MIN_SALE_LINES = 1
export const MAX_SALE_LINES = 200
export const MAX_CUSTOMER_NAME_LENGTH = 120
export const MAX_NOTE_LENGTH = 300
export const MIN_PHONE_DIGITS = 6
export const MAX_PHONE_DIGITS = 15

/** c_uuid_re in record_sale (case-insensitive hex, 8-4-4-4-12). */
const UUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/

/**
 * Removed from phone numbers: ASCII whitespace (space, tab, line feed,
 * vertical tab, form feed, carriage return), '(' , ')' and '-'.
 * Deliberately not JavaScript's \s, which also matches Unicode spaces.
 * The database removes [[:space:]()-]; anything it might additionally treat
 * as a space is rejected below instead of removed, so both sides agree.
 */
const PHONE_REMOVABLE_RE = /[ \t\n\v\f\r()-]/g

/** Phone pattern of the database (ASCII digits only). */
const PHONE_RE = /^[+]?[0-9]{6,15}$/

/** PostgreSQL btrim(text) with no second argument removes spaces (U+0020) only. */
const LEADING_SPACES_RE = /^ +/
const TRAILING_SPACES_RE = / +$/

/** Unpaired UTF-16 surrogates: cannot be encoded as UTF-8 or stored. */
const LONE_SURROGATE_RE = /\p{Cs}/u

/**
 * True when the text has a C0 control character (U+0000 to U+001F) or DEL.
 * With allowLineBreaks, tab, line feed and carriage return are permitted.
 */
function hasControlCharacter(value: string, allowLineBreaks: boolean): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (code === 0x7f) return true
    if (code < 0x20) {
      if (allowLineBreaks && (code === 0x09 || code === 0x0a || code === 0x0d)) continue
      return true
    }
  }
  return false
}

// ---------------------------------------------------------------------------
// Result types
// ---------------------------------------------------------------------------

export type SaleValidationCode =
  | 'payment_method_invalid'
  | 'customer_name_required_for_credit'
  | 'customer_name_too_long'
  | 'customer_name_invalid_characters'
  | 'customer_phone_invalid'
  | 'note_too_long'
  | 'note_invalid_characters'
  | 'lines_empty'
  | 'lines_too_many'
  | 'line_product_missing'
  | 'line_product_invalid'
  | 'line_product_duplicate'
  | 'line_quantity_missing'
  | 'line_quantity_invalid'
  | 'line_quantity_not_positive'
  | 'line_quantity_too_many_decimals'
  | 'line_quantity_too_large'
  | 'business_invalid'
  | 'idempotency_key_invalid'

/** A field error with a stable code (tests and UI logic match on the code). */
export interface SaleValidationIssue extends SaleFieldError {
  readonly code: SaleValidationCode
}

export interface ValidatedSaleLine {
  /** 1-based position in the cart. */
  readonly lineNumber: number
  /** Lower-case UUID text (the database compares UUIDs case-insensitively). */
  readonly productId: string
  readonly quantityMilli: QuantityMilli
  /** Canonical three-decimal text sent to the database, e.g. "2.500". */
  readonly quantity: string
}

export interface ValidatedSale {
  readonly paymentMethod: PaymentMethod
  /** Spaces trimmed; null when blank. */
  readonly customerName: string | null
  /** Separators removed; null when blank. */
  readonly customerPhone: string | null
  /** Spaces trimmed; null when blank. */
  readonly note: string | null
  /** In cart order. */
  readonly lines: readonly ValidatedSaleLine[]
}

export type SaleValidationResult =
  | { readonly ok: true; readonly value: ValidatedSale }
  | { readonly ok: false; readonly errors: readonly SaleValidationIssue[] }

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function issue(
  field: SaleField,
  code: SaleValidationCode,
  message: string,
  line?: number,
): SaleValidationIssue {
  return line === undefined ? { field, code, message } : { field, code, line, message }
}

/** Exactly PostgreSQL btrim(text): removes leading and trailing U+0020 only. */
export function trimSpacesLikePostgres(value: string): string {
  return value.replace(LEADING_SPACES_RE, '').replace(TRAILING_SPACES_RE, '')
}

/** Character count as PostgreSQL char_length (Unicode code points). */
export function countCodePoints(value: string): number {
  return Array.from(value).length
}

export function isUuid(value: string): boolean {
  return UUID_RE.test(value)
}

function isPaymentMethod(value: unknown): value is PaymentMethod {
  return typeof value === 'string' && (PAYMENT_METHODS as readonly string[]).includes(value)
}

/**
 * Normalises a phone number exactly as the database would and checks it.
 * Returns null for blank input. Characters other than ASCII whitespace,
 * '(', ')' and '-' are never removed; they make the number invalid.
 */
export function normalizePhone(
  input: string,
): { readonly ok: true; readonly value: string | null } | { readonly ok: false } {
  const stripped = input.replace(PHONE_REMOVABLE_RE, '')
  if (stripped === '') return { ok: true, value: null }
  return PHONE_RE.test(stripped) ? { ok: true, value: stripped } : { ok: false }
}

// ---------------------------------------------------------------------------
// Field validators
// ---------------------------------------------------------------------------

function validateCustomerName(
  raw: string,
  errors: SaleValidationIssue[],
): string | null {
  const name = trimSpacesLikePostgres(raw)
  if (name === '') return null

  // Stricter than the database: control characters (tabs, line breaks, NUL)
  // are not accepted in a name. NUL and lone surrogates cannot be stored.
  if (hasControlCharacter(name, false) || LONE_SURROGATE_RE.test(name)) {
    errors.push(
      issue('customerName', 'customer_name_invalid_characters', 'Customer name contains characters that are not allowed.'),
    )
    return name
  }

  if (countCodePoints(name) > MAX_CUSTOMER_NAME_LENGTH) {
    errors.push(
      issue('customerName', 'customer_name_too_long', `Customer name must be ${MAX_CUSTOMER_NAME_LENGTH} characters or fewer.`),
    )
  }
  return name
}

function validateNote(raw: string, errors: SaleValidationIssue[]): string | null {
  const note = trimSpacesLikePostgres(raw)
  if (note === '') return null

  // Line breaks and tabs are allowed. NUL and lone surrogates cannot be
  // stored; other control characters are rejected (stricter than the database).
  if (hasControlCharacter(note, true) || LONE_SURROGATE_RE.test(note)) {
    errors.push(issue('note', 'note_invalid_characters', 'Note contains characters that are not allowed.'))
    return note
  }

  if (countCodePoints(note) > MAX_NOTE_LENGTH) {
    errors.push(issue('note', 'note_too_long', `Note must be ${MAX_NOTE_LENGTH} characters or fewer.`))
  }
  return note
}

function validateLines(
  draft: SaleDraft,
  errors: SaleValidationIssue[],
): ValidatedSaleLine[] {
  const lines = Array.isArray(draft.lines) ? draft.lines : []

  if (lines.length < MIN_SALE_LINES) {
    errors.push(issue('lines', 'lines_empty', 'Add at least one product to the sale.'))
    return []
  }
  if (lines.length > MAX_SALE_LINES) {
    errors.push(
      issue('lines', 'lines_too_many', `A sale can have at most ${MAX_SALE_LINES} lines (this one has ${lines.length}).`),
    )
  }

  const validated: ValidatedSaleLine[] = []
  const firstLineByProduct = new Map<string, number>()

  lines.forEach((line, index) => {
    const lineNumber = index + 1
    const rawProductId = typeof line?.productId === 'string' ? line.productId : ''
    const rawQuantity = typeof line?.quantityInput === 'string' ? line.quantityInput : ''

    // Product. Stricter than the database: no surrounding spaces are trimmed,
    // since product ids come from the catalogue, not from typing.
    let productId: string | null = null
    if (rawProductId === '') {
      errors.push(issue('lines', 'line_product_missing', 'Choose a product.', lineNumber))
    } else if (!isUuid(rawProductId)) {
      errors.push(issue('lines', 'line_product_invalid', 'This product reference is not valid.', lineNumber))
    } else {
      const normalizedId = rawProductId.toLowerCase()
      const firstLine = firstLineByProduct.get(normalizedId)
      if (firstLine !== undefined) {
        errors.push(
          issue(
            'lines',
            'line_product_duplicate',
            `This product is already on line ${firstLine}; combine the quantities.`,
            lineNumber,
          ),
        )
      } else {
        firstLineByProduct.set(normalizedId, lineNumber)
        productId = normalizedId
      }
    }

    // Quantity. Spaces around typed input are ignored (the database also
    // btrims). Stricter than the database: plain decimal text only (no sign,
    // exponent or bare leading/trailing point) and at most three decimals
    // written (the database would accept "1.5000").
    let quantityMilli: QuantityMilli | null = null
    const quantityText = trimSpacesLikePostgres(rawQuantity)
    if (quantityText === '') {
      errors.push(issue('lines', 'line_quantity_missing', 'Enter a quantity.', lineNumber))
    } else {
      const parsed = parseQuantityToMilli(quantityText)
      if (parsed.ok) {
        quantityMilli = parsed.value
      } else {
        switch (parsed.reason) {
          case 'negative':
          case 'zero_not_allowed':
            errors.push(
              issue('lines', 'line_quantity_not_positive', 'Quantity must be greater than 0.', lineNumber),
            )
            break
          case 'too_many_decimals':
            errors.push(
              issue(
                'lines',
                'line_quantity_too_many_decimals',
                'Quantity can have at most 3 decimal places.',
                lineNumber,
              ),
            )
            break
          case 'out_of_range':
            errors.push(
              issue(
                'lines',
                'line_quantity_too_large',
                `Quantity must be at most ${formatQuantityMilli(MAX_QUANTITY_MILLI)}.`,
                lineNumber,
              ),
            )
            break
          default:
            errors.push(
              issue('lines', 'line_quantity_invalid', 'Enter the quantity as a number, e.g. 2 or 2.5.', lineNumber),
            )
        }
      }
    }

    if (productId !== null && quantityMilli !== null) {
      validated.push({
        lineNumber,
        productId,
        quantityMilli,
        quantity: formatQuantityMilli(quantityMilli),
      })
    }
  })

  return validated
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Validates a sale draft. Returns every problem found (not just the first),
 * each tagged with its field and, for cart lines, the 1-based line number.
 */
export function validateSaleDraft(draft: SaleDraft): SaleValidationResult {
  const errors: SaleValidationIssue[] = []

  // Stricter than the database: the exact lower-case value is required
  // (the database would also accept " Cash ").
  const paymentMethod = isPaymentMethod(draft.paymentMethod) ? draft.paymentMethod : null
  if (paymentMethod === null) {
    errors.push(issue('paymentMethod', 'payment_method_invalid', 'Choose cash, UPI, card or credit (khata).'))
  }

  const customerName = validateCustomerName(
    typeof draft.customerName === 'string' ? draft.customerName : '',
    errors,
  )

  const phone = normalizePhone(typeof draft.customerPhone === 'string' ? draft.customerPhone : '')
  if (!phone.ok) {
    errors.push(
      issue(
        'customerPhone',
        'customer_phone_invalid',
        `Enter ${MIN_PHONE_DIGITS} to ${MAX_PHONE_DIGITS} digits, optionally starting with +. Spaces, brackets and hyphens are allowed.`,
      ),
    )
  }

  if (paymentMethod === 'credit' && customerName === null) {
    errors.push(
      issue('customerName', 'customer_name_required_for_credit', 'A customer name is required for credit (khata) sales.'),
    )
  }

  const note = validateNote(typeof draft.note === 'string' ? draft.note : '', errors)

  const lines = validateLines(draft, errors)

  if (errors.length > 0 || paymentMethod === null || !phone.ok) {
    return { ok: false, errors }
  }

  return {
    ok: true,
    value: {
      paymentMethod,
      customerName,
      customerPhone: phone.value,
      note,
      lines,
    },
  }
}

/** Errors for one form field (and optionally one cart line), for display. */
export function errorsForField(
  errors: readonly SaleValidationIssue[],
  field: SaleField,
  line?: number,
): SaleValidationIssue[] {
  return errors.filter(
    (error) => error.field === field && (line === undefined || error.line === line),
  )
}

/**
 * Builds the exact record_sale arguments from a validated sale. The business
 * id and idempotency key must be UUIDs (the database requires both).
 * Items keep cart order; no price is ever sent.
 */
export function buildRecordSalePayload(
  sale: ValidatedSale,
  businessId: string,
  idempotencyKey: string,
):
  | { readonly ok: true; readonly value: RecordSalePayload }
  | { readonly ok: false; readonly errors: readonly SaleValidationIssue[] } {
  const errors: SaleValidationIssue[] = []
  if (!isUuid(businessId)) {
    errors.push(issue('business', 'business_invalid', 'No valid business is selected.'))
  }
  if (!isUuid(idempotencyKey)) {
    errors.push(issue('business', 'idempotency_key_invalid', 'The checkout reference is not valid.'))
  }
  if (errors.length > 0) return { ok: false, errors }

  const items: RecordSaleItemPayload[] = sale.lines.map((line) => ({
    product_id: line.productId,
    quantity: line.quantity,
  }))

  return {
    ok: true,
    value: {
      p_business_id: businessId.toLowerCase(),
      p_idempotency_key: idempotencyKey.toLowerCase(),
      p_payment_method: sale.paymentMethod,
      p_items: items,
      p_customer_name: sale.customerName,
      p_customer_phone: sale.customerPhone,
      p_note: sale.note,
    },
  }
}
