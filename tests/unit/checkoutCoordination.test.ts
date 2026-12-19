// Unit tests for src/utils/checkoutCoordination.ts.
// Run with Node's built-in test runner (no extra dependencies):
//   node --test tests/unit/

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { RecordSalePayload } from '../../src/types/sales.ts'
import {
  CHECKOUT_CHANNEL_NAME,
  CHECKOUT_EVENT_TYPES,
  MAX_MESSAGE_AGE_MS,
  buildCheckoutEventMessage,
  checkoutAvailability,
  checkoutLockName,
  parseCheckoutEventMessage,
  publishCheckoutEvent,
  refreshAfterHint,
  subscribeCheckoutChanges,
  withCheckoutLock,
  type BroadcastChannelLike,
  type CheckoutChangeHint,
  type CoordinationEnv,
  type LockManagerLike,
  type LockRequestOptions,
  type StorageEventLike,
  type StorageEventSource,
} from '../../src/utils/checkoutCoordination.ts'
import {
  openOrGetCheckoutKey,
  readOpenCheckout,
  recordAttemptStarted,
  retireCheckoutKey,
  saveCheckoutPayload,
  webCryptoSha256,
  type KeyRetirementProof,
  type StorageLike,
} from '../../src/utils/pendingCheckoutStore.ts'
import { classifyRecordSaleResponse } from '../../src/utils/saleErrors.ts'

const OWNER = '0e0e0e0e-0000-4000-8000-000000000001'
const BUSINESS = 'b0b0b0b0-0000-4000-8000-000000000001'
const OTHER_BUSINESS = 'b0b0b0b0-0000-4000-8000-000000000002'
const P1 = '11111111-1111-4111-8111-111111111111'
const SALE_ID = 'c0ffee00-0000-4000-8000-000000000001'
const NOW = 1_800_000_000_000

// ---------------------------------------------------------------------------
// Fake Web Locks (shared by all tabs, released when the callback settles)
// ---------------------------------------------------------------------------

function abortError(): Error {
  const error = new Error('The operation was aborted.')
  error.name = 'AbortError'
  return error
}

interface Waiter {
  readonly tab: string
  readonly start: () => void
  readonly cancel: () => void
}

class LockHub {
  readonly holders = new Map<string, string>()
  readonly queues = new Map<string, Waiter[]>()
  readonly log: string[] = []

  isHeld(name: string): boolean {
    return this.holders.has(name)
  }

  private release(name: string, tab: string): void {
    if (this.holders.get(name) !== tab) return
    this.holders.delete(name)
    this.log.push(`release ${tab} ${name}`)
    const next = this.queues.get(name)?.shift()
    next?.start()
  }

  manager(tab: string): LockManagerLike {
    return {
      request: <T>(name: string, options: LockRequestOptions, callback: (lock: unknown) => Promise<T> | T): Promise<T> => {
        assert.equal(options.mode, 'exclusive')
        assert.ok(!(options.ifAvailable && options.signal), 'ifAvailable cannot be combined with signal')
        if (options.signal?.aborted) return Promise.reject(abortError())

        if (options.ifAvailable && this.holders.has(name)) {
          return Promise.resolve().then(() => callback(null))
        }
        return new Promise<T>((resolve, reject) => {
          const run = () => {
            this.holders.set(name, tab)
            this.log.push(`acquire ${tab} ${name}`)
            Promise.resolve()
              .then(() => callback({ name, mode: 'exclusive' }))
              .then(resolve, reject)
              .finally(() => this.release(name, tab))
          }
          const waiter: Waiter = {
            tab,
            start: run,
            cancel: () => reject(abortError()),
          }
          options.signal?.addEventListener('abort', () => {
            const queue = this.queues.get(name) ?? []
            const index = queue.indexOf(waiter)
            if (index >= 0) {
              queue.splice(index, 1)
              waiter.cancel()
            }
          })
          if (this.holders.has(name)) {
            const queue = this.queues.get(name) ?? []
            queue.push(waiter)
            this.queues.set(name, queue)
          } else {
            run()
          }
        })
      },
    }
  }

  /** What the browser does when a tab closes: its locks are released. */
  closeTab(tab: string): void {
    for (const [name, holder] of [...this.holders]) {
      if (holder === tab) this.release(name, tab)
    }
    for (const queue of this.queues.values()) {
      for (let i = queue.length - 1; i >= 0; i -= 1) if (queue[i].tab === tab) queue.splice(i, 1)
    }
  }
}

// ---------------------------------------------------------------------------
// Fake BroadcastChannel and shared localStorage with storage events
// ---------------------------------------------------------------------------

class ChannelHub {
  readonly channels = new Set<FakeChannel>()
  readonly sent: unknown[] = []
  failOpen = false
  failPost = false
}

class FakeChannel implements BroadcastChannelLike {
  private readonly listeners = new Set<(event: { readonly data: unknown }) => void>()
  closed = false
  private readonly hub: ChannelHub
  readonly name: string
  constructor(hub: ChannelHub, name: string) {
    this.hub = hub
    this.name = name
    hub.channels.add(this)
  }
  postMessage(message: unknown): void {
    if (this.hub.failPost) throw new Error('DataCloneError')
    const data = structuredClone(message)
    this.hub.sent.push(data)
    for (const channel of this.hub.channels) {
      if (channel !== this && !channel.closed && channel.name === this.name) {
        queueMicrotask(() => channel.dispatch(data))
      }
    }
  }
  dispatch(data: unknown): void {
    if (this.closed) return
    for (const listener of this.listeners) listener({ data })
  }
  close(): void {
    this.closed = true
    this.hub.channels.delete(this)
  }
  addEventListener(_type: 'message', listener: (event: { readonly data: unknown }) => void): void {
    this.listeners.add(listener)
  }
  removeEventListener(_type: 'message', listener: (event: { readonly data: unknown }) => void): void {
    this.listeners.delete(listener)
  }
}

class SharedLocalStorage {
  readonly map = new Map<string, string>()
  readonly listeners = new Map<string, Set<(event: StorageEventLike) => void>>()
  failGet = false

  private emit(fromTab: string, key: string | null, isLocalStorage = true): void {
    for (const [tab, set] of this.listeners) {
      if (tab === fromTab) continue
      for (const listener of set) queueMicrotask(() => listener({ key, isLocalStorage }))
    }
  }

  facade(tab: string): StorageLike {
    return {
      getItem: (key) => {
        if (this.failGet) throw new Error('SecurityError')
        return this.map.get(key) ?? null
      },
      setItem: (key, value) => {
        this.map.set(key, value)
        this.emit(tab, key)
      },
      removeItem: (key) => {
        this.map.delete(key)
        this.emit(tab, key)
      },
    }
  }

  events(tab: string): StorageEventSource {
    return {
      subscribe: (listener) => {
        const set = this.listeners.get(tab) ?? new Set()
        set.add(listener)
        this.listeners.set(tab, set)
        return () => set.delete(listener)
      },
    }
  }

  /** Raise an arbitrary event in every tab except `fromTab`. */
  raw(fromTab: string, key: string | null, isLocalStorage: boolean): void {
    this.emit(fromTab, key, isLocalStorage)
  }
}

class SessionStorage implements StorageLike {
  readonly map = new Map<string, string>()
  getItem(key: string): string | null {
    return this.map.get(key) ?? null
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value)
  }
  removeItem(key: string): void {
    this.map.delete(key)
  }
}

interface World {
  readonly locks: LockHub
  readonly channels: ChannelHub
  readonly local: SharedLocalStorage
  keysIssued: number
  clock: number
}

function makeWorld(): World {
  return { locks: new LockHub(), channels: new ChannelHub(), local: new SharedLocalStorage(), keysIssued: 0, clock: NOW }
}

function makeTab(world: World, tabId: string, overrides: Partial<CoordinationEnv> = {}): CoordinationEnv {
  return {
    locks: world.locks.manager(tabId),
    openChannel: (name) => {
      if (world.channels.failOpen) throw new Error('channel unavailable')
      return new FakeChannel(world.channels, name)
    },
    storageEvents: world.local.events(tabId),
    tabId,
    now: () => world.clock,
    store: {
      local: world.local.facade(tabId),
      session: new SessionStorage(),
      now: () => new Date(world.clock).toISOString(),
      newKey: () => {
        world.keysIssued += 1
        return `cccccccc-0000-4000-8000-${world.keysIssued.toString(16).padStart(12, '0')}`
      },
      sha256Hex: webCryptoSha256(),
    },
    ...overrides,
  }
}

function deferred<T = void>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (error: unknown) => void } {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

function collectHints(env: CoordinationEnv, businessId = BUSINESS) {
  const hints: CheckoutChangeHint[] = []
  const subscription = subscribeCheckoutChanges(env, businessId, (hint) => hints.push(hint))
  return { hints, subscription }
}

function customerPayload(key: string): RecordSalePayload {
  return {
    p_business_id: BUSINESS,
    p_idempotency_key: key,
    p_payment_method: 'credit',
    p_items: [{ product_id: P1, quantity: '2.500' }],
    p_customer_name: 'Ramesh Kumar',
    p_customer_phone: '+919876543210',
    p_note: 'Deliver after 5pm',
  }
}

const LOCK = checkoutLockName(BUSINESS)

// ---------------------------------------------------------------------------

describe('business-wide lock', () => {
  it('uses the lock name ri:pos:<businessId>', () => {
    assert.equal(checkoutLockName(BUSINESS.toUpperCase()), `ri:pos:${BUSINESS}`)
  })

  it('two tabs competing: the second gets busy (if_available) or waits (wait)', async () => {
    const world = makeWorld()
    const a = makeTab(world, 'tab-a')
    const b = makeTab(world, 'tab-b')
    const gate = deferred()
    const order: string[] = []

    const first = withCheckoutLock(a, OWNER, BUSINESS, async () => {
      order.push('a:start')
      await gate.promise
      order.push('a:end')
      return 'a'
    })
    await flush()
    assert.equal(world.locks.holders.get(LOCK), 'tab-a')

    const busy = await withCheckoutLock(b, OWNER, BUSINESS, () => 'never', { wait: 'if_available' })
    assert.equal(busy.ok, false)
    assert.equal(!busy.ok && busy.reason, 'busy')

    const second = withCheckoutLock(b, OWNER, BUSINESS, () => {
      order.push('b:start')
      return 'b'
    })
    await flush()
    assert.deepEqual(order, ['a:start'], 'b waits while a holds the lock')

    gate.resolve()
    assert.deepEqual(await first, { ok: true, value: 'a' })
    assert.deepEqual(await second, { ok: true, value: 'b' })
    assert.deepEqual(order, ['a:start', 'a:end', 'b:start'])
    assert.equal(world.locks.isHeld(LOCK), false)
  })

  it('two tabs opening a checkout get the same key: no second key is created', async () => {
    const world = makeWorld()
    const a = makeTab(world, 'tab-a')
    const b = makeTab(world, 'tab-b')
    const open = (env: CoordinationEnv) =>
      withCheckoutLock(env, OWNER, BUSINESS, (ctx) => {
        if (ctx.openCheckout.status === 'open') return ctx.openCheckout.record.key
        const opened = openOrGetCheckoutKey(env.store, OWNER, BUSINESS)
        assert.ok(opened.ok)
        return opened.value.record.key
      })
    const [ra, rb] = await Promise.all([open(a), open(b)])
    assert.ok(ra.ok && rb.ok)
    assert.equal(ra.value, rb.value)
    assert.equal(world.keysIssued, 1)
  })

  it('the shared record is re-read inside the lock, after the other tab finished', async () => {
    const world = makeWorld()
    const a = makeTab(world, 'tab-a')
    const b = makeTab(world, 'tab-b')
    const gate = deferred()
    const first = withCheckoutLock(a, OWNER, BUSINESS, async () => {
      await gate.promise
      assert.ok(openOrGetCheckoutKey(a.store, OWNER, BUSINESS).ok)
    })
    const seen = withCheckoutLock(b, OWNER, BUSINESS, (ctx) => ctx.openCheckout.status)
    await flush()
    gate.resolve()
    await first
    assert.deepEqual(await seen, { ok: true, value: 'open' })
  })

  it('different businesses lock independently', async () => {
    const world = makeWorld()
    const a = makeTab(world, 'tab-a')
    const b = makeTab(world, 'tab-b')
    const gate = deferred()
    const first = withCheckoutLock(a, OWNER, BUSINESS, () => gate.promise)
    await flush()
    const other = await withCheckoutLock(b, OWNER, OTHER_BUSINESS, () => 'ok', { wait: 'if_available' })
    assert.deepEqual(other, { ok: true, value: 'ok' })
    assert.equal(world.locks.holders.get(LOCK), 'tab-a')
    gate.resolve()
    await first
  })

  it('a closed tab releases its lock so another tab can proceed', async () => {
    const world = makeWorld()
    const a = makeTab(world, 'tab-a')
    const b = makeTab(world, 'tab-b')
    void withCheckoutLock(a, OWNER, BUSINESS, () => new Promise(() => {}))
    await flush()
    const waiting = withCheckoutLock(b, OWNER, BUSINESS, () => 'b')
    await flush()
    world.locks.closeTab('tab-a')
    assert.deepEqual(await waiting, { ok: true, value: 'b' })
  })

  it('rejects non-UUID owner or business without requesting a lock', async () => {
    const world = makeWorld()
    const result = await withCheckoutLock(makeTab(world, 'a'), 'me', BUSINESS, () => 1)
    assert.equal(!result.ok && result.reason, 'invalid_argument')
    assert.equal(world.locks.log.length, 0)
  })
})

describe('lock release on every path', () => {
  async function assertReleased(world: World): Promise<void> {
    assert.equal(world.locks.isHeld(LOCK), false, 'lock released')
    const again = await withCheckoutLock(makeTab(world, 'tab-z'), OWNER, BUSINESS, () => 'again', { wait: 'if_available' })
    assert.deepEqual(again, { ok: true, value: 'again' })
  }

  it('after success', async () => {
    const world = makeWorld()
    assert.deepEqual(await withCheckoutLock(makeTab(world, 'a'), OWNER, BUSINESS, async () => 42), { ok: true, value: 42 })
    await assertReleased(world)
  })

  it('after a rejected sale (the task returns the rejection)', async () => {
    const world = makeWorld()
    const rejection = classifyRecordSaleResponse({ data: null, error: { code: '22023', hint: 'insufficient_stock', message: 'x' }, status: 400 })
    const result = await withCheckoutLock(makeTab(world, 'a'), OWNER, BUSINESS, () => rejection)
    assert.ok(result.ok && result.value.kind === 'failure')
    await assertReleased(world)
  })

  it('after an exception (reported, not rethrown)', async () => {
    const world = makeWorld()
    const boom = new Error('boom')
    const result = await withCheckoutLock(makeTab(world, 'a'), OWNER, BUSINESS, () => {
      throw boom
    })
    assert.equal(!result.ok && result.reason, 'task_failed')
    assert.equal(!result.ok && result.error, boom)
    await assertReleased(world)
  })

  it('after an async rejection inside the task', async () => {
    const world = makeWorld()
    const result = await withCheckoutLock(makeTab(world, 'a'), OWNER, BUSINESS, async () => {
      await flush()
      throw new TypeError('Failed to fetch')
    })
    assert.equal(!result.ok && result.reason, 'task_failed')
    await assertReleased(world)
  })

  it('after the task is cancelled (AbortError inside the task)', async () => {
    const world = makeWorld()
    const result = await withCheckoutLock(makeTab(world, 'a'), OWNER, BUSINESS, () => {
      throw abortError()
    })
    assert.equal(!result.ok && result.reason, 'aborted')
    await assertReleased(world)
  })

  it('cancelling while waiting gives up the queue place and never runs the task', async () => {
    const world = makeWorld()
    const a = makeTab(world, 'tab-a')
    const b = makeTab(world, 'tab-b')
    const gate = deferred()
    const first = withCheckoutLock(a, OWNER, BUSINESS, () => gate.promise)
    await flush()
    const controller = new AbortController()
    let ran = false
    const waiting = withCheckoutLock(b, OWNER, BUSINESS, () => { ran = true }, { signal: controller.signal })
    await flush()
    controller.abort()
    const result = await waiting
    assert.equal(!result.ok && result.reason, 'aborted')
    gate.resolve()
    await first
    assert.equal(ran, false)
    await assertReleased(world)
  })

  it('an already-aborted signal never requests the lock', async () => {
    const world = makeWorld()
    const controller = new AbortController()
    controller.abort()
    const result = await withCheckoutLock(makeTab(world, 'a'), OWNER, BUSINESS, () => 1, { signal: controller.signal })
    assert.equal(!result.ok && result.reason, 'aborted')
    assert.equal(world.locks.log.length, 0)
  })

  it('aborting after the lock is held does not release it before the task settles', async () => {
    const world = makeWorld()
    const a = makeTab(world, 'tab-a')
    const controller = new AbortController()
    const gate = deferred()
    const running = withCheckoutLock(a, OWNER, BUSINESS, () => gate.promise.then(() => 'done'), { signal: controller.signal })
    await flush()
    controller.abort()
    await flush()
    assert.equal(world.locks.holders.get(LOCK), 'tab-a', 'an in-flight attempt keeps the lock')
    const busy = await withCheckoutLock(makeTab(world, 'tab-b'), OWNER, BUSINESS, () => 1, { wait: 'if_available' })
    assert.equal(!busy.ok && busy.reason, 'busy')
    gate.resolve()
    assert.deepEqual(await running, { ok: true, value: 'done' })
    await assertReleased(world)
  })
})

describe('fail closed', () => {
  it('Web Locks unavailable: checkout is unavailable and the task never runs', async () => {
    const world = makeWorld()
    const env = makeTab(world, 'a', { locks: null })
    let ran = false
    const result = await withCheckoutLock(env, OWNER, BUSINESS, () => { ran = true })
    assert.equal(!result.ok && result.reason, 'checkout_unavailable')
    assert.equal(ran, false)
    assert.deepEqual(checkoutAvailability(env), { available: false, reasons: ['web_locks_unavailable'] })
  })

  it('a lock manager without request() counts as unavailable', async () => {
    const env = makeTab(makeWorld(), 'a', { locks: {} as LockManagerLike })
    assert.equal(checkoutAvailability(env).available, false)
  })

  it('missing storage or hashing also makes checkout unavailable', () => {
    const world = makeWorld()
    const base = makeTab(world, 'a')
    const env = makeTab(world, 'a', { store: { ...base.store, local: null, session: null, sha256Hex: null } })
    assert.deepEqual(checkoutAvailability(env), {
      available: false,
      reasons: ['local_storage_unavailable', 'session_storage_unavailable', 'hashing_unavailable'],
    })
  })

  it('missing notification APIs do not block checkout', async () => {
    const env = makeTab(makeWorld(), 'a', { openChannel: null, storageEvents: null })
    assert.deepEqual(checkoutAvailability(env), { available: true, broadcast: false, storageEvents: false })
    assert.deepEqual(await withCheckoutLock(env, OWNER, BUSINESS, () => 'ok'), { ok: true, value: 'ok' })
  })

  it('a lock request that rejects or throws is a lock failure', async () => {
    const world = makeWorld()
    const rejecting = makeTab(world, 'a', { locks: { request: () => Promise.reject(new Error('InvalidStateError')) } })
    const r1 = await withCheckoutLock(rejecting, OWNER, BUSINESS, () => 1)
    assert.equal(!r1.ok && r1.reason, 'lock_failed')
    const throwing = makeTab(world, 'a', {
      locks: {
        request: () => {
          throw new Error('SecurityError')
        },
      },
    })
    const r2 = await withCheckoutLock(throwing, OWNER, BUSINESS, () => 1)
    assert.equal(!r2.ok && r2.reason, 'lock_failed')
  })

  it('a storage error inside the lock stops the task and releases the lock', async () => {
    const world = makeWorld()
    const env = makeTab(world, 'a')
    world.local.failGet = true
    let ran = false
    const result = await withCheckoutLock(env, OWNER, BUSINESS, () => { ran = true })
    assert.equal(!result.ok && result.reason, 'store_error')
    assert.equal(!result.ok && result.storeFailure?.reason, 'storage_error')
    assert.equal(ran, false)
    assert.equal(world.locks.isHeld(LOCK), false)
  })

  it('a malformed shared record inside the lock stops the task', async () => {
    const world = makeWorld()
    const env = makeTab(world, 'a')
    world.local.map.set(`ri:pos:open-key:v2:${OWNER}:${BUSINESS}`, '{broken')
    let ran = false
    const result = await withCheckoutLock(env, OWNER, BUSINESS, () => { ran = true })
    assert.equal(!result.ok && result.reason, 'store_error')
    assert.equal(!result.ok && result.storeFailure?.reason, 'malformed_record')
    assert.equal(ran, false)
  })

  it('channel and storage-event failures degrade notifications only', async () => {
    const world = makeWorld()
    world.channels.failOpen = true
    const env = makeTab(world, 'a', {
      storageEvents: {
        subscribe: () => {
          throw new Error('no window')
        },
      },
    })
    const subscription = subscribeCheckoutChanges(env, BUSINESS, () => {})
    assert.equal(subscription.broadcast, false)
    assert.equal(subscription.storageEvents, false)
    subscription.unsubscribe()
    assert.equal(publishCheckoutEvent(env, BUSINESS, 'key_opened'), false)
    const result = await withCheckoutLock(env, OWNER, BUSINESS, (ctx) => {
      ctx.notify('attempt_started')
      return 'ok'
    })
    assert.deepEqual(result, { ok: true, value: 'ok' })

    world.channels.failOpen = false
    world.channels.failPost = true
    assert.equal(publishCheckoutEvent(env, BUSINESS, 'key_opened'), false)
    const broken = makeTab(world, 'b', {
      now: () => {
        throw new Error('clock')
      },
    })
    world.channels.failPost = false
    assert.equal(publishCheckoutEvent(broken, BUSINESS, 'key_opened'), false)
  })
})

describe('notifications', () => {
  it('BroadcastChannel delivers hints to other tabs for the same business only', async () => {
    const world = makeWorld()
    const a = makeTab(world, 'tab-a')
    const b = makeTab(world, 'tab-b')
    const c = makeTab(world, 'tab-c')
    const inA = collectHints(a)
    const inB = collectHints(b)
    const inOther = collectHints(c, OTHER_BUSINESS)
    assert.equal(inB.subscription.broadcast, true)

    for (const event of CHECKOUT_EVENT_TYPES) {
      world.clock += 1
      assert.equal(publishCheckoutEvent(a, BUSINESS, event), true)
    }
    await flush()
    assert.deepEqual(
      inB.hints.map((h) => [h.source, h.claimedEvent, h.businessId]),
      CHECKOUT_EVENT_TYPES.map((event) => ['broadcast', event, BUSINESS]),
    )
    assert.equal(inA.hints.length, 0, 'own messages are ignored')
    assert.equal(inOther.hints.length, 0, 'other business ignored')
  })

  it('ctx.notify inside the lock reaches other tabs', async () => {
    const world = makeWorld()
    const a = makeTab(world, 'tab-a')
    const inB = collectHints(makeTab(world, 'tab-b'))
    await withCheckoutLock(a, OWNER, BUSINESS, (ctx) => ctx.notify('attempt_started'))
    await flush()
    assert.equal(inB.hints.filter((h) => h.source === 'broadcast')[0]?.claimedEvent, 'attempt_started')
  })

  it('store writes in one tab raise storage hints in the others', async () => {
    const world = makeWorld()
    const a = makeTab(world, 'tab-a')
    const inB = collectHints(makeTab(world, 'tab-b'))
    const inOther = collectHints(makeTab(world, 'tab-c'), OTHER_BUSINESS)
    const opened = openOrGetCheckoutKey(a.store, OWNER, BUSINESS)
    assert.ok(opened.ok)
    await flush()
    assert.deepEqual(inB.hints, [{ businessId: BUSINESS, source: 'storage', claimedEvent: null }])
    assert.equal(inOther.hints.length, 0)
  })

  it('storage events for sessionStorage, other keys or other businesses are ignored; clear() is a hint', async () => {
    const world = makeWorld()
    const inB = collectHints(makeTab(world, 'tab-b'))
    world.local.raw('tab-a', `ri:pos:open-key:v2:${OWNER}:${BUSINESS}`, false)
    world.local.raw('tab-a', `ri:pos:payload:v2:${OWNER}:${BUSINESS}`, true)
    world.local.raw('tab-a', `ri:pos:open-key:v2:${OWNER}:${OTHER_BUSINESS}`, true)
    world.local.raw('tab-a', 'unrelated', true)
    await flush()
    assert.equal(inB.hints.length, 0)
    world.local.raw('tab-a', null, true)
    await flush()
    assert.equal(inB.hints.length, 1)
  })

  it('unsubscribe stops all hints and closes the channel', async () => {
    const world = makeWorld()
    const a = makeTab(world, 'tab-a')
    const inB = collectHints(makeTab(world, 'tab-b'))
    inB.subscription.unsubscribe()
    inB.subscription.unsubscribe()
    publishCheckoutEvent(a, BUSINESS, 'key_opened')
    assert.ok(openOrGetCheckoutKey(a.store, OWNER, BUSINESS).ok)
    await flush()
    assert.equal(inB.hints.length, 0)
    assert.equal(world.channels.channels.size, 0, 'no channels left open')
  })

  it('a throwing listener does not stop later hints', async () => {
    const world = makeWorld()
    const a = makeTab(world, 'tab-a')
    let calls = 0
    subscribeCheckoutChanges(makeTab(world, 'tab-b'), BUSINESS, () => {
      calls += 1
      throw new Error('listener bug')
    })
    publishCheckoutEvent(a, BUSINESS, 'key_opened')
    world.clock += 1
    publishCheckoutEvent(a, BUSINESS, 'attempt_started')
    await flush()
    assert.equal(calls, 2)
  })

  it('an invalid business id subscribes to nothing', () => {
    const subscription = subscribeCheckoutChanges(makeTab(makeWorld(), 'a'), 'nope', () => {})
    assert.equal(subscription.broadcast, false)
    assert.equal(subscription.storageEvents, false)
  })
})

describe('malformed or stale notifications', () => {
  function valid(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return { v: 1, type: 'ri:pos:checkout', event: 'key_retired', businessId: BUSINESS, sender: 'tab-x', sentAt: NOW, ...overrides }
  }

  it('parses a valid message', () => {
    assert.deepEqual(parseCheckoutEventMessage(valid()), valid())
  })

  const bad: Array<[string, unknown]> = [
    ['null', null],
    ['string', 'key_retired'],
    ['array', [valid()]],
    ['wrong version', valid({ v: 2 })],
    ['wrong type', valid({ type: 'other' })],
    ['unknown event', valid({ event: 'sale_committed' })],
    ['upper-case business id', valid({ businessId: BUSINESS.toUpperCase() })],
    ['invalid business id', valid({ businessId: 'x' })],
    ['empty sender', valid({ sender: '' })],
    ['non-numeric sentAt', valid({ sentAt: '1' })],
    ['NaN sentAt', valid({ sentAt: Number.NaN })],
    ['extra key field', valid({ key: 'cccccccc-0000-4000-8000-000000000001' })],
    ['extra customer field', valid({ customerName: 'Ramesh' })],
    ['missing field', (() => { const m = valid(); delete m.sender; return m })()],
  ]
  for (const [label, data] of bad) {
    it(`rejects ${label}`, async () => {
      assert.equal(parseCheckoutEventMessage(data), null)
      const world = makeWorld()
      const inB = collectHints(makeTab(world, 'tab-b'))
      new FakeChannel(world.channels, CHECKOUT_CHANNEL_NAME).postMessage(data)
      await flush()
      assert.equal(inB.hints.length, 0)
    })
  }

  it('ignores messages that are too old, from the future, or older than one already seen', async () => {
    const world = makeWorld()
    const inB = collectHints(makeTab(world, 'tab-b'))
    const sender = new FakeChannel(world.channels, CHECKOUT_CHANNEL_NAME)
    sender.postMessage(valid({ sentAt: NOW - MAX_MESSAGE_AGE_MS - 1 }))
    sender.postMessage(valid({ sentAt: NOW + MAX_MESSAGE_AGE_MS + 1 }))
    sender.postMessage(valid({ sentAt: NOW }))
    sender.postMessage(valid({ sentAt: NOW - 10 }))
    sender.postMessage(valid({ sentAt: NOW - 10, sender: 'tab-y' }))
    await flush()
    assert.equal(inB.hints.length, 2, 'only the fresh message from each sender')
  })

  it('ignores messages on other channels', async () => {
    const world = makeWorld()
    const inB = collectHints(makeTab(world, 'tab-b'))
    new FakeChannel(world.channels, 'other-channel').postMessage(valid())
    await flush()
    assert.equal(inB.hints.length, 0)
  })
})

describe('notifications are never proof', () => {
  it('a key_retired broadcast does not retire or replace the open key', async () => {
    const world = makeWorld()
    const a = makeTab(world, 'tab-a')
    const b = makeTab(world, 'tab-b')
    const opened = openOrGetCheckoutKey(b.store, OWNER, BUSINESS)
    assert.ok(opened.ok)
    const key = opened.value.record.key
    const inB = collectHints(b)

    publishCheckoutEvent(a, BUSINESS, 'key_retired')
    await flush()
    const hint = inB.hints.find((h) => h.claimedEvent === 'key_retired')
    assert.ok(hint)

    const fresh = refreshAfterHint(b, OWNER, hint)
    assert.ok(fresh.ok && fresh.value.status === 'open' && fresh.value.record.key === key)
    const again = openOrGetCheckoutKey(b.store, OWNER, BUSINESS)
    assert.ok(again.ok && again.value.record.key === key && !again.value.created)
    assert.equal(world.keysIssued, 1)

    // A hint carries no key or outcome; dressing it up as proof is refused.
    assert.deepEqual(Object.keys(hint).sort(), ['businessId', 'claimedEvent', 'source'])
    const forged = { type: 'success', outcome: hint } as unknown as KeyRetirementProof
    const retired = retireCheckoutKey(b.store, OWNER, BUSINESS, key, forged)
    assert.equal(!retired.ok && retired.reason, 'proof_rejected')
    const message = buildCheckoutEventMessage(a, BUSINESS, 'key_retired')
    const forgedFromMessage = { type: 'lookup_found', lookup: message } as unknown as KeyRetirementProof
    const retired2 = retireCheckoutKey(b.store, OWNER, BUSINESS, key, forgedFromMessage)
    assert.equal(!retired2.ok && retired2.reason, 'proof_rejected')
    assert.equal(readOpenCheckout(b.store, OWNER, BUSINESS).ok, true)
  })

  it('refreshAfterHint reports store errors instead of "no checkout"', async () => {
    const world = makeWorld()
    const b = makeTab(world, 'tab-b')
    world.local.failGet = true
    const result = refreshAfterHint(b, OWNER, { businessId: BUSINESS, source: 'broadcast', claimedEvent: 'key_retired' })
    assert.equal(!result.ok && result.reason, 'storage_error')
  })
})

describe('no customer data crosses tabs', () => {
  it('a full checkout flow sends only ids, events and times', async () => {
    const world = makeWorld()
    const a = makeTab(world, 'tab-a')
    collectHints(makeTab(world, 'tab-b'))

    const result = await withCheckoutLock(a, OWNER, BUSINESS, async (ctx) => {
      const opened = openOrGetCheckoutKey(a.store, OWNER, BUSINESS)
      assert.ok(opened.ok)
      ctx.notify('key_opened')
      const key = opened.value.record.key
      const entry = await saveCheckoutPayload(a.store, OWNER, BUSINESS, customerPayload(key))
      assert.ok(entry.ok)
      assert.ok((await recordAttemptStarted(a.store, OWNER, BUSINESS, key, entry.value.sha256)).ok)
      ctx.notify('attempt_started')
      ctx.notify('outcome_changed')
      ctx.notify('reconciliation_required')
      const success = classifyRecordSaleResponse({
        data: {
          sale_id: SALE_ID,
          invoice_number: 'INV-000001',
          invoice_seq: 1,
          total_amount: 137.5,
          amount_paid: 0,
          payment_method: 'credit',
          payment_status: 'unpaid',
          line_count: 1,
          created_at: '2026-12-18T10:00:01.000000+00:00',
          replayed: false,
        },
        error: null,
        status: 200,
      })
      assert.ok(retireCheckoutKey(a.store, OWNER, BUSINESS, key, { type: 'success', outcome: success }).ok)
      ctx.notify('key_retired')
      return key
    })
    assert.ok(result.ok)
    await flush()

    assert.equal(world.channels.sent.length, 5)
    const forbidden = ['Ramesh', '9876543210', 'Deliver', P1, '2.500', 'credit', 'p_items', result.value, SALE_ID, 'INV-', 'token', 'sha256']
    for (const message of world.channels.sent) {
      assert.deepEqual(Object.keys(message as object).sort(), ['businessId', 'event', 'sender', 'sentAt', 'type', 'v'])
      const text = JSON.stringify(message)
      for (const secret of forbidden) assert.equal(text.includes(secret), false, `message must not contain ${secret}`)
    }
    for (const text of world.local.map.values()) {
      for (const secret of ['Ramesh', '9876543210', 'Deliver', P1, 'p_items']) {
        assert.equal(text.includes(secret), false, `localStorage must not contain ${secret}`)
      }
    }
  })

  it('buildCheckoutEventMessage refuses invalid input', () => {
    const env = makeTab(makeWorld(), 'a')
    assert.equal(buildCheckoutEventMessage(env, 'x', 'key_opened'), null)
    assert.equal(buildCheckoutEventMessage(env, BUSINESS, 'sale_committed' as never), null)
  })
})
