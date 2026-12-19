// Cross-tab checkout coordination for Stage 9.
//
// Exclusion
//   Every checkout step for a business runs inside the exclusive Web Lock
//   `ri:pos:<businessId>`. The lock is held until the task's promise settles
//   (success, rejection, exception) and is released by the browser on every
//   path, including when the tab closes. Cancelling only stops *waiting* for
//   the lock; a task that already holds it keeps it until it settles, so an
//   in-flight attempt can never overlap another tab's attempt.
//   Without Web Locks there is no safe exclusion: checkout is unavailable.
//
// Fresh state inside the lock
//   Before the task runs, the shared open-key record is re-read and validated
//   inside the lock. If it cannot be read safely the task does not run.
//
// Notifications (hints only)
//   BroadcastChannel `ri:pos:checkout:v1` carries { v, type, event,
//   businessId, sender, sentAt } and nothing else: no key, no outcome, no
//   customer data, no cart, no tokens. The store's own localStorage writes
//   also raise `storage` events in other tabs. A hint only tells a tab to
//   re-read the store; it is never proof of anything, and nothing here can
//   retire a key.

import type { CheckoutStorageEnv, OpenCheckoutRead, StoreResult } from './pendingCheckoutStore.ts'
import { readOpenCheckout } from './pendingCheckoutStore.ts'
import { isUuid } from './saleValidation.ts'

// ---------------------------------------------------------------------------
// Injected browser APIs
// ---------------------------------------------------------------------------

export interface LockRequestOptions {
  readonly mode: 'exclusive'
  readonly ifAvailable?: boolean
  readonly signal?: AbortSignal
}

/** The subset of navigator.locks (LockManager) used here. */
export interface LockManagerLike {
  request<T>(
    name: string,
    options: LockRequestOptions,
    callback: (lock: unknown) => Promise<T> | T,
  ): Promise<T>
}

/** The subset of BroadcastChannel used here. */
export interface BroadcastChannelLike {
  postMessage(message: unknown): void
  close(): void
  addEventListener(type: 'message', listener: (event: { readonly data: unknown }) => void): void
  removeEventListener(type: 'message', listener: (event: { readonly data: unknown }) => void): void
}

/** The fields of a `storage` event used here. */
export interface StorageEventLike {
  readonly key: string | null
  /** true when the event came from localStorage (not sessionStorage). */
  readonly isLocalStorage: boolean
}

export interface StorageEventSource {
  subscribe(listener: (event: StorageEventLike) => void): () => void
}

export interface CoordinationEnv {
  /** navigator.locks, or null when Web Locks are not supported. */
  readonly locks: LockManagerLike | null
  /** Opens a BroadcastChannel, or null when not supported. */
  readonly openChannel: ((name: string) => BroadcastChannelLike) | null
  /** window `storage` events, or null when not available. */
  readonly storageEvents: StorageEventSource | null
  /** The pending-checkout store environment. */
  readonly store: CheckoutStorageEnv
  /** Random id of this tab; messages from it are ignored by itself. */
  readonly tabId: string
  /** Milliseconds since the epoch. */
  readonly now: () => number
}

/** The real browser environment. Missing APIs are null. */
export function browserCoordinationEnv(store: CheckoutStorageEnv): CoordinationEnv {
  const hasWindow = typeof window !== 'undefined'
  let locks: LockManagerLike | null = null
  try {
    const candidate = typeof navigator !== 'undefined' ? navigator.locks : undefined
    if (candidate && typeof candidate.request === 'function') locks = candidate as unknown as LockManagerLike
  } catch {
    locks = null
  }
  const openChannel =
    typeof BroadcastChannel === 'function'
      ? (name: string) => new BroadcastChannel(name) as unknown as BroadcastChannelLike
      : null
  const storageEvents: StorageEventSource | null = hasWindow
    ? {
        subscribe(listener) {
          const handler = (event: StorageEvent) => {
            let isLocalStorage: boolean
            try {
              isLocalStorage = event.storageArea !== null && event.storageArea === window.localStorage
            } catch {
              isLocalStorage = false
            }
            listener({ key: event.key, isLocalStorage })
          }
          window.addEventListener('storage', handler)
          return () => window.removeEventListener('storage', handler)
        },
      }
    : null
  let tabId: string
  try {
    tabId = crypto.randomUUID()
  } catch {
    tabId = `tab-${Date.now()}-${Math.random().toString(36).slice(2)}`
  }
  return { locks, openChannel, storageEvents, store, tabId, now: () => Date.now() }
}

// ---------------------------------------------------------------------------
// Availability
// ---------------------------------------------------------------------------

export type CheckoutUnavailableReason =
  | 'web_locks_unavailable'
  | 'local_storage_unavailable'
  | 'session_storage_unavailable'
  | 'hashing_unavailable'

export type CheckoutAvailability =
  | { readonly available: true; readonly broadcast: boolean; readonly storageEvents: boolean }
  | { readonly available: false; readonly reasons: readonly CheckoutUnavailableReason[] }

/**
 * Whether checkout may run in this tab. Web Locks, both storages and hashing
 * are required. Missing notification APIs only reduce how quickly other tabs
 * refresh; they never make checkout unsafe.
 */
export function checkoutAvailability(env: CoordinationEnv): CheckoutAvailability {
  const reasons: CheckoutUnavailableReason[] = []
  if (!env.locks || typeof env.locks.request !== 'function') reasons.push('web_locks_unavailable')
  if (!env.store.local) reasons.push('local_storage_unavailable')
  if (!env.store.session) reasons.push('session_storage_unavailable')
  if (typeof env.store.sha256Hex !== 'function') reasons.push('hashing_unavailable')
  if (reasons.length > 0) return { available: false, reasons }
  return {
    available: true,
    broadcast: typeof env.openChannel === 'function',
    storageEvents: env.storageEvents !== null,
  }
}

// ---------------------------------------------------------------------------
// Business-wide lock
// ---------------------------------------------------------------------------

export function checkoutLockName(businessId: string): string {
  return `ri:pos:${businessId.toLowerCase()}`
}

export interface CheckoutLockContext {
  readonly ownerUserId: string
  readonly businessId: string
  /** The open-key record as re-read inside the lock. */
  readonly openCheckout: OpenCheckoutRead
  /** Sends a hint to other tabs (best effort; never proof). */
  readonly notify: (event: CheckoutEventType) => void
}

export type CheckoutLockFailure =
  | 'invalid_argument'
  | 'checkout_unavailable'
  | 'busy'
  | 'aborted'
  | 'lock_failed'
  | 'store_error'
  | 'task_failed'

export type CheckoutLockResult<T> =
  | { readonly ok: true; readonly value: T }
  | {
      readonly ok: false
      readonly reason: CheckoutLockFailure
      readonly detail: string
      /** Store failure when reason is 'store_error'. */
      readonly storeFailure?: Extract<StoreResult<never>, { ok: false }>
      /** What the task threw when reason is 'task_failed'. */
      readonly error?: unknown
    }

export interface CheckoutLockOptions {
  /**
   * 'wait' queues behind another tab's checkout; 'if_available' returns
   * 'busy' at once when another tab holds the lock.
   */
  readonly wait?: 'wait' | 'if_available'
  /** Aborts waiting for the lock. Never interrupts a task that holds it. */
  readonly signal?: AbortSignal
}

const BUSY = Symbol('busy')

function isAbortError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    (error as { name?: unknown }).name === 'AbortError'
  )
}

/**
 * Runs `task` while holding the exclusive lock `ri:pos:<businessId>`, after
 * re-reading the shared open-key record inside the lock. The lock is released
 * when the task settles, whatever the outcome.
 */
export async function withCheckoutLock<T>(
  env: CoordinationEnv,
  ownerUserId: string,
  businessId: string,
  task: (context: CheckoutLockContext) => Promise<T> | T,
  options: CheckoutLockOptions = {},
): Promise<CheckoutLockResult<T>> {
  if (typeof ownerUserId !== 'string' || !isUuid(ownerUserId) || typeof businessId !== 'string' || !isUuid(businessId)) {
    return { ok: false, reason: 'invalid_argument', detail: 'ownerUserId and businessId must be UUIDs.' }
  }
  const availability = checkoutAvailability(env)
  if (!availability.available) {
    return {
      ok: false,
      reason: 'checkout_unavailable',
      detail: `Checkout is unavailable in this browser: ${availability.reasons.join(', ')}.`,
    }
  }
  if (options.signal?.aborted) {
    return { ok: false, reason: 'aborted', detail: 'Cancelled before the lock was requested.' }
  }

  const owner = ownerUserId.toLowerCase()
  const business = businessId.toLowerCase()
  const ifAvailable = options.wait === 'if_available'
  // The Web Locks API does not allow ifAvailable together with signal.
  const requestOptions: LockRequestOptions = ifAvailable
    ? { mode: 'exclusive', ifAvailable: true }
    : options.signal
      ? { mode: 'exclusive', signal: options.signal }
      : { mode: 'exclusive' }

  type Inner =
    | { readonly kind: 'done'; readonly value: T }
    | { readonly kind: 'store_error'; readonly failure: Extract<StoreResult<never>, { ok: false }> }
    | { readonly kind: 'task_failed'; readonly error: unknown }

  let inner: Inner | typeof BUSY
  try {
    inner = await env.locks!.request<Inner | typeof BUSY>(checkoutLockName(business), requestOptions, async (lock) => {
      if (lock === null || lock === undefined) return BUSY

      const read = readOpenCheckout(env.store, owner, business)
      if (!read.ok) return { kind: 'store_error', failure: read }

      try {
        const value = await task({
          ownerUserId: owner,
          businessId: business,
          openCheckout: read.value,
          notify: (event) => {
            publishCheckoutEvent(env, business, event)
          },
        })
        return { kind: 'done', value }
      } catch (error: unknown) {
        // Returning (not rethrowing) still settles the callback, which
        // releases the lock; the error is reported to the caller.
        return { kind: 'task_failed', error }
      }
    })
  } catch (error: unknown) {
    if (isAbortError(error)) {
      return { ok: false, reason: 'aborted', detail: 'Stopped waiting for the checkout lock.' }
    }
    return { ok: false, reason: 'lock_failed', detail: 'The checkout lock could not be acquired.', error }
  }

  if (inner === BUSY) {
    return { ok: false, reason: 'busy', detail: 'Another tab is running a checkout for this business.' }
  }
  switch (inner.kind) {
    case 'done':
      return { ok: true, value: inner.value }
    case 'store_error':
      return {
        ok: false,
        reason: 'store_error',
        detail: 'The pending checkout could not be read safely.',
        storeFailure: inner.failure,
      }
    case 'task_failed':
      return {
        ok: false,
        reason: isAbortError(inner.error) ? 'aborted' : 'task_failed',
        detail: 'The checkout step failed; the lock has been released.',
        error: inner.error,
      }
  }
}

// ---------------------------------------------------------------------------
// Notifications
// ---------------------------------------------------------------------------

export const CHECKOUT_CHANNEL_NAME = 'ri:pos:checkout:v1'
const MESSAGE_TYPE = 'ri:pos:checkout'
const MESSAGE_VERSION = 1

export const CHECKOUT_EVENT_TYPES = [
  'key_opened',
  'attempt_started',
  'outcome_changed',
  'reconciliation_required',
  'key_retired',
] as const

export type CheckoutEventType = (typeof CHECKOUT_EVENT_TYPES)[number]

/** The complete cross-tab message. Nothing else is ever sent. */
export interface CheckoutEventMessage {
  readonly v: 1
  readonly type: 'ri:pos:checkout'
  readonly event: CheckoutEventType
  readonly businessId: string
  readonly sender: string
  readonly sentAt: number
}

/**
 * A reason to re-read the store. Deliberately carries no key, outcome or
 * record: it cannot be used as evidence of anything.
 */
export interface CheckoutChangeHint {
  readonly businessId: string
  readonly source: 'broadcast' | 'storage'
  /** Claimed event (broadcast only); informational, never trusted. */
  readonly claimedEvent: CheckoutEventType | null
}

/** Messages older than this, or from the future by more, are ignored. */
export const MAX_MESSAGE_AGE_MS = 5 * 60 * 1000
const MESSAGE_FIELDS = ['businessId', 'event', 'sender', 'sentAt', 'type', 'v']

/** Builds the message for an event. Contains only ids, the event and a time. */
export function buildCheckoutEventMessage(
  env: CoordinationEnv,
  businessId: string,
  event: CheckoutEventType,
): CheckoutEventMessage | null {
  if (typeof businessId !== 'string' || !isUuid(businessId)) return null
  if (!(CHECKOUT_EVENT_TYPES as readonly string[]).includes(event)) return null
  let sentAt: number
  try {
    sentAt = env.now()
  } catch {
    return null
  }
  if (!Number.isFinite(sentAt)) return null
  return {
    v: MESSAGE_VERSION,
    type: MESSAGE_TYPE,
    event,
    businessId: businessId.toLowerCase(),
    sender: env.tabId,
    sentAt,
  }
}

/**
 * Sends a hint to other tabs. Best effort: returns false when the channel is
 * missing or fails. Other tabs also see the store's localStorage writes as
 * storage events, so a lost message only delays their refresh.
 */
export function publishCheckoutEvent(env: CoordinationEnv, businessId: string, event: CheckoutEventType): boolean {
  if (typeof env.openChannel !== 'function') return false
  const message = buildCheckoutEventMessage(env, businessId, event)
  if (message === null) return false
  let channel: BroadcastChannelLike | null = null
  try {
    channel = env.openChannel(CHECKOUT_CHANNEL_NAME)
    channel.postMessage(message)
    return true
  } catch {
    return false
  } finally {
    try {
      channel?.close()
    } catch {
      // Ignore: closing is best effort.
    }
  }
}

/** Validates a received message strictly; anything unexpected is dropped. */
export function parseCheckoutEventMessage(data: unknown): CheckoutEventMessage | null {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return null
  const record = data as Record<string, unknown>
  const keys = Object.keys(record).sort()
  if (keys.length !== MESSAGE_FIELDS.length || keys.some((key, i) => key !== MESSAGE_FIELDS[i])) return null
  if (record.v !== MESSAGE_VERSION || record.type !== MESSAGE_TYPE) return null
  if (typeof record.event !== 'string' || !(CHECKOUT_EVENT_TYPES as readonly string[]).includes(record.event)) return null
  if (typeof record.businessId !== 'string' || !isUuid(record.businessId) || record.businessId !== record.businessId.toLowerCase()) {
    return null
  }
  if (typeof record.sender !== 'string' || record.sender.length < 1 || record.sender.length > 100) return null
  if (typeof record.sentAt !== 'number' || !Number.isFinite(record.sentAt)) return null
  return record as unknown as CheckoutEventMessage
}

const OPEN_KEY_STORAGE_RE =
  /^ri:pos:open-key:v2:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/

export interface CheckoutChangeSubscription {
  /** Whether each notification source could be attached. */
  readonly broadcast: boolean
  readonly storageEvents: boolean
  readonly unsubscribe: () => void
}

/**
 * Calls `onHint` when another tab may have changed this business's pending
 * checkout. The callback must re-read the store (readOpenCheckout /
 * readCurrentCheckoutPayload) and decide from that alone.
 */
export function subscribeCheckoutChanges(
  env: CoordinationEnv,
  businessId: string,
  onHint: (hint: CheckoutChangeHint) => void,
): CheckoutChangeSubscription {
  const business = typeof businessId === 'string' && isUuid(businessId) ? businessId.toLowerCase() : null
  if (business === null) {
    return { broadcast: false, storageEvents: false, unsubscribe: () => {} }
  }

  const latestBySender = new Map<string, number>()
  let active = true

  const deliver = (hint: CheckoutChangeHint) => {
    if (!active) return
    try {
      onHint(hint)
    } catch {
      // A failing listener must not break other notifications.
    }
  }

  // BroadcastChannel
  let channel: BroadcastChannelLike | null = null
  const onMessage = (event: { readonly data: unknown }) => {
    const message = parseCheckoutEventMessage(event?.data)
    if (message === null || message.businessId !== business || message.sender === env.tabId) return
    let now: number
    try {
      now = env.now()
    } catch {
      return
    }
    if (message.sentAt < now - MAX_MESSAGE_AGE_MS || message.sentAt > now + MAX_MESSAGE_AGE_MS) return
    const latest = latestBySender.get(message.sender)
    if (latest !== undefined && message.sentAt < latest) return
    latestBySender.set(message.sender, message.sentAt)
    deliver({ businessId: business, source: 'broadcast', claimedEvent: message.event })
  }
  if (typeof env.openChannel === 'function') {
    try {
      channel = env.openChannel(CHECKOUT_CHANNEL_NAME)
      channel.addEventListener('message', onMessage)
    } catch {
      try {
        channel?.close()
      } catch {
        // Ignore.
      }
      channel = null
    }
  }

  // storage events from the store's own localStorage writes
  let stopStorage: (() => void) | null = null
  if (env.storageEvents) {
    try {
      stopStorage = env.storageEvents.subscribe((event) => {
        if (!event || event.isLocalStorage !== true) return
        if (event.key === null) {
          // localStorage.clear(): anything may have changed.
          deliver({ businessId: business, source: 'storage', claimedEvent: null })
          return
        }
        if (typeof event.key !== 'string') return
        const match = OPEN_KEY_STORAGE_RE.exec(event.key)
        if (match && match[1] === business) {
          deliver({ businessId: business, source: 'storage', claimedEvent: null })
        }
      })
    } catch {
      stopStorage = null
    }
  }

  return {
    broadcast: channel !== null,
    storageEvents: stopStorage !== null,
    unsubscribe: () => {
      if (!active) return
      active = false
      try {
        channel?.removeEventListener('message', onMessage)
        channel?.close()
      } catch {
        // Ignore.
      }
      try {
        stopStorage?.()
      } catch {
        // Ignore.
      }
    },
  }
}

/**
 * The only correct response to a hint: re-read and validate the shared record.
 * Errors are returned as errors (fail closed), never treated as "no checkout".
 */
export function refreshAfterHint(
  env: CoordinationEnv,
  ownerUserId: string,
  hint: CheckoutChangeHint,
): StoreResult<OpenCheckoutRead> {
  return readOpenCheckout(env.store, ownerUserId, hint.businessId)
}
