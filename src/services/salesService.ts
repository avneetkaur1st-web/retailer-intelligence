// Stage 9 sales service: the browser's only path to sales data.
//
// Writes go through exactly one call: supabase.rpc('record_sale', …). The
// browser never inserts or updates sales, sale_items, invoice counters,
// products or inventory movements. Reads use the signed-in user's client, so
// row-level security applies (no service-role key anywhere).
//
// The client is passed in rather than imported. The app's client module reads
// Vite's import.meta.env, which does not exist under Node's test runner; taking
// the client as a parameter keeps this module testable without a mocking
// framework. Callers pass `asSalesClient(supabase)`.
//
// This service never retries, never creates an idempotency key and never
// decides what happens to a key: it returns classified outcomes, and the
// checkout flow applies the approved key rules.

import type { SupabaseClient } from '@supabase/supabase-js'
import type {
  PaymentMethod,
  PaymentStatus,
  RecordSalePayload,
  SaleItemRecord,
  SaleRecord,
} from '../types/sales.ts'
import { PAYMENT_METHODS, PAYMENT_STATUSES } from '../types/sales.ts'
import {
  estimateLineTotalPaise,
  parseMoneyToPaise,
  parseQuantityToMilli,
  parseUnitPriceToPaise,
  sumPaise,
} from '../utils/money.ts'
import {
  classifyKeyLookup,
  classifyRecordSaleResponse,
  classifyRecordSaleThrown,
  type KeyLookupOutcome,
  type RecordSaleOutcome,
  type SaleErrorDiagnostics,
} from '../utils/saleErrors.ts'
import {
  MAX_CUSTOMER_NAME_LENGTH,
  MAX_NOTE_LENGTH,
  MAX_SALE_LINES,
  buildRecordSalePayload,
  countCodePoints,
  isUuid,
  type SaleValidationIssue,
  type ValidatedSale,
} from '../utils/saleValidation.ts'

// ---------------------------------------------------------------------------
// Client interface (reads and the one RPC only; no write methods exist here)
// ---------------------------------------------------------------------------

export interface PostgrestResponseLike {
  readonly data: unknown
  readonly error: unknown
  readonly status?: number
}

export interface SalesFilterBuilder extends PromiseLike<PostgrestResponseLike> {
  eq(column: string, value: string): SalesFilterBuilder
  order(column: string, options: { ascending: boolean }): SalesFilterBuilder
  limit(count: number): SalesFilterBuilder
}

export interface SalesClient {
  rpc(fn: 'record_sale', args: RecordSalePayload): PromiseLike<PostgrestResponseLike>
  from(table: 'sales' | 'sale_items'): { select(columns: string): SalesFilterBuilder }
}

/** Adapts the app's Supabase client (or null when it is not configured). */
export function asSalesClient(client: SupabaseClient | null): SalesClient | null {
  return client as unknown as SalesClient | null
}

export const SALE_SELECT_COLUMNS =
  'id, business_id, invoice_seq, invoice_number, idempotency_key, status, payment_method, payment_status, total_amount, amount_paid, total_cost, line_count, customer_name, customer_phone, note, created_by, created_at'

/** For totals and charts, which never show who bought: no customer details or notes. */
export const SALE_TOTALS_SELECT_COLUMNS =
  'id, business_id, invoice_seq, invoice_number, idempotency_key, status, payment_method, payment_status, total_amount, amount_paid, total_cost, line_count, created_by, created_at'

export const SALE_ITEM_SELECT_COLUMNS =
  'id, sale_id, business_id, line_number, product_id, sku_snapshot, product_name_snapshot, unit_label_snapshot, quantity, unit_price, unit_cost, line_total, line_cost, created_at'

const RPC_ARGUMENT_NAMES = [
  'p_business_id',
  'p_idempotency_key',
  'p_payment_method',
  'p_items',
  'p_customer_name',
  'p_customer_phone',
  'p_note',
] as const

const TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/
const PHONE_RE = /^[+]?[0-9]{6,15}$/
const QUANTITY_TEXT_RE = /^\d{1,9}\.\d{3}$/

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function asText(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null
}

function diagnosticsOf(error: unknown, status: unknown): SaleErrorDiagnostics {
  const httpStatus = typeof status === 'number' && Number.isInteger(status) ? status : null
  if (isPlainObject(error)) {
    const code = asText(error.code)
    return {
      code,
      sqlstate: code !== null && /^[0-9A-Z]{5}$/.test(code) ? code : null,
      httpStatus,
      hint: asText(error.hint),
      message: asText(error.message),
      details: asText(error.details),
    }
  }
  return {
    code: null,
    sqlstate: null,
    httpStatus,
    hint: null,
    message: error instanceof Error ? error.message || null : typeof error === 'string' ? error || null : null,
    details: null,
  }
}

function noDiagnostics(): SaleErrorDiagnostics {
  return { code: null, sqlstate: null, httpStatus: null, hint: null, message: null, details: null }
}

/** Runs a query, turning a thrown exception into an error response. */
async function runQuery(query: PromiseLike<PostgrestResponseLike>): Promise<PostgrestResponseLike> {
  try {
    const response = await query
    return isPlainObject(response) ? response : { data: null, error: { message: 'Empty response.' }, status: 0 }
  } catch (error: unknown) {
    return { data: null, error, status: 0 }
  }
}

// ---------------------------------------------------------------------------
// Checkout RPC
// ---------------------------------------------------------------------------

/** Builds the exact seven record_sale arguments from a validated sale. */
export function prepareRecordSalePayload(
  sale: ValidatedSale,
  businessId: string,
  idempotencyKey: string,
):
  | { readonly ok: true; readonly payload: RecordSalePayload }
  | { readonly ok: false; readonly errors: readonly SaleValidationIssue[] } {
  const built = buildRecordSalePayload(sale, businessId, idempotencyKey)
  return built.ok ? { ok: true, payload: built.value } : { ok: false, errors: built.errors }
}

/** Structural check that a payload has exactly the seven named arguments. */
export function isRecordSalePayload(value: unknown): value is RecordSalePayload {
  if (!isPlainObject(value)) return false
  const keys = Object.keys(value).sort()
  const expected = [...RPC_ARGUMENT_NAMES].sort()
  if (keys.length !== expected.length || keys.some((key, i) => key !== expected[i])) return false
  if (typeof value.p_business_id !== 'string' || !isUuid(value.p_business_id)) return false
  if (typeof value.p_idempotency_key !== 'string' || !isUuid(value.p_idempotency_key)) return false
  if (typeof value.p_payment_method !== 'string' || !(PAYMENT_METHODS as readonly string[]).includes(value.p_payment_method)) {
    return false
  }
  for (const field of ['p_customer_name', 'p_customer_phone', 'p_note'] as const) {
    if (value[field] !== null && typeof value[field] !== 'string') return false
  }
  const items = value.p_items
  if (!Array.isArray(items) || items.length < 1 || items.length > MAX_SALE_LINES) return false
  return items.every(
    (item) =>
      isPlainObject(item) &&
      Object.keys(item).length === 2 &&
      typeof item.product_id === 'string' &&
      isUuid(item.product_id) &&
      typeof item.quantity === 'string' &&
      QUANTITY_TEXT_RE.test(item.quantity),
  )
}

export type RecordSaleCallResult =
  /** The request was not sent; nothing can have been recorded by it. */
  | { readonly kind: 'not_sent'; readonly reason: 'client_unavailable' | 'invalid_payload' }
  /** The request was sent once; the outcome is classified (success or failure). */
  | { readonly kind: 'sent'; readonly outcome: RecordSaleOutcome }

/**
 * Sends one record_sale request with exactly the given payload (send the
 * payload saved by the pending-checkout store, unchanged). Exactly one RPC
 * call; no retry; no key is created or changed here.
 */
export async function recordSale(
  client: SalesClient | null,
  payload: RecordSalePayload,
): Promise<RecordSaleCallResult> {
  if (client === null || typeof client?.rpc !== 'function') {
    return { kind: 'not_sent', reason: 'client_unavailable' }
  }
  if (!isRecordSalePayload(payload)) {
    return { kind: 'not_sent', reason: 'invalid_payload' }
  }
  try {
    const response = await client.rpc('record_sale', payload)
    return { kind: 'sent', outcome: classifyRecordSaleResponse(isPlainObject(response) ? response : {}) }
  } catch (error: unknown) {
    return { kind: 'sent', outcome: classifyRecordSaleThrown(error) }
  }
}

// ---------------------------------------------------------------------------
// Row parsing (fail closed)
// ---------------------------------------------------------------------------

export type RowProblem = string

/** Parses and validates one sales row; returns a problem description on failure. */
export function parseSaleRow(
  row: unknown,
  expectedBusinessId: string,
  options: { readonly customerOmitted?: boolean } = {},
): SaleRecord | RowProblem {
  if (!isPlainObject(row)) return 'row is not an object'
  // A read without customer columns has nothing to check for them.
  const r = options.customerOmitted
    ? { ...row, customer_name: null, customer_phone: null, note: null }
    : row
  if (typeof r.id !== 'string' || !isUuid(r.id)) return 'invalid id'
  if (typeof r.business_id !== 'string' || r.business_id.toLowerCase() !== expectedBusinessId.toLowerCase()) {
    return 'business does not match'
  }
  if (typeof r.idempotency_key !== 'string' || !isUuid(r.idempotency_key)) return 'invalid idempotency_key'
  if (r.status !== 'completed') return 'unexpected status'
  if (typeof r.invoice_seq !== 'number' || !Number.isSafeInteger(r.invoice_seq) || r.invoice_seq < 1) {
    return 'invalid invoice_seq'
  }
  if (r.invoice_number !== `INV-${String(r.invoice_seq).padStart(6, '0')}`) return 'invoice_number does not match invoice_seq'
  if (typeof r.payment_method !== 'string' || !(PAYMENT_METHODS as readonly string[]).includes(r.payment_method)) {
    return 'invalid payment_method'
  }
  if (typeof r.payment_status !== 'string' || !(PAYMENT_STATUSES as readonly string[]).includes(r.payment_status)) {
    return 'invalid payment_status'
  }
  const total = typeof r.total_amount === 'number' || typeof r.total_amount === 'string' ? parseMoneyToPaise(r.total_amount) : null
  const paid = typeof r.amount_paid === 'number' || typeof r.amount_paid === 'string' ? parseMoneyToPaise(r.amount_paid) : null
  const cost = typeof r.total_cost === 'number' || typeof r.total_cost === 'string' ? parseMoneyToPaise(r.total_cost) : null
  if (!total?.ok || !paid?.ok || !cost?.ok) return 'invalid amount'
  if (paid.value > total.value) return 'amount_paid exceeds total'

  const method = r.payment_method as PaymentMethod
  const status = r.payment_status as PaymentStatus
  if (method === 'credit') {
    if (status !== 'unpaid' || paid.value !== 0n) return 'credit sale must be unpaid with nothing paid'
  } else if (status !== 'paid' || paid.value !== total.value) {
    return 'paid sale must be paid in full'
  }

  if (typeof r.line_count !== 'number' || !Number.isInteger(r.line_count) || r.line_count < 1 || r.line_count > MAX_SALE_LINES) {
    return 'invalid line_count'
  }
  // A blank name means the same as none: a walk-in bill.
  const name = typeof r.customer_name === 'string' && r.customer_name.trim() === '' ? null : r.customer_name
  if (name !== null && (typeof name !== 'string' || countCodePoints(name) < 1 || countCodePoints(name) > MAX_CUSTOMER_NAME_LENGTH)) {
    return 'invalid customer_name'
  }
  if (method === 'credit' && name === null && !options.customerOmitted) return 'credit sale without customer name'
  const phone = r.customer_phone
  if (phone !== null && (typeof phone !== 'string' || !PHONE_RE.test(phone))) return 'invalid customer_phone'
  const note = r.note
  if (note !== null && (typeof note !== 'string' || countCodePoints(note) > MAX_NOTE_LENGTH)) return 'invalid note'
  if (r.created_by !== null && (typeof r.created_by !== 'string' || !isUuid(r.created_by))) return 'invalid created_by'
  if (typeof r.created_at !== 'string' || !TIMESTAMP_RE.test(r.created_at)) return 'invalid created_at'

  return {
    id: r.id.toLowerCase(),
    businessId: r.business_id.toLowerCase(),
    invoiceSeq: r.invoice_seq,
    invoiceNumber: r.invoice_number,
    idempotencyKey: r.idempotency_key.toLowerCase(),
    paymentMethod: method,
    paymentStatus: status,
    totalPaise: total.value,
    amountPaidPaise: paid.value,
    totalCostPaise: cost.value,
    lineCount: r.line_count,
    customerName: name as string | null,
    customerPhone: phone as string | null,
    note: note as string | null,
    createdBy: r.created_by === null ? null : (r.created_by as string).toLowerCase(),
    createdAt: r.created_at,
  }
}

function boundedText(value: unknown, min: number, max: number): value is string {
  return typeof value === 'string' && countCodePoints(value) >= min && countCodePoints(value) <= max
}

/** Parses and validates one sale_items row against its sale. */
export function parseSaleItemRow(row: unknown, sale: SaleRecord): SaleItemRecord | RowProblem {
  if (!isPlainObject(row)) return 'item is not an object'
  const r = row
  if (typeof r.id !== 'string' || !isUuid(r.id)) return 'invalid item id'
  if (typeof r.sale_id !== 'string' || r.sale_id.toLowerCase() !== sale.id) return 'item sale does not match'
  if (typeof r.business_id !== 'string' || r.business_id.toLowerCase() !== sale.businessId) return 'item business does not match'
  if (typeof r.line_number !== 'number' || !Number.isInteger(r.line_number) || r.line_number < 1 || r.line_number > MAX_SALE_LINES) {
    return 'invalid line_number'
  }
  if (typeof r.product_id !== 'string' || !isUuid(r.product_id)) return 'invalid product_id'
  if (!boundedText(r.sku_snapshot, 1, 64)) return 'invalid sku_snapshot'
  if (!boundedText(r.product_name_snapshot, 1, 200)) return 'invalid product_name_snapshot'
  if (!boundedText(r.unit_label_snapshot, 1, 32)) return 'invalid unit_label_snapshot'

  const numeric = (value: unknown) => typeof value === 'number' || typeof value === 'string'
  if (!numeric(r.quantity) || !numeric(r.unit_price) || !numeric(r.unit_cost) || !numeric(r.line_total) || !numeric(r.line_cost)) {
    return 'missing numeric field'
  }
  const quantity = parseQuantityToMilli(r.quantity as number | string)
  const unitPrice = parseUnitPriceToPaise(r.unit_price as number | string)
  const unitCost = parseUnitPriceToPaise(r.unit_cost as number | string)
  const lineTotal = parseMoneyToPaise(r.line_total as number | string)
  const lineCost = parseMoneyToPaise(r.line_cost as number | string)
  if (!quantity.ok || !unitPrice.ok || !unitCost.ok || !lineTotal.ok || !lineCost.ok) return 'invalid numeric field'

  // Same rule as the table's CHECK: line = round(quantity x price, 2), in integers.
  if (estimateLineTotalPaise(quantity.value, unitPrice.value) !== lineTotal.value) return 'line_total does not match'
  if (estimateLineTotalPaise(quantity.value, unitCost.value) !== lineCost.value) return 'line_cost does not match'

  return {
    id: r.id.toLowerCase(),
    saleId: sale.id,
    lineNumber: r.line_number,
    productId: r.product_id.toLowerCase(),
    skuSnapshot: r.sku_snapshot as string,
    productNameSnapshot: r.product_name_snapshot as string,
    unitLabelSnapshot: r.unit_label_snapshot as string,
    quantityMilli: quantity.value,
    unitPricePaise: unitPrice.value,
    unitCostPaise: unitCost.value,
    lineTotalPaise: lineTotal.value,
    lineCostPaise: lineCost.value,
  }
}

// ---------------------------------------------------------------------------
// Lookup by idempotency key
// ---------------------------------------------------------------------------

export type SaleKeyLookupResult =
  | {
      /** A committed sale holds the key. `outcome` is valid retirement proof. */
      readonly status: 'found'
      readonly outcome: Extract<KeyLookupOutcome, { keyEffect: 'retire_after_reconcile' }>
      readonly sale: SaleRecord
    }
  | {
      /**
       * Nothing proven: keep the key. 'not_found' is not proof that nothing
       * committed; 'malformed' means a row was returned but failed validation.
       */
      readonly status: 'not_found' | 'failed' | 'ambiguous' | 'malformed' | 'unavailable'
      readonly keyEffect: 'keep'
      readonly message: string
      readonly diagnostics: SaleErrorDiagnostics
      readonly problem: string | null
    }

const LOOKUP_MESSAGES = {
  not_found: 'No recorded sale was found for this checkout yet. This does not prove it was not recorded.',
  failed: 'Sales could not be checked right now. Try again.',
  ambiguous: 'The sales check returned an unexpected result. Do not start a new sale.',
  malformed: 'The sales check returned an unexpected result. Do not start a new sale.',
  unavailable: 'Sales cannot be checked because the connection is not configured.',
} as const

/**
 * Reads the sale for (businessId, idempotencyKey) with the signed-in user's
 * client (RLS applies). Only a single valid row matching both values is
 * returned as found.
 */
export async function lookupSaleByIdempotencyKey(
  client: SalesClient | null,
  businessId: string,
  idempotencyKey: string,
): Promise<SaleKeyLookupResult> {
  const keep = (
    status: 'not_found' | 'failed' | 'ambiguous' | 'malformed' | 'unavailable',
    diagnostics: SaleErrorDiagnostics,
    problem: string | null = null,
  ): SaleKeyLookupResult => ({ status, keyEffect: 'keep', message: LOOKUP_MESSAGES[status], diagnostics, problem })

  if (client === null || typeof client?.from !== 'function') return keep('unavailable', noDiagnostics())
  if (typeof businessId !== 'string' || !isUuid(businessId) || typeof idempotencyKey !== 'string' || !isUuid(idempotencyKey)) {
    return keep('failed', noDiagnostics(), 'invalid argument')
  }
  const business = businessId.toLowerCase()
  const key = idempotencyKey.toLowerCase()

  const response = await runQuery(
    client.from('sales').select(SALE_SELECT_COLUMNS).eq('business_id', business).eq('idempotency_key', key).limit(2),
  )
  const outcome = classifyKeyLookup(response, { businessId: business, idempotencyKey: key })
  const diagnostics = diagnosticsOf(response.error, response.status)

  if (outcome.keyEffect === 'keep') {
    switch (outcome.reason) {
      case 'not_found':
        return keep('not_found', diagnostics)
      case 'lookup_failed':
        return keep('failed', diagnostics)
      case 'malformed':
        return keep('malformed', diagnostics, 'response is not a list of rows')
      case 'row_mismatch':
        return keep(Array.isArray(response.data) && response.data.length > 1 ? 'ambiguous' : 'malformed', diagnostics, 'row does not match')
    }
  }

  // classifyKeyLookup found exactly one matching row; also require that the
  // response held nothing else and that the row is a valid sale.
  if (!Array.isArray(response.data) || response.data.length !== 1) {
    return keep('ambiguous', diagnostics, 'unexpected number of rows')
  }
  const sale = parseSaleRow(outcome.row, business)
  if (typeof sale === 'string') return keep('malformed', diagnostics, sale)
  if (sale.idempotencyKey !== key) return keep('malformed', diagnostics, 'idempotency_key does not match')
  return { status: 'found', outcome, sale }
}

// ---------------------------------------------------------------------------
// Sale detail
// ---------------------------------------------------------------------------

export type SaleDetailResult =
  | { readonly ok: true; readonly sale: SaleRecord; readonly items: readonly SaleItemRecord[] }
  | {
      readonly ok: false
      readonly reason: 'unavailable' | 'invalid_argument' | 'query_failed' | 'not_found' | 'ambiguous' | 'malformed'
      readonly message: string
      readonly diagnostics: SaleErrorDiagnostics
      readonly problem: string | null
    }

const DETAIL_MESSAGES = {
  unavailable: 'Sales cannot be loaded because the connection is not configured.',
  invalid_argument: 'This sale reference is not valid.',
  query_failed: 'The sale could not be loaded. Try again.',
  not_found: 'This sale was not found for this store.',
  ambiguous: 'The sale could not be loaded reliably.',
  malformed: 'The sale could not be loaded reliably.',
} as const

/**
 * Reads one sale and its lines, both filtered by business and sale. A sale
 * that is missing, duplicated or inconsistent with its lines is an error,
 * never an empty receipt.
 */
export async function getSaleDetail(
  client: SalesClient | null,
  businessId: string,
  saleId: string,
): Promise<SaleDetailResult> {
  const failure = (
    reason: 'unavailable' | 'invalid_argument' | 'query_failed' | 'not_found' | 'ambiguous' | 'malformed',
    diagnostics: SaleErrorDiagnostics = noDiagnostics(),
    problem: string | null = null,
  ): SaleDetailResult => ({ ok: false, reason, message: DETAIL_MESSAGES[reason], diagnostics, problem })

  if (client === null || typeof client?.from !== 'function') return failure('unavailable')
  if (typeof businessId !== 'string' || !isUuid(businessId) || typeof saleId !== 'string' || !isUuid(saleId)) {
    return failure('invalid_argument')
  }
  const business = businessId.toLowerCase()
  const id = saleId.toLowerCase()

  const saleResponse = await runQuery(
    client.from('sales').select(SALE_SELECT_COLUMNS).eq('business_id', business).eq('id', id).limit(2),
  )
  if (saleResponse.error !== null && saleResponse.error !== undefined) {
    return failure('query_failed', diagnosticsOf(saleResponse.error, saleResponse.status))
  }
  if (!Array.isArray(saleResponse.data)) return failure('malformed', noDiagnostics(), 'sale response is not a list')
  if (saleResponse.data.length === 0) return failure('not_found')
  if (saleResponse.data.length > 1) return failure('ambiguous', noDiagnostics(), 'more than one sale returned')

  const sale = parseSaleRow(saleResponse.data[0], business)
  if (typeof sale === 'string') return failure('malformed', noDiagnostics(), sale)
  if (sale.id !== id) return failure('malformed', noDiagnostics(), 'sale id does not match')

  const itemResponse = await runQuery(
    client
      .from('sale_items')
      .select(SALE_ITEM_SELECT_COLUMNS)
      .eq('business_id', business)
      .eq('sale_id', id)
      .order('line_number', { ascending: true })
      .limit(MAX_SALE_LINES + 1),
  )
  if (itemResponse.error !== null && itemResponse.error !== undefined) {
    return failure('query_failed', diagnosticsOf(itemResponse.error, itemResponse.status))
  }
  if (!Array.isArray(itemResponse.data)) return failure('malformed', noDiagnostics(), 'items response is not a list')

  const items: SaleItemRecord[] = []
  for (const row of itemResponse.data) {
    const item = parseSaleItemRow(row, sale)
    if (typeof item === 'string') return failure('malformed', noDiagnostics(), item)
    items.push(item)
  }

  if (items.length !== sale.lineCount) return failure('malformed', noDiagnostics(), 'line count does not match')
  items.sort((a, b) => a.lineNumber - b.lineNumber)
  if (items.some((item, i) => item.lineNumber !== i + 1)) return failure('malformed', noDiagnostics(), 'line numbers are not 1..n')
  if (new Set(items.map((item) => item.productId)).size !== items.length) {
    return failure('malformed', noDiagnostics(), 'duplicate product in sale')
  }
  if (sumPaise(items.map((item) => item.lineTotalPaise)) !== sale.totalPaise) {
    return failure('malformed', noDiagnostics(), 'line totals do not add up to the sale total')
  }
  if (sumPaise(items.map((item) => item.lineCostPaise)) !== sale.totalCostPaise) {
    return failure('malformed', noDiagnostics(), 'line costs do not add up to the sale cost')
  }

  return { ok: true, sale, items }
}
