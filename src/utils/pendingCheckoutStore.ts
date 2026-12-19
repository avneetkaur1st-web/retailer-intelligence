// Pending-checkout storage for Stage 9 (one open idempotency key per business).
//
// Two stores, deliberately split:
//   localStorage   (shared by all tabs, survives restarts)
//     ri:pos:open-key:v2:<ownerUserId>:<businessId>
//     -> ids, timestamps, attempt count, last outcome, reconciliation flag.
//        No customer names, phones, notes, cart contents or tokens.
//   sessionStorage (this tab only)
//     ri:pos:payload:v2:<ownerUserId>:<businessId>
//     -> the exact JSON text of every record_sale payload this tab saved
//        under the open key, each with the SHA-256 digest of that exact text,
//        kept for byte-identical retries and reconciliation. Nothing is ever
//        evicted; when storage is full, saving fails and sending is refused.
//
// Rules
//   - An open key never expires and is never replaced automatically.
//   - It is removed only by retireCheckoutKey() with proof of a committed sale:
//     a valid success or replay, a reconciled idempotency conflict, or a lookup
//     that returned the committed row with this key.
//   - Anything malformed, unreadable or belonging to another user or business
//     fails closed: an error is returned and no new key is issued.
//   - After an abandoned tab (attempts recorded, no payloads in this tab),
//     saveRecoveryPayload lets the owner send the current cart under the SAME
//     key; the database's idempotency check decides the outcome.
//   - Every stored payload is verified against its SHA-256 digest before it
//     is returned as ready or an attempt is started. If hashing is not
//     available or a digest does not match, the checkout needs reconciliation.
//     (The digest detects corruption and accidental edits; it is stored in the
//     same tab storage, so it is not a defence against deliberate tampering.)
//   - Storage is reached only through the StorageLike objects in the
//     environment, so every function can be tested with fakes.
//
// Not in this module: RPC calls, Web Locks, BroadcastChannel, hooks, UI.

import type {
  CheckoutAttemptOutcome,
  OpenCheckoutKeyRecordV2,
  RecordSalePayload,
} from '../types/sales.ts'
import { PAYMENT_METHODS } from '../types/sales.ts'
import type { KeyLookupOutcome, RecordSaleOutcome, SaleErrorClassification } from './saleErrors.ts'
import { MAX_SALE_LINES, isUuid } from './saleValidation.ts'

// ---------------------------------------------------------------------------
// Environment
// ---------------------------------------------------------------------------

/** The subset of the Web Storage API used here. */
export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

export interface CheckoutStorageEnv {
  /** Shared metadata store (localStorage); null when unavailable. */
  readonly local: StorageLike | null
  /** This tab's payload store (sessionStorage); null when unavailable. */
  readonly session: StorageLike | null
  /** Current time as an ISO-8601 UTC string. */
  readonly now: () => string
  /** A new random UUID for an idempotency key. */
  readonly newKey: () => string
  /**
   * Lower-case hex SHA-256 of the UTF-8 bytes of a string; null when no
   * hashing is available (then nothing can be saved or verified).
   */
  readonly sha256Hex: ((text: string) => Promise<string>) | null
}

function safeStorage(read: () => Storage | undefined): StorageLike | null {
  try {
    const storage = read()
    return storage ?? null
  } catch {
    // Accessing window.localStorage can throw (blocked cookies, sandboxing).
    return null
  }
}

/** SHA-256 through the Web Crypto API; null when crypto.subtle is missing. */
export function webCryptoSha256(): ((text: string) => Promise<string>) | null {
  const subtle = typeof globalThis.crypto === 'object' ? globalThis.crypto?.subtle : undefined
  if (!subtle || typeof subtle.digest !== 'function') return null
  return async (text: string) => {
    const digest = await subtle.digest('SHA-256', new TextEncoder().encode(text))
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
  }
}

/** The real browser environment. Storage that cannot be reached is null. */
export function browserCheckoutStorageEnv(): CheckoutStorageEnv {
  const hasWindow = typeof window !== 'undefined'
  return {
    local: hasWindow ? safeStorage(() => window.localStorage) : null,
    session: hasWindow ? safeStorage(() => window.sessionStorage) : null,
    now: () => new Date().toISOString(),
    newKey: () => crypto.randomUUID(),
    sha256Hex: webCryptoSha256(),
  }
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** Why a checkout must be reconciled before anything else happens. */
export type ReconciliationReason =
  | 'idempotency_conflict'
  | 'committed_row_found'
  | 'missing_payload'
  | 'payload_corrupt'
  | 'payload_unverifiable'

/** Shared metadata record (the approved V2 record plus a reconciliation flag). */
export interface StoredOpenCheckoutRecord extends OpenCheckoutKeyRecordV2 {
  readonly reconciliation: ReconciliationReason | null
}

export interface StoredPayloadEntry {
  /** Exact JSON text sent to record_sale; resend JSON.parse(payloadJson). */
  readonly payloadJson: string
  /** Lower-case hex SHA-256 of the exact payloadJson text (UTF-8). */
  readonly sha256: string
  readonly payload: RecordSalePayload
  readonly savedAt: string
}

export type CheckoutStoreFailure =
  | 'invalid_argument'
  | 'storage_unavailable'
  | 'storage_error'
  | 'malformed_record'
  | 'record_mismatch'
  | 'key_mismatch'
  | 'key_generation_failed'
  | 'reconciliation_required'
  | 'payload_mismatch'
  | 'storage_capacity'
  | 'integrity_unavailable'
  | 'integrity_failed'
  | 'proof_rejected'

export type StoreResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly reason: CheckoutStoreFailure; readonly detail: string }

export type OpenCheckoutRead =
  | { readonly status: 'none' }
  | { readonly status: 'open'; readonly record: StoredOpenCheckoutRecord }

export type CurrentPayloadRead =
  | { readonly status: 'none' }
  | {
      readonly status: 'ready'
      readonly record: StoredOpenCheckoutRecord
      /** Latest payload sent by this tab under the open key. */
      readonly current: StoredPayloadEntry
      /** Every payload this tab sent under the open key, oldest first. */
      readonly history: readonly StoredPayloadEntry[]
    }
  | {
      /** A key is open but nothing has been sent under it yet. */
      readonly status: 'no_attempts'
      readonly record: StoredOpenCheckoutRecord
    }
  | {
      /** A key is open but this tab cannot continue it on its own. */
      readonly status: 'needs_reconciliation'
      readonly record: StoredOpenCheckoutRecord
      readonly reason: ReconciliationReason
    }

/** Proof that a committed sale holds the key. Nothing else retires it. */
export type KeyRetirementProof =
  | { readonly type: 'success'; readonly outcome: RecordSaleOutcome }
  | {
      readonly type: 'reconciled_conflict'
      readonly error: SaleErrorClassification
      /** The committed sale the owner reviewed. */
      readonly reconciledSaleId: string
    }
  | { readonly type: 'lookup_found'; readonly lookup: KeyLookupOutcome }

// ---------------------------------------------------------------------------
// Internals
// ---------------------------------------------------------------------------

const RECORD_VERSION = 2
const ISO_UTC_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/
const QUANTITY_RE = /^\d{1,9}\.\d{3}$/
const OUTCOMES: readonly CheckoutAttemptOutcome[] = ['in_flight', 'no_evidence', 'rejected', 'blocked']
const RECONCILIATION_REASONS: readonly ReconciliationReason[] = [
  'idempotency_conflict',
  'committed_row_found',
  'missing_payload',
  'payload_corrupt',
  'payload_unverifiable',
]
const RECORD_FIELDS = [
  'version',
  'ownerUserId',
  'businessId',
  'key',
  'createdAt',
  'attemptCount',
  'lastAttemptAt',
  'lastOutcome',
  'reconciliation',
].sort()
const PAYLOAD_FILE_FIELDS = ['version', 'ownerUserId', 'businessId', 'key', 'entries'].sort()
const PAYLOAD_ENTRY_FIELDS = ['payloadJson', 'sha256', 'savedAt'].sort()
const SHA256_HEX_RE = /^[0-9a-f]{64}$/
const PAYLOAD_FIELDS = [
  'p_business_id',
  'p_idempotency_key',
  'p_payment_method',
  'p_items',
  'p_customer_name',
  'p_customer_phone',
  'p_note',
].sort()
const ITEM_FIELDS = ['product_id', 'quantity'].sort()

function ok<T>(value: T): StoreResult<T> {
  return { ok: true, value }
}

function fail<T>(reason: CheckoutStoreFailure, detail: string): StoreResult<T> {
  return { ok: false, reason, detail }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function hasExactFields(value: Record<string, unknown>, fields: readonly string[]): boolean {
  const keys = Object.keys(value).sort()
  return keys.length === fields.length && keys.every((key, i) => key === fields[i])
}

function isTimestamp(value: unknown): value is string {
  return typeof value === 'string' && ISO_UTC_RE.test(value)
}

function isLowerUuid(value: unknown): value is string {
  return typeof value === 'string' && isUuid(value) && value === value.toLowerCase()
}

export function openKeyStorageKey(ownerUserId: string, businessId: string): string {
  return `ri:pos:open-key:v2:${ownerUserId}:${businessId}`
}

export function payloadStorageKey(ownerUserId: string, businessId: string): string {
  return `ri:pos:payload:v2:${ownerUserId}:${businessId}`
}

interface Scope {
  readonly ownerUserId: string
  readonly businessId: string
}

function scopeOf(ownerUserId: string, businessId: string): StoreResult<Scope> {
  if (typeof ownerUserId !== 'string' || !isUuid(ownerUserId)) {
    return fail('invalid_argument', 'ownerUserId must be a UUID.')
  }
  if (typeof businessId !== 'string' || !isUuid(businessId)) {
    return fail('invalid_argument', 'businessId must be a UUID.')
  }
  return ok({ ownerUserId: ownerUserId.toLowerCase(), businessId: businessId.toLowerCase() })
}

function readItem(storage: StorageLike | null, key: string): StoreResult<string | null> {
  if (storage === null) return fail('storage_unavailable', 'Storage is not available in this browser.')
  try {
    const value = storage.getItem(key)
    return ok(typeof value === 'string' ? value : null)
  } catch {
    return fail('storage_error', 'Storage could not be read.')
  }
}

function isQuotaError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false
  const { name, code } = error as { name?: unknown; code?: unknown }
  return name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED' || code === 22 || code === 1014
}

/** Writes and reads back; any difference is a storage error. */
function writeItem(storage: StorageLike | null, key: string, value: string): StoreResult<null> {
  if (storage === null) return fail('storage_unavailable', 'Storage is not available in this browser.')
  try {
    storage.setItem(key, value)
    if (storage.getItem(key) !== value) {
      return fail('storage_error', 'Storage did not keep the written value.')
    }
    return ok(null)
  } catch (error: unknown) {
    if (isQuotaError(error)) {
      return fail('storage_capacity', 'Storage is full. Nothing was overwritten; reconcile this checkout first.')
    }
    return fail('storage_error', 'Storage could not be written.')
  }
}

function removeItem(storage: StorageLike | null, key: string): StoreResult<null> {
  if (storage === null) return fail('storage_unavailable', 'Storage is not available in this browser.')
  try {
    storage.removeItem(key)
    return storage.getItem(key) === null ? ok(null) : fail('storage_error', 'Storage did not remove the value.')
  } catch {
    return fail('storage_error', 'Storage could not be updated.')
  }
}

function parseRecord(text: string, scope: Scope): StoreResult<StoredOpenCheckoutRecord> {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return fail('malformed_record', 'The open checkout record is not valid JSON.')
  }
  if (!isPlainObject(value) || !hasExactFields(value, RECORD_FIELDS)) {
    return fail('malformed_record', 'The open checkout record has unexpected fields.')
  }
  const r = value
  if (r.version !== RECORD_VERSION) return fail('malformed_record', 'Unknown open checkout record version.')
  if (!isLowerUuid(r.ownerUserId) || !isLowerUuid(r.businessId) || !isLowerUuid(r.key)) {
    return fail('malformed_record', 'The open checkout record has an invalid id.')
  }
  if (r.ownerUserId !== scope.ownerUserId || r.businessId !== scope.businessId) {
    return fail('record_mismatch', 'The open checkout record belongs to another user or business.')
  }
  if (!isTimestamp(r.createdAt)) return fail('malformed_record', 'Invalid createdAt.')
  if (typeof r.attemptCount !== 'number' || !Number.isSafeInteger(r.attemptCount) || r.attemptCount < 0) {
    return fail('malformed_record', 'Invalid attemptCount.')
  }
  if (r.lastAttemptAt !== null && !isTimestamp(r.lastAttemptAt)) {
    return fail('malformed_record', 'Invalid lastAttemptAt.')
  }
  if (r.lastOutcome !== null && !OUTCOMES.includes(r.lastOutcome as CheckoutAttemptOutcome)) {
    return fail('malformed_record', 'Invalid lastOutcome.')
  }
  if (r.reconciliation !== null && !RECONCILIATION_REASONS.includes(r.reconciliation as ReconciliationReason)) {
    return fail('malformed_record', 'Invalid reconciliation flag.')
  }
  if ((r.attemptCount === 0) !== (r.lastAttemptAt === null) || (r.lastAttemptAt === null) !== (r.lastOutcome === null)) {
    return fail('malformed_record', 'Attempt fields are inconsistent.')
  }
  return ok({
    version: 2,
    ownerUserId: r.ownerUserId,
    businessId: r.businessId,
    key: r.key,
    createdAt: r.createdAt,
    attemptCount: r.attemptCount,
    lastAttemptAt: r.lastAttemptAt as string | null,
    lastOutcome: r.lastOutcome as CheckoutAttemptOutcome | null,
    reconciliation: r.reconciliation as ReconciliationReason | null,
  })
}

function serializeRecord(record: StoredOpenCheckoutRecord): string {
  // Field order fixed; only the approved metadata fields.
  return JSON.stringify({
    version: record.version,
    ownerUserId: record.ownerUserId,
    businessId: record.businessId,
    key: record.key,
    createdAt: record.createdAt,
    attemptCount: record.attemptCount,
    lastAttemptAt: record.lastAttemptAt,
    lastOutcome: record.lastOutcome,
    reconciliation: record.reconciliation,
  })
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === 'string'
}

/** Structural check of a record_sale payload stored or about to be stored. */
function checkPayload(value: unknown, businessId: string, key: string): RecordSalePayload | null {
  if (!isPlainObject(value) || !hasExactFields(value, PAYLOAD_FIELDS)) return null
  if (value.p_business_id !== businessId || value.p_idempotency_key !== key) return null
  if (typeof value.p_payment_method !== 'string' || !(PAYMENT_METHODS as readonly string[]).includes(value.p_payment_method)) {
    return null
  }
  if (!isNullableString(value.p_customer_name) || !isNullableString(value.p_customer_phone) || !isNullableString(value.p_note)) {
    return null
  }
  const items = value.p_items
  if (!Array.isArray(items) || items.length < 1 || items.length > MAX_SALE_LINES) return null
  for (const item of items) {
    if (!isPlainObject(item) || !hasExactFields(item, ITEM_FIELDS)) return null
    if (!isLowerUuid(item.product_id)) return null
    if (typeof item.quantity !== 'string' || !QUANTITY_RE.test(item.quantity)) return null
  }
  return value as unknown as RecordSalePayload
}

type PayloadFileRead =
  | { readonly status: 'absent' }
  /** Not a payload file of this owner and business, or structurally broken. */
  | { readonly status: 'unreadable' }
  /** A well-formed file for a different (earlier) key. */
  | { readonly status: 'other_key' }
  /** A digest is missing, malformed or does not match its payload text. */
  | { readonly status: 'integrity_failed' }
  /** Hashing is not available, failed or returned something invalid. */
  | { readonly status: 'integrity_unavailable' }
  | { readonly status: 'present'; readonly entries: readonly StoredPayloadEntry[] }

interface RawPayloadFile {
  readonly key: string
  readonly entries: readonly Record<string, unknown>[]
}

/** Structural parse of the payload file, without digest verification. */
function parsePayloadFileHeader(text: string, scope: Scope): RawPayloadFile | null {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return null
  }
  if (!isPlainObject(value) || !hasExactFields(value, PAYLOAD_FILE_FIELDS) || value.version !== RECORD_VERSION) {
    return null
  }
  if (value.ownerUserId !== scope.ownerUserId || value.businessId !== scope.businessId) return null
  if (!isLowerUuid(value.key)) return null
  const entries = value.entries
  if (!Array.isArray(entries) || entries.length < 1 || !entries.every(isPlainObject)) return null
  return { key: value.key, entries }
}

type DigestResult = { readonly ok: true; readonly hex: string } | { readonly ok: false }

async function digestOf(env: CheckoutStorageEnv, text: string): Promise<DigestResult> {
  if (typeof env.sha256Hex !== 'function') return { ok: false }
  try {
    const hex = await env.sha256Hex(text)
    return typeof hex === 'string' && SHA256_HEX_RE.test(hex) ? { ok: true, hex } : { ok: false }
  } catch {
    return { ok: false }
  }
}

/**
 * Reads this tab's payload file for the open key and verifies every entry:
 * exact fields, SHA-256 of the exact payload text, then payload structure.
 */
async function readPayloadFile(env: CheckoutStorageEnv, scope: Scope, key: string): Promise<StoreResult<PayloadFileRead>> {
  const raw = readItem(env.session, payloadStorageKey(scope.ownerUserId, scope.businessId))
  if (!raw.ok) return raw
  if (raw.value === null) return ok({ status: 'absent' })

  const file = parsePayloadFileHeader(raw.value, scope)
  if (file === null) return ok({ status: 'unreadable' })
  if (file.key !== key) return ok({ status: 'other_key' })

  const entries: StoredPayloadEntry[] = []
  for (const entry of file.entries) {
    if (!hasExactFields(entry, PAYLOAD_ENTRY_FIELDS)) return ok({ status: 'integrity_failed' })
    if (typeof entry.payloadJson !== 'string' || !isTimestamp(entry.savedAt)) return ok({ status: 'unreadable' })
    if (typeof entry.sha256 !== 'string' || !SHA256_HEX_RE.test(entry.sha256)) return ok({ status: 'integrity_failed' })

    const digest = await digestOf(env, entry.payloadJson)
    if (!digest.ok) return ok({ status: 'integrity_unavailable' })
    if (digest.hex !== entry.sha256) return ok({ status: 'integrity_failed' })

    let parsed: unknown
    try {
      parsed = JSON.parse(entry.payloadJson)
    } catch {
      return ok({ status: 'unreadable' })
    }
    const payload = checkPayload(parsed, scope.businessId, key)
    if (payload === null) return ok({ status: 'unreadable' })
    entries.push({ payloadJson: entry.payloadJson, sha256: entry.sha256, payload, savedAt: entry.savedAt })
  }
  return ok({ status: 'present', entries })
}

function writePayloadFile(
  env: CheckoutStorageEnv,
  scope: Scope,
  key: string,
  entries: readonly StoredPayloadEntry[],
): StoreResult<null> {
  const text = JSON.stringify({
    version: RECORD_VERSION,
    ownerUserId: scope.ownerUserId,
    businessId: scope.businessId,
    key,
    entries: entries.map((entry) => ({ payloadJson: entry.payloadJson, sha256: entry.sha256, savedAt: entry.savedAt })),
  })
  return writeItem(env.session, payloadStorageKey(scope.ownerUserId, scope.businessId), text)
}

/** Reads the open record and checks that it holds the expected key. */
function readExpected(
  env: CheckoutStorageEnv,
  ownerUserId: string,
  businessId: string,
  key: string,
): StoreResult<{ scope: Scope; record: StoredOpenCheckoutRecord }> {
  const scope = scopeOf(ownerUserId, businessId)
  if (!scope.ok) return scope
  if (typeof key !== 'string' || !isUuid(key)) return fail('invalid_argument', 'key must be a UUID.')
  const read = readOpenCheckout(env, ownerUserId, businessId)
  if (!read.ok) return read
  if (read.value.status !== 'open') return fail('key_mismatch', 'No open checkout key exists for this business.')
  if (read.value.record.key !== key.toLowerCase()) {
    return fail('key_mismatch', 'The open checkout key is different from the one given.')
  }
  return ok({ scope: scope.value, record: read.value.record })
}

function writeRecord(env: CheckoutStorageEnv, record: StoredOpenCheckoutRecord): StoreResult<StoredOpenCheckoutRecord> {
  const written = writeItem(env.local, openKeyStorageKey(record.ownerUserId, record.businessId), serializeRecord(record))
  return written.ok ? ok(record) : written
}

function nowTimestamp(env: CheckoutStorageEnv): StoreResult<string> {
  try {
    const value = env.now()
    return isTimestamp(value) ? ok(value) : fail('storage_error', 'The clock returned an invalid time.')
  } catch {
    return fail('storage_error', 'The clock could not be read.')
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Reads the business's open checkout record. Never creates, repairs or
 * deletes anything. Malformed or foreign records are errors, not "none".
 */
export function readOpenCheckout(
  env: CheckoutStorageEnv,
  ownerUserId: string,
  businessId: string,
): StoreResult<OpenCheckoutRead> {
  const scope = scopeOf(ownerUserId, businessId)
  if (!scope.ok) return scope
  const raw = readItem(env.local, openKeyStorageKey(scope.value.ownerUserId, scope.value.businessId))
  if (!raw.ok) return raw
  if (raw.value === null) return ok({ status: 'none' })
  const record = parseRecord(raw.value, scope.value)
  return record.ok ? ok({ status: 'open', record: record.value }) : record
}

/**
 * Returns the open key for this business, creating one only when no record
 * exists at all. Any problem reading the existing record is returned as an
 * error and no replacement key is generated.
 */
export function openOrGetCheckoutKey(
  env: CheckoutStorageEnv,
  ownerUserId: string,
  businessId: string,
): StoreResult<{ readonly record: StoredOpenCheckoutRecord; readonly created: boolean }> {
  const existing = readOpenCheckout(env, ownerUserId, businessId)
  if (!existing.ok) return existing
  if (existing.value.status === 'open') return ok({ record: existing.value.record, created: false })

  const scope = scopeOf(ownerUserId, businessId)
  if (!scope.ok) return scope

  let key: string
  try {
    key = env.newKey()
  } catch {
    return fail('key_generation_failed', 'A checkout key could not be generated.')
  }
  if (typeof key !== 'string' || !isUuid(key)) {
    return fail('key_generation_failed', 'The generated checkout key is not a UUID.')
  }
  const createdAt = nowTimestamp(env)
  if (!createdAt.ok) return createdAt

  const record: StoredOpenCheckoutRecord = {
    version: 2,
    ownerUserId: scope.value.ownerUserId,
    businessId: scope.value.businessId,
    key: key.toLowerCase(),
    createdAt: createdAt.value,
    attemptCount: 0,
    lastAttemptAt: null,
    lastOutcome: null,
    reconciliation: null,
  }
  const written = writeRecord(env, record)
  return written.ok ? ok({ record, created: true }) : written
}

/**
 * Saves the exact payload this tab is about to send under the open key, with
 * the SHA-256 digest of its JSON text. Every earlier payload is kept; nothing
 * is evicted. If storage is full the save fails, the stored evidence is left
 * as it was, and nothing may be sent. Identical consecutive payloads are
 * stored once.
 */
export async function saveCheckoutPayload(
  env: CheckoutStorageEnv,
  ownerUserId: string,
  businessId: string,
  payload: RecordSalePayload,
): Promise<StoreResult<StoredPayloadEntry>> {
  const scope = scopeOf(ownerUserId, businessId)
  if (!scope.ok) return scope
  const read = readOpenCheckout(env, ownerUserId, businessId)
  if (!read.ok) return read
  if (read.value.status !== 'open') return fail('key_mismatch', 'No open checkout key exists for this business.')
  const record = read.value.record
  if (record.reconciliation !== null) {
    return fail('reconciliation_required', 'This checkout must be reconciled before another attempt.')
  }

  let payloadJson: string
  try {
    payloadJson = JSON.stringify(payload)
  } catch {
    return fail('payload_mismatch', 'The payload cannot be serialised.')
  }
  const checked = checkPayload(JSON.parse(payloadJson), scope.value.businessId, record.key)
  if (checked === null) {
    return fail('payload_mismatch', 'The payload does not match the open checkout key and business.')
  }

  const file = await readPayloadFile(env, scope.value, record.key)
  if (!file.ok) return file

  let entries: readonly StoredPayloadEntry[]
  switch (file.value.status) {
    case 'present':
      entries = file.value.entries
      break
    case 'integrity_unavailable':
      return fail('integrity_unavailable', 'Stored payloads cannot be verified; nothing was saved.')
    default:
      if (record.attemptCount !== 0) {
        // Attempts exist under this key and this tab cannot account for them.
        return file.value.status === 'integrity_failed' || file.value.status === 'unreadable'
          ? fail('integrity_failed', 'Stored payloads failed verification; nothing was saved.')
          : fail('reconciliation_required', 'This tab does not hold the earlier payloads for this checkout.')
      }
      // attemptCount is raised before every send, so zero means nothing was
      // ever sent under this key: whatever this tab holds is an unsent draft
      // or belongs to an earlier key that has been retired with proof.
      entries = []
  }

  const last = entries[entries.length - 1]
  if (last !== undefined && last.payloadJson === payloadJson) return ok(last)

  const digest = await digestOf(env, payloadJson)
  if (!digest.ok) return fail('integrity_unavailable', 'The payload could not be hashed; nothing was saved.')

  const savedAt = nowTimestamp(env)
  if (!savedAt.ok) return savedAt
  const entry: StoredPayloadEntry = { payloadJson, sha256: digest.hex, payload: checked, savedAt: savedAt.value }
  const written = writePayloadFile(env, scope.value, record.key, [...entries, entry])
  return written.ok ? ok(entry) : written
}

/**
 * Recovery after an abandoned tab: attempts were recorded under the open key,
 * but this tab holds none of their payloads (the tab that sent them closed and
 * took its sessionStorage with it). Saves the cart this tab has prepared now,
 * under the SAME key, as the first payload this tab holds for it.
 *
 * Call only on an explicit owner action, inside the checkout lock. Sending
 * this payload is safe because record_sale settles it under the same key:
 * if no earlier attempt committed, this cart may be recorded; if one did, the
 * reply is a replay (same cart) or an idempotency conflict (different cart),
 * which leads to review. No key is created or retired here.
 *
 * Refused (nothing written) when: the key is not the open key; the checkout
 * is flagged for reconciliation (database proof of a committed sale exists);
 * nothing was ever sent (use saveCheckoutPayload); this tab already holds
 * payloads for the key (use a retry); this tab's payloads are corrupt or
 * cannot be verified; or the payload does not match the key and business.
 * Then, as always: recordAttemptStarted with the returned sha256, then send.
 */
export async function saveRecoveryPayload(
  env: CheckoutStorageEnv,
  ownerUserId: string,
  businessId: string,
  key: string,
  payload: RecordSalePayload,
): Promise<StoreResult<StoredPayloadEntry>> {
  const current = readExpected(env, ownerUserId, businessId, key)
  if (!current.ok) return current
  const { scope, record } = current.value
  if (record.reconciliation !== null) {
    return fail('reconciliation_required', 'This checkout must be reconciled before another attempt.')
  }
  if (record.attemptCount === 0) {
    return fail('invalid_argument', 'Nothing was sent under this key; save the payload normally.')
  }

  let payloadJson: string
  try {
    payloadJson = JSON.stringify(payload)
  } catch {
    return fail('payload_mismatch', 'The payload cannot be serialised.')
  }
  const checked = checkPayload(JSON.parse(payloadJson), scope.businessId, record.key)
  if (checked === null) {
    return fail('payload_mismatch', 'The payload does not match the open checkout key and business.')
  }

  const file = await readPayloadFile(env, scope, record.key)
  if (!file.ok) return file
  switch (file.value.status) {
    case 'absent':
    case 'other_key':
      break
    case 'present':
      return fail('invalid_argument', 'This tab already holds the payloads for this checkout; retry instead.')
    case 'integrity_unavailable':
      return fail('integrity_unavailable', 'Stored payloads cannot be verified; nothing was saved.')
    case 'integrity_failed':
    case 'unreadable':
      return fail('integrity_failed', 'Stored payloads failed verification; nothing was saved.')
  }

  const digest = await digestOf(env, payloadJson)
  if (!digest.ok) return fail('integrity_unavailable', 'The payload could not be hashed; nothing was saved.')

  // The shared record may have changed while hashing; re-check before writing.
  const again = readExpected(env, ownerUserId, businessId, key)
  if (!again.ok) return again
  if (again.value.record.reconciliation !== null) {
    return fail('reconciliation_required', 'This checkout must be reconciled before another attempt.')
  }

  const savedAt = nowTimestamp(env)
  if (!savedAt.ok) return savedAt
  const entry: StoredPayloadEntry = { payloadJson, sha256: digest.hex, payload: checked, savedAt: savedAt.value }
  const written = writePayloadFile(env, scope, record.key, [entry])
  return written.ok ? ok(entry) : written
}

/**
 * Returns this tab's verified payloads for the open key. When a key is open
 * but this tab has no payload it can verify, reports that reconciliation is
 * needed; it never rebuilds a cart and never issues a key.
 */
export async function readCurrentCheckoutPayload(
  env: CheckoutStorageEnv,
  ownerUserId: string,
  businessId: string,
): Promise<StoreResult<CurrentPayloadRead>> {
  const scope = scopeOf(ownerUserId, businessId)
  if (!scope.ok) return scope
  const read = readOpenCheckout(env, ownerUserId, businessId)
  if (!read.ok) return read
  if (read.value.status === 'none') return ok({ status: 'none' })
  const record = read.value.record

  if (record.reconciliation !== null) {
    return ok({ status: 'needs_reconciliation', record, reason: record.reconciliation })
  }

  const file = await readPayloadFile(env, scope.value, record.key)
  if (!file.ok) return file
  switch (file.value.status) {
    case 'present': {
      const entries = file.value.entries
      return ok({ status: 'ready', record, current: entries[entries.length - 1], history: entries })
    }
    case 'absent':
    case 'other_key':
      // attemptCount is raised before every send, so zero means nothing has
      // been sent under this key: a cart may be built under it.
      if (record.attemptCount === 0) return ok({ status: 'no_attempts', record })
      return ok({ status: 'needs_reconciliation', record, reason: 'missing_payload' })
    case 'unreadable':
    case 'integrity_failed':
      return ok({ status: 'needs_reconciliation', record, reason: 'payload_corrupt' })
    case 'integrity_unavailable':
      return ok({ status: 'needs_reconciliation', record, reason: 'payload_unverifiable' })
  }
}

/**
 * Records that an attempt under the open key is about to be sent and returns
 * the verified payload to send (send exactly JSON.parse(payload.payloadJson)).
 * Required order for every send: saveCheckoutPayload, then this with the
 * sha256 of the entry it returned, then send. If either call fails, do not
 * send. The digest must name the latest saved payload, so a payload whose
 * save failed can never be sent.
 */
export async function recordAttemptStarted(
  env: CheckoutStorageEnv,
  ownerUserId: string,
  businessId: string,
  key: string,
  payloadSha256: string,
): Promise<StoreResult<{ readonly record: StoredOpenCheckoutRecord; readonly payload: StoredPayloadEntry }>> {
  const current = readExpected(env, ownerUserId, businessId, key)
  if (!current.ok) return current
  const record = current.value.record
  if (record.reconciliation !== null) {
    return fail('reconciliation_required', 'This checkout must be reconciled before another attempt.')
  }
  // Every attempt must be backed by a payload saved and verified in this tab.
  const file = await readPayloadFile(env, current.value.scope, record.key)
  if (!file.ok) return file
  switch (file.value.status) {
    case 'present':
      break
    case 'integrity_unavailable':
      return fail('integrity_unavailable', 'The saved payload cannot be verified; nothing may be sent.')
    case 'integrity_failed':
    case 'unreadable':
      return fail('integrity_failed', 'The saved payload failed verification; nothing may be sent.')
    default:
      return fail('reconciliation_required', 'Save the payload in this tab before starting an attempt.')
  }
  const entries = file.value.entries
  const payload = entries[entries.length - 1]
  if (typeof payloadSha256 !== 'string' || payload.sha256 !== payloadSha256) {
    return fail('payload_mismatch', 'The payload to send is not the latest saved and verified payload.')
  }

  // The record may have changed while hashing; re-read before writing.
  const again = readExpected(env, ownerUserId, businessId, key)
  if (!again.ok) return again
  if (again.value.record.reconciliation !== null) {
    return fail('reconciliation_required', 'This checkout must be reconciled before another attempt.')
  }
  const at = nowTimestamp(env)
  if (!at.ok) return at
  const written = writeRecord(env, {
    ...again.value.record,
    attemptCount: again.value.record.attemptCount + 1,
    lastAttemptAt: at.value,
    lastOutcome: 'in_flight',
  })
  return written.ok ? ok({ record: written.value, payload }) : written
}

/**
 * Records the outcome of an attempt that did not consume the key. The key
 * stays open whatever the outcome.
 */
export function recordAttemptOutcome(
  env: CheckoutStorageEnv,
  ownerUserId: string,
  businessId: string,
  key: string,
  outcome: Exclude<CheckoutAttemptOutcome, 'in_flight'>,
): StoreResult<StoredOpenCheckoutRecord> {
  if (!OUTCOMES.includes(outcome) || outcome === ('in_flight' as string)) {
    return fail('invalid_argument', 'Unknown attempt outcome.')
  }
  const current = readExpected(env, ownerUserId, businessId, key)
  if (!current.ok) return current
  const record = current.value.record
  if (record.attemptCount === 0) {
    return fail('invalid_argument', 'No attempt has been started under this key.')
  }
  return writeRecord(env, { ...record, lastOutcome: outcome })
}

/** Flags the open checkout as needing reconciliation (the key stays stored). */
export function markReconciliationRequired(
  env: CheckoutStorageEnv,
  ownerUserId: string,
  businessId: string,
  key: string,
  reason: ReconciliationReason,
): StoreResult<StoredOpenCheckoutRecord> {
  if (!RECONCILIATION_REASONS.includes(reason)) return fail('invalid_argument', 'Unknown reconciliation reason.')
  const current = readExpected(env, ownerUserId, businessId, key)
  if (!current.ok) return current
  return writeRecord(env, { ...current.value.record, reconciliation: reason })
}

/** Checks a retirement proof against the open record; null when acceptable. */
function proofProblem(proof: KeyRetirementProof, record: StoredOpenCheckoutRecord): string | null {
  if (!isPlainObject(proof)) return 'No proof was given.'
  switch (proof.type) {
    case 'success':
      return isPlainObject(proof.outcome) && proof.outcome.kind === 'success' && proof.outcome.keyEffect === 'retire'
        ? null
        : 'The outcome is not a confirmed sale.'
    case 'reconciled_conflict':
      if (
        !isPlainObject(proof.error) ||
        proof.error.reason !== 'idempotency_conflict' ||
        proof.error.keyEffect !== 'retire_after_reconcile' ||
        proof.error.evidence !== 'key_consumed'
      ) {
        return 'The error is not an idempotency conflict.'
      }
      if (record.reconciliation !== 'idempotency_conflict' && record.reconciliation !== 'committed_row_found') {
        return 'The conflict has not been marked for reconciliation.'
      }
      return typeof proof.reconciledSaleId === 'string' && isUuid(proof.reconciledSaleId)
        ? null
        : 'The reconciled sale id is missing.'
    case 'lookup_found': {
      const lookup = proof.lookup
      if (!isPlainObject(lookup) || lookup.keyEffect !== 'retire_after_reconcile' || lookup.reason !== 'committed_row_found') {
        return 'The lookup did not find a committed sale.'
      }
      const row = lookup.row
      return isPlainObject(row) &&
        typeof row.id === 'string' &&
        isUuid(row.id) &&
        typeof row.idempotency_key === 'string' &&
        row.idempotency_key.toLowerCase() === record.key &&
        typeof row.business_id === 'string' &&
        row.business_id.toLowerCase() === record.businessId
        ? null
        : 'The found sale does not hold this key.'
    }
    default:
      return 'Unknown proof type.'
  }
}

/**
 * Removes the open key, and this tab's payloads, after proof that a committed
 * sale holds it. Any other call is refused and nothing is removed.
 */
export function retireCheckoutKey(
  env: CheckoutStorageEnv,
  ownerUserId: string,
  businessId: string,
  key: string,
  proof: KeyRetirementProof,
): StoreResult<{ readonly retiredKey: string }> {
  const current = readExpected(env, ownerUserId, businessId, key)
  if (!current.ok) return current
  const { scope, record } = current.value

  const problem = proofProblem(proof, record)
  if (problem !== null) return fail('proof_rejected', problem)

  const removed = removeItem(env.local, openKeyStorageKey(scope.ownerUserId, scope.businessId))
  if (!removed.ok) return removed

  // This tab's payloads for the retired key are no longer evidence for any
  // open key. Files for other keys, or unreadable files, are left alone.
  if (env.session !== null) {
    const raw = readItem(env.session, payloadStorageKey(scope.ownerUserId, scope.businessId))
    if (raw.ok && raw.value !== null && parsePayloadFileHeader(raw.value, scope)?.key === record.key) {
      removeItem(env.session, payloadStorageKey(scope.ownerUserId, scope.businessId))
    }
  }
  return ok({ retiredKey: record.key })
}
