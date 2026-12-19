// Stage 9 sales types.
//
// Contract source: supabase/migrations/004_stage9_sales_pos.sql
//   public.record_sale(uuid, uuid, text, jsonb, text, text, text) RETURNS jsonb
//   public.sales / public.sale_items (SELECT only, RLS: is_business_owner)
//
// Money is held as integer paise (bigint) and quantities as integer
// thousandths ("milli-units", bigint). Amounts returned by the server are
// authoritative; anything computed in the browser is an estimate and is typed
// as EstimatedPaise so the two cannot be mixed by accident.

// ---------------------------------------------------------------------------
// Payment
// ---------------------------------------------------------------------------

export const PAYMENT_METHODS = ['cash', 'upi', 'card', 'credit'] as const

/** 'credit' is Khata: recorded unpaid at checkout. */
export type PaymentMethod = (typeof PAYMENT_METHODS)[number]

export const PAYMENT_STATUSES = ['paid', 'unpaid'] as const

/**
 * Database invariant (sales_payment_invariant_check):
 *   cash | upi | card -> 'paid',   amount_paid = total_amount
 *   credit            -> 'unpaid', amount_paid = 0
 */
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number]

// ---------------------------------------------------------------------------
// Money and quantity units
// ---------------------------------------------------------------------------

/** Integer paise (1 rupee = 100 paise). */
export type Paise = bigint

/** Integer thousandths of a unit (quantity 2.5 = 2500n). */
export type QuantityMilli = bigint

declare const estimatedPaiseBrand: unique symbol

/**
 * A browser-side estimate (for example a cart total). Never authoritative:
 * receipts and history always use the server's amounts.
 */
export type EstimatedPaise = bigint & { readonly [estimatedPaiseBrand]: true }

// ---------------------------------------------------------------------------
// Checkout request
// ---------------------------------------------------------------------------

export interface SaleDraftLine {
  readonly productId: string
  /** Raw user input; validated and canonicalised before submission. */
  readonly quantityInput: string
}

export interface SaleDraft {
  readonly paymentMethod: PaymentMethod
  readonly lines: readonly SaleDraftLine[]
  readonly customerName: string
  readonly customerPhone: string
  readonly note: string
}

export interface RecordSaleItemPayload {
  readonly product_id: string
  /** Canonical three-decimal string, e.g. "2.500". No price is ever sent. */
  readonly quantity: string
}

/** Exact named arguments of public.record_sale (all seven always sent). */
export interface RecordSalePayload {
  readonly p_business_id: string
  readonly p_idempotency_key: string
  readonly p_payment_method: PaymentMethod
  readonly p_items: readonly RecordSaleItemPayload[]
  readonly p_customer_name: string | null
  readonly p_customer_phone: string | null
  readonly p_note: string | null
}

export type SaleField =
  | 'lines'
  | 'paymentMethod'
  | 'customerName'
  | 'customerPhone'
  | 'note'
  | 'business'

export interface SaleFieldError {
  readonly field: SaleField
  /** 1-based cart line, when the error belongs to one line. */
  readonly line?: number
  readonly message: string
}

// ---------------------------------------------------------------------------
// Checkout response
// ---------------------------------------------------------------------------

/**
 * Raw JSON object returned by record_sale (new sale and replay share keys).
 * jsonb numerics arrive as JavaScript numbers after JSON parsing; they are
 * converted to bigint through money.ts, never by floating-point arithmetic.
 */
export interface RecordSaleRpcRaw {
  readonly sale_id: string
  readonly invoice_number: string
  readonly invoice_seq: number
  readonly total_amount: number | string
  readonly amount_paid: number | string
  readonly payment_method: string
  readonly payment_status: string
  readonly line_count: number
  readonly created_at: string
  readonly replayed: boolean
}

/** Server-authoritative checkout result. */
export interface RecordSaleResult {
  readonly saleId: string
  /** 'INV-' followed by at least six digits, e.g. INV-000001. */
  readonly invoiceNumber: string
  readonly invoiceSeq: number
  readonly totalPaise: Paise
  readonly amountPaidPaise: Paise
  readonly paymentMethod: PaymentMethod
  readonly paymentStatus: PaymentStatus
  readonly lineCount: number
  readonly createdAt: string
  /** true when the same idempotency key and request were already recorded. */
  readonly replayed: boolean
}

// ---------------------------------------------------------------------------
// History rows (read-only)
// ---------------------------------------------------------------------------

export interface SaleRecord {
  readonly id: string
  readonly businessId: string
  readonly invoiceSeq: number
  readonly invoiceNumber: string
  readonly idempotencyKey: string
  readonly paymentMethod: PaymentMethod
  readonly paymentStatus: PaymentStatus
  readonly totalPaise: Paise
  readonly amountPaidPaise: Paise
  readonly totalCostPaise: Paise
  readonly lineCount: number
  readonly customerName: string | null
  readonly customerPhone: string | null
  readonly note: string | null
  readonly createdBy: string | null
  readonly createdAt: string
}

export interface SaleItemRecord {
  readonly id: string
  readonly saleId: string
  readonly lineNumber: number
  readonly productId: string
  readonly skuSnapshot: string
  readonly productNameSnapshot: string
  readonly unitLabelSnapshot: string
  readonly quantityMilli: QuantityMilli
  readonly unitPricePaise: Paise
  readonly unitCostPaise: Paise
  readonly lineTotalPaise: Paise
  readonly lineCostPaise: Paise
}

/** Keyset cursor for newest-first history: (created_at DESC, id DESC). */
export interface SalesCursor {
  readonly createdAt: string
  readonly id: string
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export type SaleErrorKind =
  | 'payload_rejected'
  | 'idempotency_conflict'
  | 'product_missing'
  | 'product_inactive'
  | 'stock'
  | 'amount_cap'
  | 'internal'
  | 'access'
  | 'lock_timeout'
  | 'transient'
  | 'session'
  | 'not_deployed'
  | 'no_response'
  | 'unexpected_response'

/**
 * What a response proves about the idempotency key.
 *   key_consumed: a committed sale with this key exists (idempotency conflict).
 *   none:         nothing; the key stays open and must be reused.
 * Success responses are not errors and consume the key directly.
 */
export type SaleErrorEvidence = 'key_consumed' | 'none'

export interface SaleError {
  readonly kind: SaleErrorKind
  readonly message: string
  readonly sqlstate: string | null
  readonly hint: string | null
  readonly httpStatus: number | null
  /** A PostgREST response carrying a SQLSTATE was received. */
  readonly responded: boolean
  readonly autoRetry: boolean
  readonly evidence: SaleErrorEvidence
}

// ---------------------------------------------------------------------------
// Checkout state (one open idempotency key per business)
// ---------------------------------------------------------------------------

export type CheckoutState =
  | { readonly phase: 'unavailable'; readonly reason: 'no_business' | 'not_configured' | 'unsupported_browser' }
  | { readonly phase: 'idle' }
  | { readonly phase: 'invalid'; readonly errors: readonly SaleFieldError[] }
  | { readonly phase: 'waiting_for_tab' }
  /**
   * This submit had to wait for another tab's checkout lock, so nothing was
   * sent. Only a fresh deliberate submit continues.
   */
  | { readonly phase: 'confirm_required'; readonly reason: 'waited_for_other_tab' }
  | { readonly phase: 'submitting'; readonly attempt: number }
  | { readonly phase: 'retry_wait'; readonly attempt: number; readonly retryAt: number; readonly lastError: SaleError }
  | { readonly phase: 'needs_attention'; readonly lastError: SaleError | null }
  | { readonly phase: 'rejected'; readonly error: SaleError }
  | { readonly phase: 'blocked'; readonly error: SaleError }
  | { readonly phase: 'reconcile'; readonly existingSale: SaleRecord | null; readonly error: SaleError | null }
  | { readonly phase: 'succeeded'; readonly receipt: RecordSaleResult; readonly refreshWarning: string | null }

export type CheckoutAttemptOutcome =
  | 'in_flight'
  | 'no_evidence'
  | 'rejected'
  | 'blocked'

/**
 * Shared (localStorage) record of a business's open idempotency key.
 * Holds no customer data, tokens or keys. Removed only after the database
 * shows a committed sale under this key.
 */
export interface OpenCheckoutKeyRecordV2 {
  readonly version: 2
  readonly ownerUserId: string
  readonly businessId: string
  readonly key: string
  readonly createdAt: string
  readonly attemptCount: number
  readonly lastAttemptAt: string | null
  readonly lastOutcome: CheckoutAttemptOutcome | null
}

// ---------------------------------------------------------------------------
// Analytics (bounded periods; complete data only)
// ---------------------------------------------------------------------------

export interface PaymentMethodTotals {
  readonly count: number
  readonly totalPaise: Paise
  readonly paidPaise: Paise
}

export interface SalesTotals {
  readonly saleCount: number
  readonly revenuePaise: Paise
  /** Sum of amount_paid; Khata contributes nothing. */
  readonly collectedPaise: Paise
  /** Sum of total_amount - amount_paid for unpaid (Khata) sales. */
  readonly unpaidKhataPaise: Paise
  readonly costPaise: Paise
  readonly grossProfitPaise: Paise
  readonly byMethod: Readonly<Record<PaymentMethod, PaymentMethodTotals>>
}

export type SalesRangeIncompleteReason =
  | 'page_error'
  | 'row_cap_exceeded'
  | 'count_changed'
  | 'business_changed'

export type SalesRangeResult =
  | { readonly status: 'complete'; readonly asOf: string; readonly rows: readonly SaleRecord[] }
  | {
      readonly status: 'incomplete'
      readonly reason: SalesRangeIncompleteReason
      readonly loadedCount: number
      readonly error: string | null
    }
