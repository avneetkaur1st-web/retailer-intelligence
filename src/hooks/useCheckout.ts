// Stage 9 checkout hook.
//
// All checkout logic lives in a plain controller (createCheckoutController) so
// it can be tested without a browser. useCheckout is a thin React wrapper that
// subscribes to the controller with useSyncExternalStore.
//
// Every submission follows the approved sequence, inside the business-wide Web
// Lock (withCheckoutLock re-reads the shared record inside the lock):
//   validate → lock → re-read → reuse the open key (create one only when none
//   exists) → save payload + SHA-256 → record the attempt → send the verified
//   payload once → classify → update the store → notify → release the lock.
//
// Key rules (approved design: one open key per business, reused by every
// checkout, retired only with database proof of a committed sale):
//   - success or replay retires the key with the classifier's success proof;
//   - an idempotency conflict marks reconciliation required, never retires;
//   - anything uncertain keeps the same key; nothing here creates a
//     replacement key while a key is open;
//   - reconciliation retires a key only with a lookup that found the sale;
//   - after an abandoned tab, continueWithCurrentCart sends the current cart
//     under the SAME key (the database settles it: recorded, replay, or a
//     conflict that goes to review);
//   - a submit (or recovery) that had to wait for another tab's lock sends
//     nothing, whatever the shared record looks like afterwards: it shows
//     confirm_required (or the unresolved checkout to review) and needs a
//     fresh deliberate action. Comparing the record before and after a wait
//     is not used: none -> open -> none looks unchanged.
//
// The controller never aborts a request that has been sent: unmounting or
// switching business only stops this view from showing the late result. The
// stored checkout is never cleared on sign-out or business switch.

import { useEffect, useState, useSyncExternalStore } from 'react'
import type {
  CheckoutState,
  RecordSalePayload,
  RecordSaleResult,
  SaleDraft,
  SaleError,
  SaleItemRecord,
  SaleRecord,
} from '../types/sales.ts'
import {
  getSaleDetail,
  isRecordSalePayload,
  lookupSaleByIdempotencyKey,
  prepareRecordSalePayload,
  recordSale,
  type SalesClient,
} from '../services/salesService.ts'
import {
  browserCoordinationEnv,
  checkoutAvailability,
  subscribeCheckoutChanges,
  withCheckoutLock,
  type CheckoutChangeSubscription,
  type CheckoutLockContext,
  type CheckoutLockResult,
  type CoordinationEnv,
} from '../utils/checkoutCoordination.ts'
import { parseQuantityToMilli } from '../utils/money.ts'
import {
  browserCheckoutStorageEnv,
  markReconciliationRequired,
  openOrGetCheckoutKey,
  readCurrentCheckoutPayload,
  readOpenCheckout,
  recordAttemptOutcome,
  recordAttemptStarted,
  retireCheckoutKey,
  saveCheckoutPayload,
  saveRecoveryPayload,
  type CheckoutStoreFailure,
  type StoredOpenCheckoutRecord,
  type StoredPayloadEntry,
} from '../utils/pendingCheckoutStore.ts'
import type { SaleErrorClassification } from '../utils/saleErrors.ts'
import { isUuid, validateSaleDraft, type SaleValidationResult } from '../utils/saleValidation.ts'

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export interface CheckoutDeps {
  /** The signed-in user's Supabase client (asSalesClient(supabase)), or null. */
  readonly client: SalesClient | null
  /** Web Locks, notifications and the pending-checkout store. */
  readonly coordination: CoordinationEnv
  /** Schedules an automatic same-key retry; returns a cancel function. */
  readonly schedule?: (callback: () => void, delayMs: number) => () => void
}

export interface CheckoutScope {
  readonly ownerUserId: string | null
  readonly businessId: string | null
}

export interface CheckoutSnapshot {
  readonly state: CheckoutState
  /** Extra customer-safe explanation for the current state, if any. */
  readonly notice: string | null
  /** true while a submit, retry or status check is running for this scope. */
  readonly busy: boolean
}

export interface CheckoutController {
  getSnapshot(): CheckoutSnapshot
  subscribe(listener: () => void): () => void
  /** Switches user or business. Never clears stored checkout data. */
  setScope(scope: CheckoutScope): void
  /** Validates the cart and re-reads the stored checkout. Sends nothing. */
  prepare(draft: SaleDraft): SaleValidationResult
  /** Validates, then runs one locked attempt under the open key. */
  submit(draft: SaleDraft): Promise<void>
  /** Resends the latest saved payload under the same key. */
  retry(): Promise<void>
  /** Looks up the open key in the database and reconciles. */
  checkStatus(): Promise<void>
  /** After the owner has reviewed a recorded sale, retires its key. */
  continueAfterReconciliation(): Promise<void>
  /**
   * Explicit owner action after an abandoned tab (an unresolved key whose
   * payloads this tab does not hold): sends the current cart under the SAME
   * key. Never creates or retires a key itself.
   */
  continueWithCurrentCart(draft: SaleDraft): Promise<void>
  /** Clears a shown receipt (the key is already retired). */
  dismissReceipt(): void
  /** Stops waiting for another tab's checkout. Never stops a sent request. */
  cancelWaiting(): void
  /** Detaches listeners and timers. Never aborts a sent request. */
  detach(): void
}

/** Automatic same-key retries for transient errors, then needs_attention. */
export const AUTO_RETRY_DELAYS_MS: readonly number[] = [1_000, 3_000, 7_000]

export const CHECKOUT_NOTICES = {
  storage: 'Saved checkout data could not be read or written. Nothing new was sent.',
  storageAfterSend:
    'The sale was sent but this browser could not record the result. Check its status before starting a new sale.',
  lock: 'This browser could not reserve the checkout. Nothing was sent. Try again.',
  unknownOutcome: 'The result of the last attempt is not known yet. Retry it or check its status. Do not start a new sale.',
  noRowYet: 'No recorded sale was found for this checkout yet. This does not prove it was not recorded.',
  lookupFailed: 'The checkout status could not be checked. Try again.',
  detailFailed: 'A recorded sale was found but its details could not be loaded. Try again.',
  earlierRecorded:
    'An earlier checkout was recorded (shown here). The current cart was not necessarily the one sold. Review it, then continue to start a new checkout.',
  missingPayload:
    'This checkout was started in another tab or its saved cart is unavailable here. Check its status, or continue with the current cart: it is sent under the same checkout, so it cannot be recorded twice.',
  waitedForOtherTab:
    'This tab waited while another tab used checkout for this store, so nothing was sent from this tab. Check the cart, then submit again to record it.',
  recoveryUnavailable: 'The current cart cannot be used to continue this checkout here. Check its status instead.',
  needsReconcile: 'An earlier checkout must be checked before a new one can start.',
  retireFailed: 'The sale was recorded, but this browser could not clear the finished checkout. Check its status before the next sale.',
  receiptRefresh: 'The sale was recorded, but this browser could not clear the finished checkout. It will be checked before the next sale.',
  nothingToRetry: 'There is no unfinished checkout to retry.',
  otherTab: 'Another tab is finishing a checkout for this store. Waiting…',
} as const

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** The approved SaleError fields only: no raw database text or details. */
function publicError(error: SaleErrorClassification): SaleError {
  return {
    kind: error.kind,
    message: error.message,
    sqlstate: error.sqlstate,
    hint: error.hint,
    httpStatus: error.httpStatus,
    responded: error.responded,
    autoRetry: error.autoRetry,
    evidence: error.evidence,
  }
}

function receiptFromSale(sale: SaleRecord): RecordSaleResult {
  return {
    saleId: sale.id,
    invoiceNumber: sale.invoiceNumber,
    invoiceSeq: sale.invoiceSeq,
    totalPaise: sale.totalPaise,
    amountPaidPaise: sale.amountPaidPaise,
    paymentMethod: sale.paymentMethod,
    paymentStatus: sale.paymentStatus,
    lineCount: sale.lineCount,
    createdAt: sale.createdAt,
    replayed: true,
  }
}

/** Whether a saved payload is exactly what the committed sale recorded. */
export function payloadMatchesSale(
  payload: RecordSalePayload,
  sale: SaleRecord,
  items: readonly SaleItemRecord[],
): boolean {
  if (payload.p_business_id !== sale.businessId) return false
  if (payload.p_idempotency_key !== sale.idempotencyKey) return false
  if (payload.p_payment_method !== sale.paymentMethod) return false
  if (payload.p_customer_name !== sale.customerName) return false
  if (payload.p_customer_phone !== sale.customerPhone) return false
  if (payload.p_note !== sale.note) return false
  if (payload.p_items.length !== items.length) return false
  const ordered = [...items].sort((a, b) => a.lineNumber - b.lineNumber)
  return payload.p_items.every((line, i) => {
    const quantity = parseQuantityToMilli(line.quantity)
    return quantity.ok && line.product_id === ordered[i].productId && quantity.value === ordered[i].quantityMilli
  })
}

/** Whether this locked step had to wait for another holder of the lock. */
interface LockWait {
  readonly waited: boolean
}

function scopeKey(owner: string, business: string): string {
  return `${owner}:${business}`
}

const IDLE: CheckoutState = { phase: 'idle' }

type LockedOutcome =
  | { readonly kind: 'state'; readonly state: CheckoutState; readonly notice: string | null }
  | { readonly kind: 'auto_retry'; readonly state: CheckoutState; readonly delayMs: number }
  | { readonly kind: 'reconcile_now' }

function view(state: CheckoutState, notice: string | null = null): LockedOutcome {
  return { kind: 'state', state, notice }
}

function storeProblem(reason: CheckoutStoreFailure, attemptsMade: boolean): LockedOutcome {
  if (reason === 'reconciliation_required' || (attemptsMade && (reason === 'integrity_failed' || reason === 'integrity_unavailable'))) {
    return view({ phase: 'reconcile', existingSale: null, error: null }, CHECKOUT_NOTICES.missingPayload)
  }
  return view({ phase: 'needs_attention', lastError: null }, CHECKOUT_NOTICES.storage)
}

// ---------------------------------------------------------------------------
// Controller
// ---------------------------------------------------------------------------

export function createCheckoutController(deps: CheckoutDeps, initialScope: CheckoutScope): CheckoutController {
  const env = deps.coordination
  const store = env.store
  const schedule =
    deps.schedule ??
    ((callback: () => void, delayMs: number) => {
      const id = setTimeout(callback, delayMs)
      return () => clearTimeout(id)
    })

  let owner: string | null = null
  let business: string | null = null
  let generation = 0
  let snapshot: CheckoutSnapshot = { state: IDLE, notice: null, busy: false }
  const listeners = new Set<() => void>()
  const inFlight = new Set<string>()
  let subscription: CheckoutChangeSubscription | null = null
  let cancelRetry: (() => void) | null = null
  let waitController: AbortController | null = null
  let autoRetries = 0

  function emit(next: CheckoutSnapshot): void {
    snapshot = next
    for (const listener of [...listeners]) {
      try {
        listener()
      } catch {
        // A broken listener must not stop the others.
      }
    }
  }

  function setView(state: CheckoutState, notice: string | null = null): void {
    emit({ state, notice, busy: owner !== null && business !== null && inFlight.has(scopeKey(owner, business)) })
  }

  function refreshBusy(): void {
    const busy = owner !== null && business !== null && inFlight.has(scopeKey(owner, business))
    if (busy !== snapshot.busy) emit({ ...snapshot, busy })
  }

  function stopAutoRetry(): void {
    cancelRetry?.()
    cancelRetry = null
  }

  /** null when checkout may run for the current scope; otherwise the state to show. */
  function unavailableState(): CheckoutState | null {
    if (owner === null || business === null) return { phase: 'unavailable', reason: 'no_business' }
    if (deps.client === null) return { phase: 'unavailable', reason: 'not_configured' }
    if (!checkoutAvailability(env).available) return { phase: 'unavailable', reason: 'unsupported_browser' }
    return null
  }

  /** Read-only view of the stored checkout (no lock; nothing is written). */
  async function stateFromStore(ownerId: string, businessId: string): Promise<{ state: CheckoutState; notice: string | null }> {
    const open = readOpenCheckout(store, ownerId, businessId)
    if (!open.ok) return { state: { phase: 'needs_attention', lastError: null }, notice: CHECKOUT_NOTICES.storage }
    if (open.value.status === 'none') return { state: IDLE, notice: null }
    const record = open.value.record
    if (record.reconciliation !== null) {
      return { state: { phase: 'reconcile', existingSale: null, error: null }, notice: CHECKOUT_NOTICES.needsReconcile }
    }
    if (record.attemptCount === 0) return { state: IDLE, notice: null }
    const current = await readCurrentCheckoutPayload(store, ownerId, businessId)
    if (!current.ok) return { state: { phase: 'needs_attention', lastError: null }, notice: CHECKOUT_NOTICES.storage }
    if (current.value.status === 'needs_reconciliation') {
      return { state: { phase: 'reconcile', existingSale: null, error: null }, notice: CHECKOUT_NOTICES.missingPayload }
    }
    // A refused attempt leaves the key open for an edited cart.
    if (record.lastOutcome === 'rejected') return { state: IDLE, notice: null }
    return { state: { phase: 'needs_attention', lastError: null }, notice: CHECKOUT_NOTICES.unknownOutcome }
  }

  /** Re-reads the store and shows it, unless this view is mid-action. */
  async function refresh(): Promise<void> {
    const unavailable = unavailableState()
    if (unavailable !== null) {
      setView(unavailable)
      return
    }
    const ownerId = owner!
    const businessId = business!
    if (inFlight.has(scopeKey(ownerId, businessId))) return
    const phase = snapshot.state.phase
    const replaceable =
      phase === 'idle' ||
      phase === 'unavailable' ||
      phase === 'needs_attention' ||
      (phase === 'reconcile' && snapshot.state.existingSale === null)
    if (!replaceable) return
    const gen = generation
    const next = await stateFromStore(ownerId, businessId)
    if (gen !== generation || inFlight.has(scopeKey(ownerId, businessId))) return
    const phaseNow = snapshot.state.phase
    if (phaseNow !== phase) return
    setView(next.state, next.notice)
  }

  /**
   * Runs a locked step for the current scope. The lock is first tried without
   * waiting so the view can say when another tab holds it. Results are shown
   * only if the scope has not changed meanwhile.
   */
  async function runLocked(
    step: (
      ctx: CheckoutLockContext,
      ownerId: string,
      businessId: string,
      show: (state: CheckoutState) => void,
      wait: LockWait,
    ) => Promise<LockedOutcome>,
  ): Promise<void> {
    const unavailable = unavailableState()
    if (unavailable !== null) {
      setView(unavailable)
      return
    }
    const ownerId = owner!
    const businessId = business!
    const key = scopeKey(ownerId, businessId)
    // Synchronous guard: a second click before the first settles is ignored.
    if (inFlight.has(key)) return
    inFlight.add(key)
    stopAutoRetry()
    const gen = generation
    const show = (state: CheckoutState) => {
      if (gen === generation) setView(state)
    }
    refreshBusy()

    let result: CheckoutLockResult<LockedOutcome>
    try {
      result = await withCheckoutLock(
        env,
        ownerId,
        businessId,
        (ctx) => step(ctx, ownerId, businessId, show, { waited: false }),
        { wait: 'if_available' },
      )
      if (!result.ok && result.reason === 'busy') {
        if (gen === generation) setView({ phase: 'waiting_for_tab' }, CHECKOUT_NOTICES.otherTab)
        const waiting = new AbortController()
        waitController = waiting
        result = await withCheckoutLock(
          env,
          ownerId,
          businessId,
          (ctx) => step(ctx, ownerId, businessId, show, { waited: true }),
          { wait: 'wait', signal: waiting.signal },
        )
        if (waitController === waiting) waitController = null
      }
    } finally {
      inFlight.delete(key)
    }

    if (gen !== generation) return // Another user or business is shown now.

    let outcome: LockedOutcome
    if (result.ok) {
      outcome = result.value
    } else if (result.reason === 'checkout_unavailable') {
      outcome = view({ phase: 'unavailable', reason: 'unsupported_browser' })
    } else if (result.reason === 'aborted') {
      const fromStore = await stateFromStore(ownerId, businessId)
      if (gen !== generation) return
      outcome = view(fromStore.state, fromStore.notice)
    } else if (result.reason === 'store_error') {
      outcome = view({ phase: 'needs_attention', lastError: null }, CHECKOUT_NOTICES.storage)
    } else if (result.reason === 'task_failed') {
      // An unexpected failure inside the step; the stored record says whether
      // anything was sent. Never assume it was not.
      const fromStore = await stateFromStore(ownerId, businessId)
      if (gen !== generation) return
      outcome =
        fromStore.state.phase === 'idle'
          ? view({ phase: 'needs_attention', lastError: null }, CHECKOUT_NOTICES.lock)
          : view(fromStore.state, fromStore.notice)
    } else {
      outcome = view({ phase: 'needs_attention', lastError: null }, CHECKOUT_NOTICES.lock)
    }

    switch (outcome.kind) {
      case 'state':
        setView(outcome.state, outcome.notice)
        return
      case 'auto_retry': {
        setView(outcome.state)
        autoRetries += 1
        cancelRetry = schedule(() => {
          cancelRetry = null
          if (gen === generation) void retryInternal(false)
        }, outcome.delayMs)
        return
      }
      case 'reconcile_now':
        setView({ phase: 'reconcile', existingSale: null, error: null }, CHECKOUT_NOTICES.needsReconcile)
        await checkStatus()
        return
    }
  }

  /**
   * A step that had to wait for the lock: nothing is saved, recorded, keyed or
   * sent (the store is only read). An unresolved checkout is shown for review
   * as before; otherwise confirm_required asks for a fresh deliberate submit.
   */
  async function waitedOutcome(ownerId: string, businessId: string): Promise<LockedOutcome> {
    const next = await stateFromStore(ownerId, businessId)
    if (next.state.phase === 'idle') {
      return view({ phase: 'confirm_required', reason: 'waited_for_other_tab' }, CHECKOUT_NOTICES.waitedForOtherTab)
    }
    return view(next.state, CHECKOUT_NOTICES.waitedForOtherTab)
  }

  /** Sends one already-saved payload: record the attempt, send once, classify. */
  async function sendSaved(
    ctx: CheckoutLockContext,
    ownerId: string,
    businessId: string,
    record: StoredOpenCheckoutRecord,
    entry: StoredPayloadEntry,
    show: (state: CheckoutState) => void,
  ): Promise<LockedOutcome> {
    const started = await recordAttemptStarted(store, ownerId, businessId, record.key, entry.sha256)
    if (!started.ok) return storeProblem(started.reason, record.attemptCount > 0)
    ctx.notify('attempt_started')

    let payload: unknown
    try {
      payload = JSON.parse(started.value.payload.payloadJson)
    } catch {
      payload = null
    }
    // The store verified this text; check its shape and key once more anyway.
    if (!isRecordSalePayload(payload) || payload.p_idempotency_key !== record.key || payload.p_business_id !== businessId) {
      recordAttemptOutcome(store, ownerId, businessId, record.key, 'no_evidence')
      return view({ phase: 'needs_attention', lastError: null }, CHECKOUT_NOTICES.storage)
    }

    show({ phase: 'submitting', attempt: started.value.record.attemptCount })

    const sent = await recordSale(deps.client, payload)
    if (sent.kind === 'not_sent') {
      recordAttemptOutcome(store, ownerId, businessId, record.key, 'no_evidence')
      ctx.notify('outcome_changed')
      return view({ phase: 'needs_attention', lastError: null }, CHECKOUT_NOTICES.lock)
    }

    const outcome = sent.outcome
    if (outcome.kind === 'success') {
      autoRetries = 0
      const retired = retireCheckoutKey(store, ownerId, businessId, record.key, { type: 'success', outcome })
      if (retired.ok) ctx.notify('key_retired')
      return view({
        phase: 'succeeded',
        receipt: outcome.result,
        refreshWarning: retired.ok ? null : CHECKOUT_NOTICES.receiptRefresh,
      })
    }

    const error = outcome.error
    const shown = publicError(error)
    switch (error.nextStep) {
      case 'reconcile': {
        // Only an idempotency conflict leads here. Never retire, never re-key.
        const marked = markReconciliationRequired(store, ownerId, businessId, record.key, 'idempotency_conflict')
        ctx.notify('reconciliation_required')
        if (!marked.ok) return view({ phase: 'reconcile', existingSale: null, error: shown }, CHECKOUT_NOTICES.storageAfterSend)
        return { kind: 'reconcile_now' }
      }
      case 'fix_cart': {
        autoRetries = 0
        const saved = recordAttemptOutcome(store, ownerId, businessId, record.key, 'rejected')
        ctx.notify('outcome_changed')
        return view({ phase: 'rejected', error: shown }, saved.ok ? null : CHECKOUT_NOTICES.storageAfterSend)
      }
      case 'blocked':
      case 'sign_in': {
        autoRetries = 0
        const saved = recordAttemptOutcome(store, ownerId, businessId, record.key, 'blocked')
        ctx.notify('outcome_changed')
        return view({ phase: 'blocked', error: shown }, saved.ok ? null : CHECKOUT_NOTICES.storageAfterSend)
      }
      case 'retry_same_key': {
        const saved = recordAttemptOutcome(store, ownerId, businessId, record.key, 'no_evidence')
        ctx.notify('outcome_changed')
        if (!saved.ok) return view({ phase: 'needs_attention', lastError: shown }, CHECKOUT_NOTICES.storageAfterSend)
        if (error.autoRetry && autoRetries < AUTO_RETRY_DELAYS_MS.length) {
          const delayMs = AUTO_RETRY_DELAYS_MS[autoRetries]
          return {
            kind: 'auto_retry',
            delayMs,
            state: {
              phase: 'retry_wait',
              attempt: started.value.record.attemptCount,
              retryAt: env.now() + delayMs,
              lastError: shown,
            },
          }
        }
        return view({ phase: 'needs_attention', lastError: shown }, CHECKOUT_NOTICES.unknownOutcome)
      }
    }
  }

  async function submit(draft: SaleDraft): Promise<void> {
    // A click while this scope is already busy is ignored outright.
    if (owner !== null && business !== null && inFlight.has(scopeKey(owner, business))) return
    const validated = validateSaleDraft(draft)
    if (!validated.ok) {
      const unavailable = unavailableState()
      setView(unavailable ?? { phase: 'invalid', errors: validated.errors })
      return
    }
    autoRetries = 0
    await runLocked(async (ctx, ownerId, businessId, show, wait) => {
      if (ctx.openCheckout.status === 'open' && ctx.openCheckout.record.reconciliation !== null) {
        return { kind: 'reconcile_now' }
      }
      if (ctx.openCheckout.status === 'open' && ctx.openCheckout.record.attemptCount > 0) {
        // Earlier attempts exist: this tab must hold verified payloads for them.
        const current = await readCurrentCheckoutPayload(store, ownerId, businessId)
        if (!current.ok) return view({ phase: 'needs_attention', lastError: null }, CHECKOUT_NOTICES.storage)
        if (current.value.status === 'needs_reconciliation') return { kind: 'reconcile_now' }
      }
      // Had to wait for another tab: never continue automatically, even if
      // the shared record looks unchanged (it may have gone none -> open -> none).
      if (wait.waited) return waitedOutcome(ownerId, businessId)

      // Reuse the open key; a key is created only when none exists at all.
      const opened = openOrGetCheckoutKey(store, ownerId, businessId)
      if (!opened.ok) return view({ phase: 'needs_attention', lastError: null }, CHECKOUT_NOTICES.storage)
      if (opened.value.created) ctx.notify('key_opened')
      const record = opened.value.record

      const prepared = prepareRecordSalePayload(validated.value, businessId, record.key)
      if (!prepared.ok) return view({ phase: 'invalid', errors: prepared.errors })

      const saved = await saveCheckoutPayload(store, ownerId, businessId, prepared.payload)
      if (!saved.ok) return storeProblem(saved.reason, record.attemptCount > 0)

      return sendSaved(ctx, ownerId, businessId, record, saved.value, show)
    })
  }

  async function retryInternal(manual: boolean): Promise<void> {
    if (manual) autoRetries = 0
    await runLocked(async (ctx, ownerId, businessId, show) => {
      if (ctx.openCheckout.status === 'none') return view(IDLE, CHECKOUT_NOTICES.nothingToRetry)
      const record = ctx.openCheckout.record
      if (record.reconciliation !== null) return { kind: 'reconcile_now' }
      const current = await readCurrentCheckoutPayload(store, ownerId, businessId)
      if (!current.ok) return view({ phase: 'needs_attention', lastError: null }, CHECKOUT_NOTICES.storage)
      switch (current.value.status) {
        case 'none':
        case 'no_attempts':
          return view(IDLE, CHECKOUT_NOTICES.nothingToRetry)
        case 'needs_reconciliation':
          return { kind: 'reconcile_now' }
        case 'ready':
          // The exact payload saved last, under the same key.
          return sendSaved(ctx, ownerId, businessId, current.value.record, current.value.current, show)
      }
    })
  }

  async function checkStatus(): Promise<void> {
    await runLocked(async (ctx, ownerId, businessId) => {
      if (ctx.openCheckout.status === 'none') return view(IDLE)
      const record = ctx.openCheckout.record
      const flagged = record.reconciliation !== null

      const lookup = await lookupSaleByIdempotencyKey(deps.client, businessId, record.key)
      if (lookup.status !== 'found') {
        // No row, or no reliable answer: the key is kept, never replaced.
        const notice = lookup.status === 'not_found' ? CHECKOUT_NOTICES.noRowYet : CHECKOUT_NOTICES.lookupFailed
        if (flagged) return view({ phase: 'reconcile', existingSale: null, error: null }, notice)
        const current = await readCurrentCheckoutPayload(store, ownerId, businessId)
        if (current.ok && current.value.status === 'needs_reconciliation') {
          return view({ phase: 'reconcile', existingSale: null, error: null }, notice)
        }
        if (record.attemptCount === 0) return view(IDLE)
        return view({ phase: 'needs_attention', lastError: null }, notice)
      }

      const detail = await getSaleDetail(deps.client, businessId, lookup.sale.id)
      if (!detail.ok) {
        return view({ phase: 'reconcile', existingSale: lookup.sale, error: null }, CHECKOUT_NOTICES.detailFailed)
      }

      // Only an unflagged checkout exposes its saved payloads. After an
      // idempotency conflict the store withholds them, and the conflict itself
      // means the latest payload differs from the recorded sale; that case
      // always goes to an explicit review below.
      const current = await readCurrentCheckoutPayload(store, ownerId, businessId)
      const latest = current.ok && current.value.status === 'ready' ? current.value.current : null
      if (latest !== null && payloadMatchesSale(latest.payload, detail.sale, detail.items)) {
        // The cart this tab last sent is the one recorded: show its receipt.
        autoRetries = 0
        const retired = retireCheckoutKey(store, ownerId, businessId, record.key, { type: 'lookup_found', lookup: lookup.outcome })
        if (retired.ok) ctx.notify('key_retired')
        return view({
          phase: 'succeeded',
          receipt: receiptFromSale(detail.sale),
          refreshWarning: retired.ok ? null : CHECKOUT_NOTICES.retireFailed,
        })
      }

      // A sale holds the key but it is not (provably) the current cart. Keep
      // the key until the owner has reviewed it; other tabs must not send.
      if (record.reconciliation === null) {
        markReconciliationRequired(store, ownerId, businessId, record.key, 'committed_row_found')
        ctx.notify('reconciliation_required')
      }
      return view({ phase: 'reconcile', existingSale: detail.sale, error: null }, CHECKOUT_NOTICES.earlierRecorded)
    })
  }

  async function continueAfterReconciliation(): Promise<void> {
    const shown = snapshot.state
    if (shown.phase !== 'reconcile' || shown.existingSale === null) return
    const reviewedSaleId = shown.existingSale.id
    await runLocked(async (ctx, ownerId, businessId) => {
      if (ctx.openCheckout.status === 'none') return view(IDLE)
      const record = ctx.openCheckout.record
      // Fresh proof: the reviewed sale must still be the one holding this key.
      const lookup = await lookupSaleByIdempotencyKey(deps.client, businessId, record.key)
      if (lookup.status !== 'found' || lookup.sale.id !== reviewedSaleId) {
        const notice = lookup.status === 'not_found' ? CHECKOUT_NOTICES.noRowYet : CHECKOUT_NOTICES.lookupFailed
        return view({ phase: 'reconcile', existingSale: lookup.status === 'found' ? lookup.sale : null, error: null }, notice)
      }
      const retired = retireCheckoutKey(store, ownerId, businessId, record.key, { type: 'lookup_found', lookup: lookup.outcome })
      if (!retired.ok) {
        return view({ phase: 'reconcile', existingSale: lookup.sale, error: null }, CHECKOUT_NOTICES.storage)
      }
      autoRetries = 0
      ctx.notify('key_retired')
      return view(IDLE)
    })
  }

  async function continueWithCurrentCart(draft: SaleDraft): Promise<void> {
    if (owner !== null && business !== null && inFlight.has(scopeKey(owner, business))) return
    // Offered only while an unresolved checkout is shown without a found sale.
    const shown = snapshot.state
    if (shown.phase !== 'reconcile' || shown.existingSale !== null) return
    const validated = validateSaleDraft(draft)
    if (!validated.ok) {
      const unavailable = unavailableState()
      setView(unavailable ?? { phase: 'invalid', errors: validated.errors })
      return
    }
    autoRetries = 0
    await runLocked(async (ctx, ownerId, businessId, show, wait) => {
      if (wait.waited) return waitedOutcome(ownerId, businessId)
      // Settled meanwhile: a new sale needs a deliberate submit, not this action.
      if (ctx.openCheckout.status === 'none') {
        return view({ phase: 'confirm_required', reason: 'waited_for_other_tab' }, CHECKOUT_NOTICES.waitedForOtherTab)
      }
      const record = ctx.openCheckout.record
      // Database proof of a committed sale exists: review it, never resend.
      if (record.reconciliation !== null) return { kind: 'reconcile_now' }

      const current = await readCurrentCheckoutPayload(store, ownerId, businessId)
      if (!current.ok) return view({ phase: 'needs_attention', lastError: null }, CHECKOUT_NOTICES.storage)
      if (current.value.status !== 'needs_reconciliation' || current.value.reason !== 'missing_payload') {
        // Not an abandoned-tab checkout (this tab holds its payloads, nothing
        // was sent, or its payloads are corrupt): show the stored state.
        const fromStore = await stateFromStore(ownerId, businessId)
        return view(fromStore.state, fromStore.state.phase === 'reconcile' ? CHECKOUT_NOTICES.recoveryUnavailable : fromStore.notice)
      }

      // Same key, never a new one. Validated, then saved and hashed first.
      const prepared = prepareRecordSalePayload(validated.value, businessId, record.key)
      if (!prepared.ok) return view({ phase: 'invalid', errors: prepared.errors })
      const saved = await saveRecoveryPayload(store, ownerId, businessId, record.key, prepared.payload)
      if (!saved.ok) {
        return saved.reason === 'storage_capacity' || saved.reason === 'storage_error' || saved.reason === 'storage_unavailable'
          ? view({ phase: 'needs_attention', lastError: null }, CHECKOUT_NOTICES.storage)
          : view({ phase: 'reconcile', existingSale: null, error: null }, CHECKOUT_NOTICES.recoveryUnavailable)
      }
      // recordAttemptStarted re-verifies the saved text and digest, then the
      // exact verified payload is sent once under the same key.
      return sendSaved(ctx, ownerId, businessId, record, saved.value, show)
    })
  }

  function attachScope(): void {
    subscription?.unsubscribe()
    subscription = null
    if (owner === null || business === null) return
    subscription = subscribeCheckoutChanges(env, business, () => {
      void refresh()
    })
  }

  function setScope(scope: CheckoutScope): void {
    const nextOwner = typeof scope.ownerUserId === 'string' && isUuid(scope.ownerUserId) ? scope.ownerUserId.toLowerCase() : null
    const nextBusiness = typeof scope.businessId === 'string' && isUuid(scope.businessId) ? scope.businessId.toLowerCase() : null
    if (nextOwner === owner && nextBusiness === business && subscription !== null) return
    const changed = nextOwner !== owner || nextBusiness !== business
    if (changed) {
      generation += 1
      stopAutoRetry()
      autoRetries = 0
      owner = nextOwner
      business = nextBusiness
      // Stored checkouts are left exactly as they are.
      setView(unavailableState() ?? IDLE)
    }
    attachScope()
    void refresh()
  }

  // Initial view only: listeners and the first store read start with the
  // first setScope call (from an effect), never during a React render.
  owner = typeof initialScope.ownerUserId === 'string' && isUuid(initialScope.ownerUserId) ? initialScope.ownerUserId.toLowerCase() : null
  business = typeof initialScope.businessId === 'string' && isUuid(initialScope.businessId) ? initialScope.businessId.toLowerCase() : null
  snapshot = { state: unavailableState() ?? IDLE, notice: null, busy: false }

  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    setScope,
    prepare(draft) {
      const validated = validateSaleDraft(draft)
      const unavailable = unavailableState()
      if (unavailable !== null) {
        setView(unavailable)
      } else if (!validated.ok) {
        if (!snapshot.busy) setView({ phase: 'invalid', errors: validated.errors })
      } else if (snapshot.state.phase === 'invalid') {
        setView(IDLE)
        void refresh()
      } else {
        void refresh()
      }
      return validated
    },
    submit,
    retry: () => retryInternal(true),
    checkStatus,
    continueAfterReconciliation,
    continueWithCurrentCart,
    dismissReceipt() {
      if (snapshot.state.phase !== 'succeeded') return
      setView(IDLE)
      void refresh()
    },
    cancelWaiting() {
      waitController?.abort()
      waitController = null
    },
    detach() {
      subscription?.unsubscribe()
      subscription = null
      stopAutoRetry()
      waitController?.abort()
      waitController = null
      // In-flight requests are not aborted; their results are kept in the store.
    },
  }
}

// ---------------------------------------------------------------------------
// Browser wiring and React hook
// ---------------------------------------------------------------------------

/** Real browser dependencies. Create once (module level or useMemo). */
export function createBrowserCheckoutDeps(client: SalesClient | null): CheckoutDeps {
  return { client, coordination: browserCoordinationEnv(browserCheckoutStorageEnv()) }
}

export interface UseCheckoutResult extends CheckoutSnapshot {
  readonly prepare: CheckoutController['prepare']
  readonly submit: CheckoutController['submit']
  readonly retry: CheckoutController['retry']
  readonly checkStatus: CheckoutController['checkStatus']
  readonly continueAfterReconciliation: CheckoutController['continueAfterReconciliation']
  readonly continueWithCurrentCart: CheckoutController['continueWithCurrentCart']
  readonly dismissReceipt: CheckoutController['dismissReceipt']
  readonly cancelWaiting: CheckoutController['cancelWaiting']
}

/**
 * Checkout for the signed-in user's current business. `deps` must be stable
 * for the component's lifetime (the first value is used).
 */
export function useCheckout(scope: CheckoutScope, deps: CheckoutDeps): UseCheckoutResult {
  const [controller] = useState(() => createCheckoutController(deps, scope))
  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot)
  const { ownerUserId, businessId } = scope

  useEffect(() => {
    controller.setScope({ ownerUserId, businessId })
  }, [controller, ownerUserId, businessId])

  useEffect(() => () => controller.detach(), [controller])

  return {
    ...snapshot,
    prepare: controller.prepare,
    submit: controller.submit,
    retry: controller.retry,
    checkStatus: controller.checkStatus,
    continueAfterReconciliation: controller.continueAfterReconciliation,
    continueWithCurrentCart: controller.continueWithCurrentCart,
    dismissReceipt: controller.dismissReceipt,
    cancelWaiting: controller.cancelWaiting,
  }
}
