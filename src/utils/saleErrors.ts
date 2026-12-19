// Classification of public.record_sale responses (pure: no network or database).
//
// Contract source: supabase/migrations/004_stage9_sales_pos.sql (record_sale).
// Response shape: @supabase/postgrest-js 2.x, which resolves rpc() calls to
//   { data, error, status } and never throws unless the request is aborted.
//   - Network failure: error { message: 'TypeError: …', code: '' }, status 0.
//   - Non-2xx with an unparseable body (gateway HTML): error { message: body }.
//   - 2xx with an unparseable body: error { message: body }, status 2xx.
//   - POST (rpc) requests are never retried by the library itself.
//
// Key rules (approved design: one open idempotency key per business):
//   - The key is consumed only by a committed sale: a success or replay, an
//     idempotency conflict (a committed sale with this key exists), or a
//     lookup that returns a committed row with this key.
//   - Every other outcome, including every rejection, keeps the same key.
//     A lookup that returns no row keeps the key.
//   - A conflict leads to reconciliation, never to a fresh checkout.
//   - Missing-function errors, network errors and malformed successes prove
//     nothing about earlier attempts.
//
// Customer-facing messages are fixed text chosen here. Raw database text is
// kept only in `diagnostics`.

import type {
  PaymentMethod,
  PaymentStatus,
  RecordSaleResult,
  SaleError,
  SaleErrorKind,
} from '../types/sales.ts'
import { PAYMENT_METHODS, PAYMENT_STATUSES } from '../types/sales.ts'
import { parseMoneyToPaise } from './money.ts'
import { MAX_SALE_LINES, isUuid } from './saleValidation.ts'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** Fine-grained cause, for logic and diagnostics. */
export type SaleErrorReason =
  | 'payload_rejected'
  | 'idempotency_conflict'
  | 'product_missing'
  | 'product_inactive'
  | 'insufficient_stock'
  | 'amount_cap'
  | 'access_denied'
  | 'lock_timeout'
  | 'serialization_failure'
  | 'deadlock'
  | 'statement_timeout'
  | 'unique_violation'
  | 'api_database_unavailable'
  | 'session_invalid'
  | 'function_missing'
  | 'internal_error'
  | 'unknown_hint'
  | 'unknown_sqlstate'
  | 'unknown_api_error'
  | 'network_failure'
  | 'aborted'
  | 'timeout'
  | 'gateway_error'
  | 'rate_limited'
  | 'server_error'
  | 'http_error'
  | 'unreadable_success_body'
  | 'malformed_success'

/**
 * What to do with the open idempotency key.
 *   keep:                   reuse it for the next attempt (always, unless proven used).
 *   retire_after_reconcile: a committed sale holds it; reconcile, then retire.
 */
export type SaleKeyEffect = 'keep' | 'retire_after_reconcile'

/**
 * Next step for the checkout.
 *   retry_same_key: the outcome is unknown; retry with the same key and payload.
 *   fix_cart:       the attempt was refused; the cart may be edited, same key.
 *   reconcile:      show the existing sale; never start a new checkout automatically.
 *   sign_in:        the session must be renewed; then retry with the same key.
 *   blocked:        needs a fix outside the cart (access, deployment, server).
 */
export type SaleNextStep = 'retry_same_key' | 'fix_cart' | 'reconcile' | 'sign_in' | 'blocked'

/** Everything the server sent, preserved for logs. Never shown to customers. */
export interface SaleErrorDiagnostics {
  readonly code: string | null
  readonly sqlstate: string | null
  readonly httpStatus: number | null
  readonly hint: string | null
  readonly message: string | null
  readonly details: string | null
}

export interface SaleErrorClassification extends SaleError {
  readonly reason: SaleErrorReason
  readonly keyEffect: SaleKeyEffect
  readonly nextStep: SaleNextStep
  readonly diagnostics: SaleErrorDiagnostics
}

export type RecordSaleOutcome =
  | {
      readonly kind: 'success'
      readonly result: RecordSaleResult
      /** A committed sale holds the key: retire it after showing the receipt. */
      readonly keyEffect: 'retire'
    }
  | { readonly kind: 'failure'; readonly error: SaleErrorClassification }

/** The fields of a postgrest-js response that matter here. */
export interface RpcResponseLike {
  readonly data?: unknown
  readonly error?: unknown
  readonly status?: unknown
}

// ---------------------------------------------------------------------------
// Customer-facing messages (never raw database text)
// ---------------------------------------------------------------------------

const MESSAGES: Readonly<Record<SaleErrorReason, string>> = {
  payload_rejected: 'Some sale details were not accepted. Check the sale and try again.',
  idempotency_conflict: 'An earlier checkout was already recorded. Review it before starting a new sale.',
  product_missing: 'One or more products are no longer in this store. Update the cart and try again.',
  product_inactive: 'One or more products are archived and cannot be sold. Update the cart and try again.',
  insufficient_stock: 'There is not enough stock for one or more products. Update the quantities and try again.',
  amount_cap: 'The sale amount is above the supported maximum. Reduce the quantities and try again.',
  access_denied: 'This account cannot record sales for this store.',
  lock_timeout: 'The store is busy finishing another sale. Retrying safely…',
  serialization_failure: 'The sale could not be confirmed yet. Retrying safely…',
  deadlock: 'The sale could not be confirmed yet. Retrying safely…',
  statement_timeout: 'The sale took too long to confirm. Retrying safely…',
  unique_violation: 'The sale could not be confirmed yet. Retrying safely…',
  api_database_unavailable: 'The sales service is temporarily unavailable. Retrying safely…',
  session_invalid: 'Your session has expired. Sign in again to finish this sale.',
  function_missing: 'Sales are not available yet. Please try again later.',
  internal_error: 'Something went wrong while recording the sale. Do not start a new sale; check sales history first.',
  unknown_hint: 'The sale could not be recorded. Do not start a new sale; check sales history first.',
  unknown_sqlstate: 'The sale could not be recorded. Do not start a new sale; check sales history first.',
  unknown_api_error: 'The sales service returned an unexpected error. Do not start a new sale; check sales history first.',
  network_failure: 'Connection lost. The sale may or may not have been recorded. Retrying safely…',
  aborted: 'The request was interrupted. The sale may or may not have been recorded.',
  timeout: 'No reply in time. The sale may or may not have been recorded. Retrying safely…',
  gateway_error: 'The sales service did not reply. The sale may or may not have been recorded. Retrying safely…',
  rate_limited: 'Too many requests. Retrying safely…',
  server_error: 'The sales service failed to reply. The sale may or may not have been recorded.',
  http_error: 'Unexpected reply from the sales service. The sale may or may not have been recorded.',
  unreadable_success_body: 'The sale reply could not be read. It may have been recorded. Retrying safely…',
  malformed_success: 'The sale reply was incomplete. It may have been recorded. Retrying safely…',
}

/** Customer-safe message for a reason. */
export function saleErrorMessage(reason: SaleErrorReason): string {
  return MESSAGES[reason]
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const SQLSTATE_RE = /^[0-9A-Z]{5}$/
const POSTGREST_CODE_RE = /^PGRST\d{3}$/
const TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/

function asText(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null
}

function asHttpStatus(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 999 ? value : null
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function is2xx(status: number | null): boolean {
  return status !== null && status >= 200 && status <= 299
}

function readDiagnostics(error: unknown, httpStatus: number | null): SaleErrorDiagnostics {
  if (isObject(error)) {
    const code = asText(error.code)
    return {
      code,
      sqlstate: code !== null && SQLSTATE_RE.test(code) ? code : null,
      httpStatus,
      hint: asText(error.hint),
      message: asText(error.message),
      details: asText(error.details),
    }
  }
  if (error instanceof Error) {
    return { code: null, sqlstate: null, httpStatus, hint: null, message: error.message || null, details: null }
  }
  return {
    code: null,
    sqlstate: null,
    httpStatus,
    hint: null,
    message: typeof error === 'string' && error !== '' ? error : null,
    details: null,
  }
}

interface ReasonPolicy {
  readonly kind: SaleErrorKind
  readonly nextStep: SaleNextStep
  readonly autoRetry: boolean
}

const POLICY: Readonly<Record<SaleErrorReason, ReasonPolicy>> = {
  payload_rejected: { kind: 'payload_rejected', nextStep: 'fix_cart', autoRetry: false },
  idempotency_conflict: { kind: 'idempotency_conflict', nextStep: 'reconcile', autoRetry: false },
  product_missing: { kind: 'product_missing', nextStep: 'fix_cart', autoRetry: false },
  product_inactive: { kind: 'product_inactive', nextStep: 'fix_cart', autoRetry: false },
  insufficient_stock: { kind: 'stock', nextStep: 'fix_cart', autoRetry: false },
  amount_cap: { kind: 'amount_cap', nextStep: 'fix_cart', autoRetry: false },
  access_denied: { kind: 'access', nextStep: 'blocked', autoRetry: false },
  lock_timeout: { kind: 'lock_timeout', nextStep: 'retry_same_key', autoRetry: true },
  serialization_failure: { kind: 'transient', nextStep: 'retry_same_key', autoRetry: true },
  deadlock: { kind: 'transient', nextStep: 'retry_same_key', autoRetry: true },
  statement_timeout: { kind: 'transient', nextStep: 'retry_same_key', autoRetry: true },
  unique_violation: { kind: 'transient', nextStep: 'retry_same_key', autoRetry: true },
  api_database_unavailable: { kind: 'transient', nextStep: 'retry_same_key', autoRetry: true },
  session_invalid: { kind: 'session', nextStep: 'sign_in', autoRetry: false },
  function_missing: { kind: 'not_deployed', nextStep: 'blocked', autoRetry: false },
  internal_error: { kind: 'internal', nextStep: 'blocked', autoRetry: false },
  unknown_hint: { kind: 'internal', nextStep: 'blocked', autoRetry: false },
  unknown_sqlstate: { kind: 'internal', nextStep: 'blocked', autoRetry: false },
  unknown_api_error: { kind: 'internal', nextStep: 'blocked', autoRetry: false },
  network_failure: { kind: 'no_response', nextStep: 'retry_same_key', autoRetry: true },
  aborted: { kind: 'no_response', nextStep: 'retry_same_key', autoRetry: false },
  timeout: { kind: 'no_response', nextStep: 'retry_same_key', autoRetry: true },
  gateway_error: { kind: 'no_response', nextStep: 'retry_same_key', autoRetry: true },
  rate_limited: { kind: 'no_response', nextStep: 'retry_same_key', autoRetry: true },
  server_error: { kind: 'no_response', nextStep: 'retry_same_key', autoRetry: false },
  http_error: { kind: 'no_response', nextStep: 'retry_same_key', autoRetry: false },
  unreadable_success_body: { kind: 'unexpected_response', nextStep: 'retry_same_key', autoRetry: true },
  malformed_success: { kind: 'unexpected_response', nextStep: 'retry_same_key', autoRetry: true },
}

function failure(reason: SaleErrorReason, diagnostics: SaleErrorDiagnostics): RecordSaleOutcome {
  const policy = POLICY[reason]
  const consumed = reason === 'idempotency_conflict'
  return {
    kind: 'failure',
    error: {
      kind: policy.kind,
      reason,
      message: MESSAGES[reason],
      sqlstate: diagnostics.sqlstate,
      hint: diagnostics.hint,
      httpStatus: diagnostics.httpStatus,
      responded: diagnostics.sqlstate !== null,
      autoRetry: policy.autoRetry,
      evidence: consumed ? 'key_consumed' : 'none',
      keyEffect: consumed ? 'retire_after_reconcile' : 'keep',
      nextStep: policy.nextStep,
      diagnostics,
    },
  }
}

const SESSION_CODES = new Set(['PGRST301', 'PGRST302', 'PGRST303'])
const MISSING_CODES = new Set(['PGRST202', 'PGRST203', '42883', '42P01'])
const API_DATABASE_UNAVAILABLE_CODES = new Set(['PGRST000', 'PGRST001', 'PGRST002', 'PGRST003'])

function reasonForCode(code: string, hint: string | null): SaleErrorReason | null {
  if (SESSION_CODES.has(code)) return 'session_invalid'
  if (MISSING_CODES.has(code)) return 'function_missing'
  if (API_DATABASE_UNAVAILABLE_CODES.has(code)) return 'api_database_unavailable'

  switch (code) {
    case '42501':
      return 'access_denied'
    case '22023':
      if (hint === null) return 'payload_rejected'
      if (hint === 'idempotency_key_conflict') return 'idempotency_conflict'
      if (hint === 'product_inactive') return 'product_inactive'
      if (hint === 'insufficient_stock') return 'insufficient_stock'
      return 'unknown_hint'
    case '23503':
      return 'product_missing'
    case '22003':
      return 'amount_cap'
    case '55P03':
      return 'lock_timeout'
    case '40001':
      return 'serialization_failure'
    case '40P01':
      return 'deadlock'
    case '57014':
      return 'statement_timeout'
    case '23505':
      return 'unique_violation'
    case 'XX000':
      return 'internal_error'
  }

  if (SQLSTATE_RE.test(code)) return 'unknown_sqlstate'
  if (POSTGREST_CODE_RE.test(code)) return 'unknown_api_error'
  return null
}

function reasonWithoutCode(diagnostics: SaleErrorDiagnostics): SaleErrorReason {
  const status = diagnostics.httpStatus
  const message = diagnostics.message ?? ''

  if (status === null || status === 0) {
    if (/^AbortError\b/.test(message)) return 'aborted'
    if (/^TimeoutError\b/.test(message)) return 'timeout'
    return 'network_failure'
  }
  if (status === 401) return 'session_invalid'
  if (status === 408 || status === 504) return 'timeout'
  if (status === 502 || status === 503) return 'gateway_error'
  if (status === 429) return 'rate_limited'
  if (status >= 500) return 'server_error'
  return 'http_error'
}

// ---------------------------------------------------------------------------
// Success parsing
// ---------------------------------------------------------------------------

/**
 * Parses the JSON object returned by record_sale. Returns null when anything is
 * missing or inconsistent; such a reply is uncertain, not a failure.
 */
export function parseRecordSaleSuccess(data: unknown): RecordSaleResult | null {
  if (!isObject(data)) return null

  const saleId = data.sale_id
  const invoiceNumber = data.invoice_number
  const invoiceSeq = data.invoice_seq
  const paymentMethod = data.payment_method
  const paymentStatus = data.payment_status
  const lineCount = data.line_count
  const createdAt = data.created_at
  const replayed = data.replayed

  if (typeof saleId !== 'string' || !isUuid(saleId)) return null
  if (typeof invoiceSeq !== 'number' || !Number.isSafeInteger(invoiceSeq) || invoiceSeq < 1) return null
  if (typeof invoiceNumber !== 'string' || invoiceNumber !== `INV-${String(invoiceSeq).padStart(6, '0')}`) {
    return null
  }
  if (typeof paymentMethod !== 'string' || !(PAYMENT_METHODS as readonly string[]).includes(paymentMethod)) {
    return null
  }
  if (typeof paymentStatus !== 'string' || !(PAYMENT_STATUSES as readonly string[]).includes(paymentStatus)) {
    return null
  }
  if (typeof lineCount !== 'number' || !Number.isInteger(lineCount) || lineCount < 1 || lineCount > MAX_SALE_LINES) {
    return null
  }
  if (typeof createdAt !== 'string' || !TIMESTAMP_RE.test(createdAt)) return null
  if (typeof replayed !== 'boolean') return null

  if (typeof data.total_amount !== 'number' && typeof data.total_amount !== 'string') return null
  if (typeof data.amount_paid !== 'number' && typeof data.amount_paid !== 'string') return null
  const total = parseMoneyToPaise(data.total_amount)
  const paid = parseMoneyToPaise(data.amount_paid)
  if (!total.ok || !paid.ok) return null

  // Payment invariant of the sales table.
  const method = paymentMethod as PaymentMethod
  const status = paymentStatus as PaymentStatus
  if (method === 'credit') {
    if (status !== 'unpaid' || paid.value !== 0n) return null
  } else if (status !== 'paid' || paid.value !== total.value) {
    return null
  }

  return {
    saleId: saleId.toLowerCase(),
    invoiceNumber,
    invoiceSeq,
    totalPaise: total.value,
    amountPaidPaise: paid.value,
    paymentMethod: method,
    paymentStatus: status,
    lineCount,
    createdAt,
    replayed,
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/** Classifies the resolved value of supabase.rpc('record_sale', …). */
export function classifyRecordSaleResponse(response: RpcResponseLike): RecordSaleOutcome {
  const httpStatus = asHttpStatus(response?.status)
  const error = response?.error

  if (error === null || error === undefined) {
    const result = is2xx(httpStatus) || httpStatus === null ? parseRecordSaleSuccess(response?.data) : null
    if (result !== null) {
      return { kind: 'success', result, keyEffect: 'retire' }
    }
    return failure(is2xx(httpStatus) || httpStatus === null ? 'malformed_success' : 'http_error', {
      code: null,
      sqlstate: null,
      httpStatus,
      hint: null,
      message: null,
      details: null,
    })
  }

  const diagnostics = readDiagnostics(error, httpStatus)

  // postgrest-js reports a 2xx reply whose body is not JSON as an error.
  // The sale may have committed: uncertain, never a confirmed failure.
  if (is2xx(httpStatus)) {
    return failure('unreadable_success_body', diagnostics)
  }

  // A 401 means the request ran without a valid session, whatever the code.
  if (httpStatus === 401) {
    return failure('session_invalid', diagnostics)
  }

  if (diagnostics.code !== null) {
    const reason = reasonForCode(diagnostics.code, diagnostics.hint)
    if (reason !== null) return failure(reason, diagnostics)
  }

  return failure(reasonWithoutCode(diagnostics), diagnostics)
}

/** Classifies an exception thrown by the rpc call (abort, or a client bug). */
export function classifyRecordSaleThrown(thrown: unknown): RecordSaleOutcome {
  const diagnostics = readDiagnostics(thrown, null)
  const name = thrown instanceof Error ? thrown.name : isObject(thrown) ? asText(thrown.name) : null
  if (name === 'AbortError') return failure('aborted', diagnostics)
  if (name === 'TimeoutError') return failure('timeout', diagnostics)
  return failure('network_failure', diagnostics)
}

// ---------------------------------------------------------------------------
// Lookup by idempotency key
// ---------------------------------------------------------------------------

export type KeyLookupOutcome =
  | {
      /** A committed sale with this key exists: reconcile, then retire the key. */
      readonly keyEffect: 'retire_after_reconcile'
      readonly reason: 'committed_row_found'
      readonly row: Readonly<Record<string, unknown>>
    }
  | {
      readonly keyEffect: 'keep'
      readonly reason: 'not_found' | 'lookup_failed' | 'malformed' | 'row_mismatch'
      readonly diagnostics: SaleErrorDiagnostics | null
    }

/**
 * Classifies a read of public.sales filtered by business_id and
 * idempotency_key. Only a returned row with that key and business consumes
 * the key. No row is not proof that nothing committed: the key is kept.
 */
export function classifyKeyLookup(
  response: RpcResponseLike,
  expected: { readonly businessId: string; readonly idempotencyKey: string },
): KeyLookupOutcome {
  const httpStatus = asHttpStatus(response?.status)
  if (response?.error !== null && response?.error !== undefined) {
    return { keyEffect: 'keep', reason: 'lookup_failed', diagnostics: readDiagnostics(response.error, httpStatus) }
  }

  const data = response?.data
  const rows = Array.isArray(data) ? data : isObject(data) ? [data] : data === null ? [] : null
  if (rows === null) {
    return { keyEffect: 'keep', reason: 'malformed', diagnostics: null }
  }
  if (rows.length === 0) {
    return { keyEffect: 'keep', reason: 'not_found', diagnostics: null }
  }

  const businessId = expected.businessId.toLowerCase()
  const key = expected.idempotencyKey.toLowerCase()
  const matches = rows.filter(
    (row): row is Record<string, unknown> =>
      isObject(row) &&
      typeof row.id === 'string' &&
      isUuid(row.id) &&
      typeof row.business_id === 'string' &&
      row.business_id.toLowerCase() === businessId &&
      typeof row.idempotency_key === 'string' &&
      row.idempotency_key.toLowerCase() === key,
  )

  // The table allows one sale per (business_id, idempotency_key).
  if (matches.length === 1) {
    return { keyEffect: 'retire_after_reconcile', reason: 'committed_row_found', row: matches[0] }
  }
  return { keyEffect: 'keep', reason: 'row_mismatch', diagnostics: null }
}
