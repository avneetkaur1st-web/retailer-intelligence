// Unit tests for src/hooks/useCheckout.ts.
// Run with Node's built-in test runner (no extra dependencies):
//   node --test tests/unit/
//
// The controller is exercised with the real pending-checkout store and the
// real coordination module, over fake Web Locks, fake shared/session storage,
// a fake BroadcastChannel, a mock Supabase client and a fake retry timer.

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import type { RecordSalePayload, SaleDraft } from '../../src/types/sales.ts'
import {
  AUTO_RETRY_DELAYS_MS,
  CHECKOUT_NOTICES,
  createCheckoutController,
  payloadMatchesSale,
  useCheckout,
  type CheckoutController,
  type CheckoutDeps,
  type UseCheckoutResult,
} from '../../src/hooks/useCheckout.ts'
import type { PostgrestResponseLike, SalesClient, SalesFilterBuilder } from '../../src/services/salesService.ts'
import {
  withCheckoutLock,
  type BroadcastChannelLike,
  type CoordinationEnv,
  type LockManagerLike,
  type LockRequestOptions,
} from '../../src/utils/checkoutCoordination.ts'
import {
  openKeyStorageKey,
  payloadStorageKey,
  readOpenCheckout,
  retireCheckoutKey,
  webCryptoSha256,
  type StorageLike,
} from '../../src/utils/pendingCheckoutStore.ts'
import { classifyKeyLookup } from '../../src/utils/saleErrors.ts'

const OWNER = '0e0e0e0e-0000-4000-8000-000000000001'
const OTHER_OWNER = '0e0e0e0e-0000-4000-8000-000000000002'
const BUSINESS = 'b0b0b0b0-0000-4000-8000-000000000001'
const OTHER_BUSINESS = 'b0b0b0b0-0000-4000-8000-000000000002'
const P1 = '11111111-1111-4111-8111-111111111111'
const P2 = '22222222-2222-4222-8222-222222222222'
const SALE_ID = 'c0ffee00-0000-4000-8000-000000000001'
const KEY1 = 'cccccccc-0000-4000-8000-000000000001'
const KEY2 = 'cccccccc-0000-4000-8000-000000000002'
const NOW = 1_800_000_000_000

// ---------------------------------------------------------------------------
// Fake Web Locks
// ---------------------------------------------------------------------------

function abortError(): Error {
  const error = new Error('The operation was aborted.')
  error.name = 'AbortError'
  return error
}

class LockHub {
  readonly holders = new Map<string, string>()
  readonly queues = new Map<string, Array<{ tab: string; start: () => void }>>()
  requests = 0

  isHeld(name = `ri:pos:${BUSINESS}`): boolean {
    return this.holders.has(name)
  }

  private release(name: string, tab: string): void {
    if (this.holders.get(name) !== tab) return
    this.holders.delete(name)
    this.queues.get(name)?.shift()?.start()
  }

  manager(tab: string): LockManagerLike {
    return {
      request: <T>(name: string, options: LockRequestOptions, callback: (lock: unknown) => Promise<T> | T): Promise<T> => {
        this.requests += 1
        assert.ok(!(options.ifAvailable && options.signal))
        if (options.signal?.aborted) return Promise.reject(abortError())
        if (options.ifAvailable && this.holders.has(name)) return Promise.resolve().then(() => callback(null))
        return new Promise<T>((resolve, reject) => {
          const run = () => {
            this.holders.set(name, tab)
            Promise.resolve()
              .then(() => callback({ name }))
              .then(resolve, reject)
              .finally(() => this.release(name, tab))
          }
          const waiter = { tab, start: run }
          options.signal?.addEventListener('abort', () => {
            const queue = this.queues.get(name) ?? []
            const i = queue.indexOf(waiter)
            if (i >= 0) {
              queue.splice(i, 1)
              reject(abortError())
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
}

// ---------------------------------------------------------------------------
// Fake storage and channels
// ---------------------------------------------------------------------------

class FakeStorage implements StorageLike {
  readonly map = new Map<string, string>()
  failGet = false
  failSet: ((key: string, value: string) => boolean) | null = null
  getItem(key: string): string | null {
    if (this.failGet) throw new Error('SecurityError')
    return this.map.get(key) ?? null
  }
  setItem(key: string, value: string): void {
    if (this.failSet?.(key, value)) throw new Error('QuotaExceededError')
    this.map.set(key, value)

  }
  removeItem(key: string): void {
    this.map.delete(key)

  }
}

class ChannelHub {
  readonly channels = new Set<FakeChannel>()
  readonly sent: Array<Record<string, unknown>> = []
}

class FakeChannel implements BroadcastChannelLike {
  private readonly listeners = new Set<(event: { readonly data: unknown }) => void>()
  private readonly hub: ChannelHub
  closed = false
  constructor(hub: ChannelHub) {
    this.hub = hub
    hub.channels.add(this)
  }
  postMessage(message: unknown): void {
    const data = structuredClone(message) as Record<string, unknown>
    this.hub.sent.push(data)
    for (const channel of this.hub.channels) {
      if (channel !== this && !channel.closed) queueMicrotask(() => channel.dispatch(data))
    }
  }
  dispatch(data: unknown): void {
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

// ---------------------------------------------------------------------------
// Mock Supabase client
// ---------------------------------------------------------------------------

type Reply = PostgrestResponseLike | Error | Promise<PostgrestResponseLike>

class MockClient {
  readonly rpcCalls: Array<{ fn: string; args: RecordSalePayload }> = []
  readonly queries: Array<{ table: string; filters: Record<string, unknown> }> = []
  readonly writes: string[] = []
  readonly rpcReplies: Reply[] = []
  readonly tableReplies: Record<string, Reply[]> = { sales: [], sale_items: [] }

  private static settle(reply: Reply | undefined, what: string): Promise<PostgrestResponseLike> {
    if (reply === undefined) return Promise.reject(new Error(`unexpected ${what}`))
    return reply instanceof Error ? Promise.reject(reply) : Promise.resolve(reply)
  }

  rpc(fn: string, args: RecordSalePayload): Promise<PostgrestResponseLike> {
    this.rpcCalls.push({ fn, args: structuredClone(args) })
    return MockClient.settle(this.rpcReplies.shift(), 'rpc')
  }

  from(table: string) {
    const call = { table, filters: {} as Record<string, unknown> }
    this.queries.push(call)
    const builder: SalesFilterBuilder = {
      eq: (column, value) => {
        call.filters[column] = value
        return builder
      },
      order: () => builder,
      limit: () => builder,
      then: (onFulfilled, onRejected) => MockClient.settle(this.tableReplies[table]?.shift(), `query on ${table}`).then(onFulfilled, onRejected),
    }
    const write = (kind: string) => () => {
      this.writes.push(`${table}.${kind}`)
      throw new Error('writes are not allowed')
    }
    return { select: () => builder, insert: write('insert'), update: write('update'), upsert: write('upsert'), delete: write('delete') }
  }

  asClient(): SalesClient {
    return this as unknown as SalesClient
  }
}

// ---------------------------------------------------------------------------
// World and tabs
// ---------------------------------------------------------------------------

interface World {
  readonly locks: LockHub
  readonly channels: ChannelHub
  readonly local: FakeStorage
  readonly client: MockClient
  keysIssued: number
}

function makeWorld(): World {
  const channels = new ChannelHub()
  const world: World = { locks: new LockHub(), channels, local: new FakeStorage(), client: new MockClient(), keysIssued: 0 }
  return world
}

interface Tab {
  readonly controller: CheckoutController
  readonly env: CoordinationEnv
  readonly session: FakeStorage
  readonly scheduled: Array<{ run: () => void; delayMs: number; cancelled: boolean }>
}

function makeTab(
  world: World,
  tabId = 'tab-a',
  overrides: { client?: SalesClient | null; env?: Partial<CoordinationEnv>; store?: Partial<CoordinationEnv['store']>; owner?: string | null; business?: string | null } = {},
): Tab {
  const session = new FakeStorage()
  const env: CoordinationEnv = {
    locks: world.locks.manager(tabId),
    openChannel: () => new FakeChannel(world.channels),
    storageEvents: null,
    tabId,
    now: () => NOW,
    store: {
      local: world.local,
      session,
      now: () => new Date(NOW).toISOString(),
      newKey: () => {
        world.keysIssued += 1
        return `cccccccc-0000-4000-8000-${world.keysIssued.toString(16).padStart(12, '0')}`
      },
      sha256Hex: webCryptoSha256(),
      ...overrides.store,
    },
    ...overrides.env,
  }
  const scheduled: Tab['scheduled'] = []
  const deps: CheckoutDeps = {
    client: overrides.client === undefined ? world.client.asClient() : overrides.client,
    coordination: env,
    schedule: (run, delayMs) => {
      const entry = { run, delayMs, cancelled: false }
      scheduled.push(entry)
      return () => {
        entry.cancelled = true
      }
    },
  }
  const scope = {
    ownerUserId: overrides.owner === undefined ? OWNER : overrides.owner,
    businessId: overrides.business === undefined ? BUSINESS : overrides.business,
  }
  const controller = createCheckoutController(deps, scope)
  controller.setScope(scope)
  return { controller, env, session, scheduled }
}

/** Lets all pending promises, digests and timers-at-0 run. */
async function settle(rounds = 25): Promise<void> {
  for (let i = 0; i < rounds; i += 1) await new Promise<void>((resolve) => setTimeout(resolve, 0))
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

function draft(overrides: Partial<SaleDraft> = {}): SaleDraft {
  return { paymentMethod: 'cash', customerName: '', customerPhone: '', note: '', lines: [{ productId: P1, quantityInput: '2' }], ...overrides }
}

const editedDraft = () => draft({ lines: [{ productId: P1, quantityInput: '3' }, { productId: P2, quantityInput: '1.5' }] })

function rpcSuccess(overrides: Record<string, unknown> = {}): PostgrestResponseLike {
  return {
    data: {
      sale_id: SALE_ID,
      invoice_number: 'INV-000012',
      invoice_seq: 12,
      total_amount: 100,
      amount_paid: 100,
      payment_method: 'cash',
      payment_status: 'paid',
      line_count: 1,
      created_at: '2026-12-18T10:00:01.123456+00:00',
      replayed: false,
      ...overrides,
    },
    error: null,
    status: 200,
  }
}

const rpcError = (code: string, status: number, extra: Record<string, unknown> = {}): PostgrestResponseLike => ({
  data: null,
  error: { code, message: `raw database text ${code}`, details: 'secret details', ...extra },
  status,
})
const NETWORK: PostgrestResponseLike = { data: null, error: { message: 'TypeError: Failed to fetch', code: '' }, status: 0 }
const UNREADABLE: PostgrestResponseLike = { data: null, error: { message: '<html>garbled' }, status: 200 }
const CONFLICT = rpcError('22023', 400, { hint: 'idempotency_key_conflict' })
const ok = (data: unknown): PostgrestResponseLike => ({ data, error: null, status: 200 })

function saleRow(key = KEY1, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: SALE_ID,
    business_id: BUSINESS,
    invoice_seq: 12,
    invoice_number: 'INV-000012',
    idempotency_key: key,
    status: 'completed',
    payment_method: 'cash',
    payment_status: 'paid',
    total_amount: 100,
    amount_paid: 100,
    total_cost: 60,
    line_count: 1,
    customer_name: null,
    customer_phone: null,
    note: null,
    created_by: OWNER,
    created_at: '2026-12-18T10:00:01.123456+00:00',
    ...overrides,
  }
}

/** 2.000 x 50.00 = 100.00 (cost 2.000 x 30.00 = 60.00): matches draft(). */
function itemRows(quantity = 2): Array<Record<string, unknown>> {
  return [
    {
      id: 'd0000000-0000-4000-8000-000000000001',
      sale_id: SALE_ID,
      business_id: BUSINESS,
      line_number: 1,
      product_id: P1,
      sku_snapshot: 'SKU-1',
      product_name_snapshot: 'Rice 1kg',
      unit_label_snapshot: 'pc',
      quantity,
      unit_price: 50,
      unit_cost: 30,
      line_total: quantity * 50,
      line_cost: quantity * 30,
      created_at: '2026-12-18T10:00:01.123456+00:00',
    },
  ]
}

function queueFoundSale(world: World, key = KEY1, quantity = 2): void {
  const total = quantity * 50
  const cost = quantity * 30
  world.client.tableReplies.sales.push(
    ok([saleRow(key, { total_amount: total, amount_paid: total, total_cost: cost })]),
    ok([saleRow(key, { total_amount: total, amount_paid: total, total_cost: cost })]),
  )
  world.client.tableReplies.sale_items.push(ok(itemRows(quantity)))
}

function openRecord(world: World, owner = OWNER, business = BUSINESS): Record<string, unknown> | null {
  const raw = world.local.map.get(openKeyStorageKey(owner, business))
  return raw === undefined ? null : (JSON.parse(raw) as Record<string, unknown>)
}

function phase(tab: Tab): string {
  return tab.controller.getSnapshot().state.phase
}

function assertSafeWorld(world: World): void {
  assert.equal(world.locks.isHeld(), false, 'lock released')
  assert.equal(world.locks.isHeld(`ri:pos:${OTHER_BUSINESS}`), false, 'other lock released')
  assert.deepEqual(world.client.writes, [], 'no direct table writes')
  for (const call of world.client.rpcCalls) assert.equal(call.fn, 'record_sale')
}

const bigintSafe = (_key: string, value: unknown) => (typeof value === 'bigint' ? `${value}n` : value)

// ---------------------------------------------------------------------------

describe('successful checkout', () => {
  it('new sale: validate, lock, open key, save, record, send once, retire, notify', async () => {
    const world = makeWorld()
    const tab = makeTab(world)
    await settle()
    assert.equal(phase(tab), 'idle')
    world.client.rpcReplies.push(rpcSuccess())

    await tab.controller.submit(draft())

    assert.equal(world.client.rpcCalls.length, 1)
    assert.deepEqual(world.client.rpcCalls[0].args, {
      p_business_id: BUSINESS,
      p_idempotency_key: KEY1,
      p_payment_method: 'cash',
      p_items: [{ product_id: P1, quantity: '2.000' }],
      p_customer_name: null,
      p_customer_phone: null,
      p_note: null,
    })
    const snap = tab.controller.getSnapshot()
    assert.equal(snap.state.phase, 'succeeded')
    if (snap.state.phase !== 'succeeded') return
    assert.equal(snap.state.receipt.totalPaise, 10000n)
    assert.equal(snap.state.receipt.invoiceNumber, 'INV-000012')
    assert.equal(snap.state.refreshWarning, null)
    assert.equal(openRecord(world), null, 'key retired with success proof')
    assert.equal(tab.session.map.size, 0, 'payloads for the retired key removed')
    assert.deepEqual(
      world.channels.sent.map((m) => m.event),
      ['key_opened', 'attempt_started', 'key_retired'],
    )
    assertSafeWorld(world)
  })

  it('replay is shown as a success and retires the key', async () => {
    const world = makeWorld()
    const tab = makeTab(world)
    world.client.rpcReplies.push(rpcSuccess({ replayed: true }))
    await tab.controller.submit(draft())
    const state = tab.controller.getSnapshot().state
    assert.ok(state.phase === 'succeeded' && state.receipt.replayed)
    assert.equal(openRecord(world), null)
    assertSafeWorld(world)
  })

  it('the next sale after a receipt gets a fresh key (the old one was proven used)', async () => {
    const world = makeWorld()
    const tab = makeTab(world)
    world.client.rpcReplies.push(rpcSuccess(), rpcSuccess({ sale_id: 'c0ffee00-0000-4000-8000-000000000002', invoice_seq: 13, invoice_number: 'INV-000013' }))
    await tab.controller.submit(draft())
    tab.controller.dismissReceipt()
    await settle()
    assert.equal(phase(tab), 'idle')
    await tab.controller.submit(draft())
    assert.deepEqual(world.client.rpcCalls.map((c) => c.args.p_idempotency_key), [KEY1, KEY2])
  })
})

describe('before any RPC', () => {
  it('validation failures show invalid and touch nothing', async () => {
    const world = makeWorld()
    const tab = makeTab(world)
    await tab.controller.submit(draft({ lines: [] }))
    const state = tab.controller.getSnapshot().state
    assert.ok(state.phase === 'invalid' && state.errors.length > 0)
    await tab.controller.submit(draft({ paymentMethod: 'credit' }))
    assert.equal(phase(tab), 'invalid', 'credit needs a customer name')
    assert.equal(world.client.rpcCalls.length, 0)
    assert.equal(world.locks.requests, 0, 'no lock requested')
    assert.equal(world.local.map.size, 0, 'no key opened')
  })

  it('prepare validates without sending or opening a key', async () => {
    const world = makeWorld()
    const tab = makeTab(world)
    assert.equal(tab.controller.prepare(draft({ lines: [] })).ok, false)
    assert.equal(phase(tab), 'invalid')
    assert.equal(tab.controller.prepare(draft()).ok, true)
    await settle()
    assert.equal(phase(tab), 'idle')
    assert.equal(world.client.rpcCalls.length, 0)
    assert.equal(world.local.map.size, 0)
  })

  it('Web Locks unavailable: unavailable, nothing sent', async () => {
    const world = makeWorld()
    const tab = makeTab(world, 'tab-a', { env: { locks: null } })
    assert.deepEqual(tab.controller.getSnapshot().state, { phase: 'unavailable', reason: 'unsupported_browser' })
    await tab.controller.submit(draft())
    assert.equal(phase(tab), 'unavailable')
    assert.equal(world.client.rpcCalls.length, 0)
  })

  it('storage or hashing unavailable: unavailable, nothing sent', async () => {
    for (const store of [{ local: null }, { session: null }, { sha256Hex: null }]) {
      const world = makeWorld()
      const tab = makeTab(world, 'tab-a', { store })
      await tab.controller.submit(draft())
      assert.deepEqual(tab.controller.getSnapshot().state, { phase: 'unavailable', reason: 'unsupported_browser' })
      assert.equal(world.client.rpcCalls.length, 0)
    }
  })

  it('no client or no business: unavailable', async () => {
    const world = makeWorld()
    assert.deepEqual(makeTab(world, 'a', { client: null }).controller.getSnapshot().state, { phase: 'unavailable', reason: 'not_configured' })
    assert.deepEqual(makeTab(world, 'b', { business: null }).controller.getSnapshot().state, { phase: 'unavailable', reason: 'no_business' })
    assert.deepEqual(makeTab(world, 'c', { owner: null }).controller.getSnapshot().state, { phase: 'unavailable', reason: 'no_business' })
  })

  it('a payload that cannot be saved is never sent', async () => {
    const world = makeWorld()
    const tab = makeTab(world)
    tab.session.failSet = () => true
    await tab.controller.submit(draft())
    assert.equal(world.client.rpcCalls.length, 0)
    assert.equal(phase(tab), 'needs_attention')
    assert.equal(tab.controller.getSnapshot().notice, CHECKOUT_NOTICES.storage)
    assert.equal((openRecord(world) as { attemptCount: number }).attemptCount, 0)
    assertSafeWorld(world)
  })

  it('attempt-recording failure prevents the RPC', async () => {
    const world = makeWorld()
    const tab = makeTab(world)
    world.local.failSet = (_key, value) => value.includes('"attemptCount":1')
    await tab.controller.submit(draft())
    assert.equal(world.client.rpcCalls.length, 0)
    assert.equal(phase(tab), 'needs_attention')
    assert.equal((openRecord(world) as { attemptCount: number }).attemptCount, 0)
    assertSafeWorld(world)
  })

  it('a malformed shared record stops checkout without a new key', async () => {
    const world = makeWorld()
    world.local.map.set(openKeyStorageKey(OWNER, BUSINESS), '{broken')
    const tab = makeTab(world)
    await tab.controller.submit(draft())
    assert.equal(world.client.rpcCalls.length, 0)
    assert.equal(world.keysIssued, 0)
    assert.equal(phase(tab), 'needs_attention')
    assert.equal(world.local.map.get(openKeyStorageKey(OWNER, BUSINESS)), '{broken')
    assertSafeWorld(world)
  })
})

describe('duplicate clicks and lifecycle', () => {
  it('rapid clicks send one request', async () => {
    const world = makeWorld()
    const tab = makeTab(world)
    const reply = deferred<PostgrestResponseLike>()
    world.client.rpcReplies.push(reply.promise)
    const first = tab.controller.submit(draft())
    const second = tab.controller.submit(draft())
    const third = tab.controller.submit(editedDraft())
    assert.equal(tab.controller.getSnapshot().busy, true)
    await second
    await third
    await settle()
    assert.equal(phase(tab), 'submitting')
    reply.resolve(rpcSuccess())
    await first
    assert.equal(world.client.rpcCalls.length, 1)
    assert.equal(phase(tab), 'succeeded')
    assert.equal(tab.controller.getSnapshot().busy, false)
    assertSafeWorld(world)
  })

  it('detaching (unmount) does not abort a sent request; its result is stored', async () => {
    const world = makeWorld()
    const tab = makeTab(world)
    const reply = deferred<PostgrestResponseLike>()
    world.client.rpcReplies.push(reply.promise)
    const running = tab.controller.submit(draft())
    await settle()
    tab.controller.detach()
    reply.resolve(rpcSuccess())
    await running
    assert.equal(world.client.rpcCalls.length, 1)
    assert.equal(openRecord(world), null, 'key retired after the late success')
    assertSafeWorld(world)
  })

  it('a business switch while pending: the late result is not shown for the new business', async () => {
    const world = makeWorld()
    const tab = makeTab(world)
    const reply = deferred<PostgrestResponseLike>()
    world.client.rpcReplies.push(reply.promise)
    const running = tab.controller.submit(draft())
    await settle()
    tab.controller.setScope({ ownerUserId: OWNER, businessId: OTHER_BUSINESS })
    await settle()
    assert.equal(phase(tab), 'idle')
    assert.equal(tab.controller.getSnapshot().busy, false, 'the other business is not busy')
    reply.resolve(rpcSuccess())
    await running
    await settle()
    assert.equal(phase(tab), 'idle', 'business A result not shown for B')
    assert.equal(openRecord(world), null, 'business A key still retired with proof')
    assertSafeWorld(world)
  })

  it('sign-out while pending keeps the unresolved checkout stored', async () => {
    const world = makeWorld()
    const tab = makeTab(world)
    const reply = deferred<PostgrestResponseLike>()
    world.client.rpcReplies.push(reply.promise)
    const running = tab.controller.submit(draft())
    await settle()
    tab.controller.setScope({ ownerUserId: null, businessId: null })
    assert.deepEqual(tab.controller.getSnapshot().state, { phase: 'unavailable', reason: 'no_business' })
    reply.resolve(NETWORK)
    await running
    await settle()
    assert.deepEqual(tab.controller.getSnapshot().state, { phase: 'unavailable', reason: 'no_business' })
    assert.equal(tab.scheduled.length, 0, 'no retry scheduled for a scope no longer shown')
    const record = openRecord(world) as { key: string; attemptCount: number; lastOutcome: string }
    assert.equal(record.key, KEY1)
    assert.equal(record.lastOutcome, 'no_evidence')
    assert.ok(tab.session.map.has(payloadStorageKey(OWNER, BUSINESS)), 'payload kept')

    // Signing back in shows the unresolved checkout again.
    tab.controller.setScope({ ownerUserId: OWNER, businessId: BUSINESS })
    await settle()
    assert.equal(phase(tab), 'needs_attention')
    assertSafeWorld(world)
  })

  it('a different user does not see or touch another user\'s checkout', async () => {
    const world = makeWorld()
    const tab = makeTab(world)
    world.client.rpcReplies.push(NETWORK)
    await tab.controller.submit(draft())
    tab.scheduled.forEach((s) => (s.cancelled = true))
    tab.controller.setScope({ ownerUserId: OTHER_OWNER, businessId: BUSINESS })
    await settle()
    assert.equal(phase(tab), 'idle')
    assert.equal((openRecord(world) as { key: string }).key, KEY1, 'first user\'s key kept')
  })

  it('waits for another tab, then asks for confirmation; cancelWaiting sends nothing', async () => {
    const world = makeWorld()
    const tab = makeTab(world)
    const gate = deferred<void>()
    const other = makeTab(world, 'tab-b')
    const holding = withCheckoutLock(other.env, OWNER, BUSINESS, () => gate.promise)
    await settle()

    world.client.rpcReplies.push(rpcSuccess())
    const running = tab.controller.submit(draft())
    await settle()
    assert.equal(phase(tab), 'waiting_for_tab')
    assert.equal(world.client.rpcCalls.length, 0)
    gate.resolve()
    await holding
    await running
    assert.equal(phase(tab), 'confirm_required', 'a waited submit never continues on its own')
    assert.equal(world.client.rpcCalls.length, 0)

    const gate2 = deferred<void>()
    const holding2 = withCheckoutLock(other.env, OWNER, BUSINESS, () => gate2.promise)
    await settle()
    const waiting = tab.controller.submit(draft())
    await settle()
    assert.equal(phase(tab), 'waiting_for_tab')
    tab.controller.cancelWaiting()
    await waiting
    assert.equal(phase(tab), 'idle')
    assert.equal(world.client.rpcCalls.length, 0)
    gate2.resolve()
    await holding2
    assertSafeWorld(world)
  })
})

describe('uncertain outcomes keep the same key', () => {
  it('lock timeout: retry_wait, then an automatic same-key retry of the same payload', async () => {
    const world = makeWorld()
    const tab = makeTab(world)
    world.client.rpcReplies.push(rpcError('55P03', 500), rpcSuccess({ replayed: true }))
    await tab.controller.submit(draft())
    const state = tab.controller.getSnapshot().state
    assert.ok(state.phase === 'retry_wait')
    assert.equal(state.attempt, 1)
    assert.equal(state.retryAt, NOW + AUTO_RETRY_DELAYS_MS[0])
    assert.equal(state.lastError.kind, 'lock_timeout')
    assert.equal((openRecord(world) as { key: string }).key, KEY1)
    assertSafeWorld(world)

    assert.equal(tab.scheduled.length, 1)
    tab.scheduled[0].run()
    await settle()
    assert.equal(world.client.rpcCalls.length, 2)
    assert.equal(JSON.stringify(world.client.rpcCalls[1].args), JSON.stringify(world.client.rpcCalls[0].args))
    assert.equal(phase(tab), 'succeeded')
    assert.equal(world.keysIssued, 1)
    assertSafeWorld(world)
  })

  it('network failure and unreadable reply: retry_wait with the same key', async () => {
    for (const reply of [NETWORK, UNREADABLE]) {
      const world = makeWorld()
      const tab = makeTab(world)
      world.client.rpcReplies.push(reply)
      await tab.controller.submit(draft())
      assert.equal(phase(tab), 'retry_wait')
      const record = openRecord(world) as { key: string; lastOutcome: string; attemptCount: number }
      assert.deepEqual([record.key, record.lastOutcome, record.attemptCount], [KEY1, 'no_evidence', 1])
      assertSafeWorld(world)
    }
  })

  it('automatic retries stop after the limit; a manual retry resends the same payload', async () => {
    const world = makeWorld()
    const tab = makeTab(world)
    world.client.rpcReplies.push(NETWORK, NETWORK, NETWORK, NETWORK)
    await tab.controller.submit(draft())
    for (let i = 0; i < AUTO_RETRY_DELAYS_MS.length; i += 1) {
      assert.equal(phase(tab), 'retry_wait')
      assert.equal(tab.scheduled[i].delayMs, AUTO_RETRY_DELAYS_MS[i])
      tab.scheduled[i].run()
      await settle()
    }
    assert.equal(world.client.rpcCalls.length, 4)
    assert.equal(phase(tab), 'needs_attention')
    assert.equal(tab.scheduled.length, AUTO_RETRY_DELAYS_MS.length, 'no further automatic retry')

    world.client.rpcReplies.push(rpcSuccess({ replayed: true }))
    await tab.controller.retry()
    assert.equal(world.client.rpcCalls.length, 5)
    assert.ok(world.client.rpcCalls.every((c) => JSON.stringify(c.args) === JSON.stringify(world.client.rpcCalls[0].args)))
    assert.equal(phase(tab), 'succeeded')
    assert.equal(world.keysIssued, 1)
    assertSafeWorld(world)
  })

  it('a non-automatic uncertain error (aborted / 500) goes straight to needs_attention', async () => {
    const world = makeWorld()
    const tab = makeTab(world)
    world.client.rpcReplies.push({ data: null, error: { message: 'boom' }, status: 500 })
    await tab.controller.submit(draft())
    const state = tab.controller.getSnapshot().state
    assert.ok(state.phase === 'needs_attention' && state.lastError?.kind === 'no_response')
    assert.equal(tab.scheduled.length, 0)
    assert.equal((openRecord(world) as { key: string }).key, KEY1)
    assertSafeWorld(world)
  })

  it('a thrown RPC exception is uncertain; the key is kept', async () => {
    const world = makeWorld()
    const tab = makeTab(world)
    world.client.rpcReplies.push(new TypeError('Failed to fetch'))
    await tab.controller.submit(draft())
    assert.equal(phase(tab), 'retry_wait')
    assert.equal((openRecord(world) as { key: string }).key, KEY1)
    assertSafeWorld(world)
  })

  it('a cart edited after an ambiguous attempt reuses the same key and cancels the auto retry', async () => {
    const world = makeWorld()
    const tab = makeTab(world)
    world.client.rpcReplies.push(NETWORK, CONFLICT)
    queueFoundSale(world)
    await tab.controller.submit(draft())
    assert.equal(phase(tab), 'retry_wait')

    await tab.controller.submit(editedDraft())
    assert.equal(tab.scheduled[0].cancelled, true)
    assert.equal(world.client.rpcCalls.length, 2)
    assert.equal(world.client.rpcCalls[1].args.p_idempotency_key, KEY1, 'same key for the edited cart')
    assert.equal(world.client.rpcCalls[1].args.p_items.length, 2)
    assert.equal(world.keysIssued, 1)
    // The first cart had committed: conflict, then the earlier sale is shown.
    const state = tab.controller.getSnapshot().state
    assert.ok(state.phase === 'reconcile' && state.existingSale?.id === SALE_ID)
    assert.equal(tab.controller.getSnapshot().notice, CHECKOUT_NOTICES.earlierRecorded)
    assertSafeWorld(world)
  })

  it('rejected (insufficient stock) keeps the key for the edited cart', async () => {
    const world = makeWorld()
    const tab = makeTab(world)
    world.client.rpcReplies.push(rpcError('22023', 400, { hint: 'insufficient_stock' }), rpcSuccess())
    await tab.controller.submit(draft())
    const state = tab.controller.getSnapshot().state
    assert.ok(state.phase === 'rejected' && state.error.kind === 'stock')
    assert.equal((openRecord(world) as { lastOutcome: string }).lastOutcome, 'rejected')
    await tab.controller.submit(draft({ lines: [{ productId: P1, quantityInput: '1' }] }))
    assert.equal(world.client.rpcCalls[1].args.p_idempotency_key, KEY1)
    assert.equal(phase(tab), 'succeeded')
    assertSafeWorld(world)
  })

  it('session expiry and missing function are blocked; the key is kept', async () => {
    for (const [reply, kind] of [
      [rpcError('PGRST301', 401), 'session'],
      [rpcError('PGRST202', 404), 'not_deployed'],
      [rpcError('42501', 403), 'access'],
    ] as const) {
      const world = makeWorld()
      const tab = makeTab(world)
      world.client.rpcReplies.push(reply)
      await tab.controller.submit(draft())
      const state = tab.controller.getSnapshot().state
      assert.ok(state.phase === 'blocked' && state.error.kind === kind)
      assert.equal((openRecord(world) as { key: string }).key, KEY1)
      assertSafeWorld(world)
    }
  })
})

describe('idempotency conflict and reconciliation', () => {
  it('conflict with a found sale: shown for review, never retired automatically; continue retires with fresh proof', async () => {
    // record_sale raises the conflict only when the request differs from the
    // sale already recorded under the key, so the current cart is never the
    // one sold here: the owner must review before the key is retired.
    const world = makeWorld()
    const tab = makeTab(world)
    world.client.rpcReplies.push(CONFLICT)
    queueFoundSale(world)
    await tab.controller.submit(draft())
    await settle()
    const snap = tab.controller.getSnapshot()
    assert.ok(snap.state.phase === 'reconcile' && snap.state.existingSale?.id === SALE_ID)
    assert.equal(snap.state.phase === 'reconcile' && snap.state.error, null)
    assert.equal(snap.notice, CHECKOUT_NOTICES.earlierRecorded)
    assert.equal((openRecord(world) as { reconciliation: string }).reconciliation, 'idempotency_conflict')
    assert.deepEqual(world.client.queries.map((q) => [q.table, q.filters]), [
      ['sales', { business_id: BUSINESS, idempotency_key: KEY1 }],
      ['sales', { business_id: BUSINESS, id: SALE_ID }],
      ['sale_items', { business_id: BUSINESS, sale_id: SALE_ID }],
    ])
    assert.ok(world.channels.sent.some((m) => m.event === 'reconciliation_required'))

    // A lookup that now returns a different sale is not proof for the reviewed one.
    world.client.tableReplies.sales.push(ok([saleRow(KEY1, { id: 'c0ffee00-0000-4000-8000-000000000009' })]))
    await tab.controller.continueAfterReconciliation()
    assert.equal((openRecord(world) as { key: string }).key, KEY1)
    assert.equal(phase(tab), 'reconcile')
    assertSafeWorld(world)
  })

  it('conflict whose sale differs: reconcile, explained; no new key until the owner continues', async () => {
    const world = makeWorld()
    const tab = makeTab(world)
    world.client.rpcReplies.push(CONFLICT)
    queueFoundSale(world, KEY1, 5)
    await tab.controller.submit(draft())
    await settle()
    let snap = tab.controller.getSnapshot()
    assert.ok(snap.state.phase === 'reconcile' && snap.state.existingSale?.invoiceNumber === 'INV-000012')
    assert.equal(snap.notice, CHECKOUT_NOTICES.earlierRecorded)
    const record = openRecord(world) as { key: string; reconciliation: string }
    assert.deepEqual([record.key, record.reconciliation], [KEY1, 'idempotency_conflict'])

    // Submitting again does not send or re-key: it re-checks.
    world.client.tableReplies.sales.push(ok([]))
    await tab.controller.submit(editedDraft())
    await settle()
    assert.equal(world.client.rpcCalls.length, 1)
    assert.equal(world.keysIssued, 1)
    assert.equal(phase(tab), 'reconcile')

    // Re-show the sale, then continue explicitly with fresh lookup proof.
    queueFoundSale(world, KEY1, 5)
    await tab.controller.checkStatus()
    snap = tab.controller.getSnapshot()
    assert.ok(snap.state.phase === 'reconcile' && snap.state.existingSale !== null)
    world.client.tableReplies.sales.push(ok([saleRow(KEY1, { total_amount: 250, amount_paid: 250, total_cost: 150 })]))
    await tab.controller.continueAfterReconciliation()
    assert.equal(phase(tab), 'idle')
    assert.equal(openRecord(world), null)

    world.client.rpcReplies.push(rpcSuccess())
    await tab.controller.submit(editedDraft())
    assert.equal(world.client.rpcCalls.at(-1)?.args.p_idempotency_key, KEY2, 'a new key only after the explicit continue')
    assertSafeWorld(world)
  })

  it('lookup finds no row: key kept, still reconciling', async () => {
    const world = makeWorld()
    const tab = makeTab(world)
    world.client.rpcReplies.push(CONFLICT)
    world.client.tableReplies.sales.push(ok([]))
    await tab.controller.submit(draft())
    await settle()
    const snap = tab.controller.getSnapshot()
    assert.ok(snap.state.phase === 'reconcile' && snap.state.existingSale === null)
    assert.equal(snap.notice, CHECKOUT_NOTICES.noRowYet)
    assert.equal((openRecord(world) as { key: string }).key, KEY1)
    await tab.controller.continueAfterReconciliation()
    assert.equal((openRecord(world) as { key: string }).key, KEY1, 'continue needs a reviewed sale')
    assertSafeWorld(world)
  })

  it('lookup fails (RLS error, network, malformed): key kept, still reconciling', async () => {
    for (const reply of [rpcError('42501', 403), new Error('offline'), ok('garbage'), ok([saleRow(), saleRow()])]) {
      const world = makeWorld()
      const tab = makeTab(world)
      world.client.rpcReplies.push(CONFLICT)
      world.client.tableReplies.sales.push(reply)
      await tab.controller.submit(draft())
      await settle()
      const state = tab.controller.getSnapshot().state
      assert.ok(state.phase === 'reconcile' && state.existingSale === null)
      assert.equal((openRecord(world) as { key: string }).key, KEY1)
      assertSafeWorld(world)
    }
  })

  it('found sale whose details cannot be loaded: reconcile, key kept', async () => {
    const world = makeWorld()
    const tab = makeTab(world)
    world.client.rpcReplies.push(CONFLICT)
    world.client.tableReplies.sales.push(ok([saleRow()]), ok([saleRow()]))
    world.client.tableReplies.sale_items.push(rpcError('57014', 500))
    await tab.controller.submit(draft())
    await settle()
    const snap = tab.controller.getSnapshot()
    assert.ok(snap.state.phase === 'reconcile' && snap.state.existingSale?.id === SALE_ID)
    assert.equal(snap.notice, CHECKOUT_NOTICES.detailFailed)
    assert.equal((openRecord(world) as { key: string }).key, KEY1)
    assertSafeWorld(world)
  })

  it('checkStatus after an ambiguous attempt: no row keeps needs_attention; a found matching sale shows the receipt', async () => {
    const world = makeWorld()
    const tab = makeTab(world)
    world.client.rpcReplies.push({ data: null, error: { message: 'boom' }, status: 500 })
    await tab.controller.submit(draft())
    world.client.tableReplies.sales.push(ok([]))
    await tab.controller.checkStatus()
    assert.equal(phase(tab), 'needs_attention')
    assert.equal(tab.controller.getSnapshot().notice, CHECKOUT_NOTICES.noRowYet)
    queueFoundSale(world)
    await tab.controller.checkStatus()
    assert.equal(phase(tab), 'succeeded')
    assert.equal(openRecord(world), null)
    assertSafeWorld(world)
  })
})

describe('missing or corrupt payload', () => {
  it('another tab\'s attempt (no payload here): reconcile, never sent from this tab', async () => {
    const world = makeWorld()
    const a = makeTab(world, 'tab-a')
    world.client.rpcReplies.push(NETWORK)
    await a.controller.submit(draft())
    a.controller.detach()

    const b = makeTab(world, 'tab-b')
    await settle()
    assert.equal(phase(b), 'reconcile')
    assert.equal(b.controller.getSnapshot().notice, CHECKOUT_NOTICES.missingPayload)
    world.client.tableReplies.sales.push(ok([]))
    await b.controller.submit(draft())
    await settle()
    assert.equal(world.client.rpcCalls.length, 1, 'tab B sent nothing')
    assert.equal(phase(b), 'reconcile')
    assert.equal(world.keysIssued, 1)
    await b.controller.retry()
    assert.equal(world.client.rpcCalls.length, 1)
    assertSafeWorld(world)
  })

  it('a corrupted saved payload: reconcile, never sent', async () => {
    const world = makeWorld()
    const tab = makeTab(world)
    world.client.rpcReplies.push(NETWORK)
    await tab.controller.submit(draft())
    const stored = tab.session.map.get(payloadStorageKey(OWNER, BUSINESS))!
    tab.session.map.set(payloadStorageKey(OWNER, BUSINESS), stored.replace('2.000', '9.000'))
    world.client.tableReplies.sales.push(ok([]))
    await tab.controller.retry()
    await settle()
    assert.equal(world.client.rpcCalls.length, 1)
    assert.equal(phase(tab), 'reconcile')
    await tab.controller.submit(draft())
    await settle()
    assert.equal(world.client.rpcCalls.length, 1)
    assert.equal(world.keysIssued, 1)
    assertSafeWorld(world)
  })

  it('a hint from another tab refreshes an idle view', async () => {
    const world = makeWorld()
    const b = makeTab(world, 'tab-b')
    await settle()
    assert.equal(phase(b), 'idle')
    const a = makeTab(world, 'tab-a')
    world.client.rpcReplies.push(NETWORK)
    await a.controller.submit(draft())
    await settle()
    assert.equal(phase(b), 'reconcile', 'tab B re-read the store after the hint')
  })
})

describe('B1: recovery after an abandoned tab (same key)', () => {
  /** Tab A sent an attempt whose result is unknown, then closed (its cart is gone). */
  async function abandoned(): Promise<{ world: World; b: Tab }> {
    const world = makeWorld()
    const a = makeTab(world, 'tab-a')
    world.client.rpcReplies.push(NETWORK)
    await a.controller.submit(draft())
    a.controller.detach()
    const b = makeTab(world, 'tab-b')
    await settle()
    assert.equal(phase(b), 'reconcile')
    assert.equal(b.controller.getSnapshot().notice, CHECKOUT_NOTICES.missingPayload)
    return { world, b }
  }

  it('no committed sale: the current cart is recorded under the SAME key, then retired with proof', async () => {
    const { world, b } = await abandoned()
    world.client.tableReplies.sales.push(ok([]))
    await b.controller.checkStatus()
    assert.equal(phase(b), 'reconcile')
    assert.equal(b.controller.getSnapshot().notice, CHECKOUT_NOTICES.noRowYet)

    world.client.rpcReplies.push(rpcSuccess({ line_count: 2 }))
    await b.controller.continueWithCurrentCart(editedDraft())
    assert.equal(phase(b), 'succeeded')
    assert.equal(world.client.rpcCalls.length, 2)
    const sent = world.client.rpcCalls[1].args
    assert.equal(sent.p_idempotency_key, KEY1, 'same unresolved key')
    assert.deepEqual(sent.p_items, [{ product_id: P1, quantity: '3.000' }, { product_id: P2, quantity: '1.500' }])
    assert.equal(world.keysIssued, 1, 'no replacement key')
    assert.equal(openRecord(world), null, 'retired by the success proof')
    assertSafeWorld(world)
  })

  it('original sale committed with a different cart: conflict goes to review, never a second sale', async () => {
    const { world, b } = await abandoned()
    world.client.rpcReplies.push(CONFLICT)
    queueFoundSale(world, KEY1, 2) // tab A's cart was recorded
    await b.controller.continueWithCurrentCart(editedDraft())
    await settle()
    const snap = b.controller.getSnapshot()
    assert.ok(snap.state.phase === 'reconcile' && snap.state.existingSale?.id === SALE_ID, 'original sale shown for review')
    assert.equal(snap.notice, CHECKOUT_NOTICES.earlierRecorded)
    const record = openRecord(world) as { key: string; reconciliation: string }
    assert.deepEqual([record.key, record.reconciliation], [KEY1, 'idempotency_conflict'], 'key kept, never auto-retired')

    // Neither action sends again while the review is pending.
    await b.controller.continueWithCurrentCart(editedDraft())
    world.client.tableReplies.sales.push(ok([]))
    await b.controller.submit(editedDraft())
    await settle()
    assert.equal(world.client.rpcCalls.length, 2)
    assert.equal(world.keysIssued, 1)
    assertSafeWorld(world)
  })

  it('original sale committed with the same cart: handled as a replay', async () => {
    const { world, b } = await abandoned()
    world.client.rpcReplies.push(rpcSuccess({ replayed: true }))
    await b.controller.continueWithCurrentCart(draft())
    const state = b.controller.getSnapshot().state
    assert.ok(state.phase === 'succeeded' && state.receipt.replayed === true)
    assert.equal(world.client.rpcCalls[1].args.p_idempotency_key, KEY1)
    assert.equal(openRecord(world), null)
    assertSafeWorld(world)
  })

  it('a failed lookup never retires the key; recovery still uses it', async () => {
    for (const reply of [rpcError('42501', 403), new Error('offline'), ok('garbage')]) {
      const { world, b } = await abandoned()
      world.client.tableReplies.sales.push(reply)
      await b.controller.checkStatus()
      assert.equal(phase(b), 'reconcile')
      assert.equal(b.controller.getSnapshot().notice, CHECKOUT_NOTICES.lookupFailed)
      const record = openRecord(world) as { key: string; attemptCount: number }
      assert.deepEqual([record.key, record.attemptCount], [KEY1, 1])
      world.client.rpcReplies.push(NETWORK)
      await b.controller.continueWithCurrentCart(draft())
      assert.equal(world.client.rpcCalls.at(-1)?.args.p_idempotency_key, KEY1)
      assert.equal(phase(b), 'retry_wait', 'still unresolved, same key')
      assert.notEqual(openRecord(world), null)
      assertSafeWorld(world)
    }
  })

  it('not offered without an unresolved checkout; an invalid cart or failed save sends nothing', async () => {
    const world = makeWorld()
    const idle = makeTab(world)
    await settle()
    await idle.controller.continueWithCurrentCart(draft())
    assert.equal(world.client.rpcCalls.length, 0)
    assert.equal(openRecord(world), null, 'no key opened')

    const { world: w2, b } = await abandoned()
    await b.controller.continueWithCurrentCart(draft({ lines: [] }))
    assert.equal(phase(b), 'invalid')
    assert.equal(w2.client.rpcCalls.length, 1)

    const { world: w3, b: b3 } = await abandoned()
    b3.session.failSet = () => true
    await b3.controller.continueWithCurrentCart(draft())
    assert.equal(phase(b3), 'needs_attention')
    assert.equal(b3.controller.getSnapshot().notice, CHECKOUT_NOTICES.storage)
    assert.equal(w3.client.rpcCalls.length, 1, 'payload not saved, so not sent')
    assert.equal((openRecord(w3) as { attemptCount: number }).attemptCount, 1, 'no attempt recorded')
    assertSafeWorld(w3)
  })

  it('a checkout flagged by a conflict is never resent by recovery', async () => {
    const world = makeWorld()
    const tab = makeTab(world)
    world.client.rpcReplies.push(CONFLICT)
    world.client.tableReplies.sales.push(ok([]))
    await tab.controller.submit(draft())
    await settle()
    assert.ok(tab.controller.getSnapshot().state.phase === 'reconcile')
    world.client.tableReplies.sales.push(ok([]))
    await tab.controller.continueWithCurrentCart(editedDraft())
    await settle()
    assert.equal(world.client.rpcCalls.length, 1)
    assert.equal((openRecord(world) as { reconciliation: string }).reconciliation, 'idempotency_conflict')
    assertSafeWorld(world)
  })

  it('rapid recovery clicks send one request', async () => {
    const { world, b } = await abandoned()
    world.client.rpcReplies.push(rpcSuccess())
    const first = b.controller.continueWithCurrentCart(draft())
    const second = b.controller.continueWithCurrentCart(draft())
    const third = b.controller.submit(draft())
    await Promise.all([first, second, third])
    assert.equal(world.client.rpcCalls.length, 2)
    assertSafeWorld(world)
  })
})

describe('B2: a submit that waited for the lock never sends automatically', () => {
  const CONFIRM = { phase: 'confirm_required', reason: 'waited_for_other_tab' }
  const SALE2 = { sale_id: 'c0ffee00-0000-4000-8000-000000000002', invoice_number: 'INV-000013', invoice_seq: 13 }

  /** Holds the business lock from another tab until release() is called. */
  async function holdLock(world: World): Promise<{ release: () => Promise<void> }> {
    const other = makeTab(world, 'tab-holder')
    const gate = deferred<void>()
    const holding = withCheckoutLock(other.env, OWNER, BUSINESS, () => gate.promise)
    await settle()
    return {
      release: async () => {
        gate.resolve()
        await holding
      },
    }
  }

  it('none -> active -> none while waiting (the reproduced race): one sale only', async () => {
    const world = makeWorld()
    const a = makeTab(world, 'tab-a')
    const b = makeTab(world, 'tab-b')
    await settle()
    world.client.rpcReplies.push(rpcSuccess(), rpcSuccess(SALE2))
    // A holds the lock before opening a key; B clicks in that window.
    const pa = a.controller.submit(draft())
    const pb = b.controller.submit(draft())
    await Promise.all([pa, pb])
    await settle()
    assert.equal(phase(a), 'succeeded')
    assert.equal(openRecord(world), null, 'shared record is none again')
    assert.deepEqual(b.controller.getSnapshot().state, CONFIRM)
    assert.equal(b.controller.getSnapshot().notice, CHECKOUT_NOTICES.waitedForOtherTab)
    assert.equal(world.client.rpcCalls.length, 1, 'no second sale')
    assert.equal(world.keysIssued, 1, 'B opened no key')
    assert.equal(b.session.map.size, 0, 'B saved no payload')
    assertSafeWorld(world)
  })

  it('waiting while another tab records and retires a sale: confirmation, then a fresh submit succeeds once', async () => {
    const world = makeWorld()
    const a = makeTab(world, 'tab-a')
    const b = makeTab(world, 'tab-b')
    await settle()
    const reply = deferred<PostgrestResponseLike>()
    world.client.rpcReplies.push(reply.promise)
    const running = a.controller.submit(draft())
    await settle()
    assert.equal(phase(a), 'submitting')
    const queued = b.controller.submit(draft())
    await settle()
    assert.equal(phase(b), 'waiting_for_tab')
    reply.resolve(rpcSuccess())
    await running
    await queued
    await settle()
    assert.equal(phase(a), 'succeeded')
    assert.deepEqual(b.controller.getSnapshot().state, CONFIRM)
    assert.equal(world.client.rpcCalls.length, 1)
    assert.equal(world.keysIssued, 1)

    // Store hints do not clear the confirmation.
    b.controller.prepare(draft())
    await settle()
    assert.equal(phase(b), 'confirm_required')

    // A fresh deliberate submit (double-clicked) records the new sale once.
    world.client.rpcReplies.push(rpcSuccess(SALE2))
    await Promise.all([b.controller.submit(draft()), b.controller.submit(draft())])
    assert.equal(phase(b), 'succeeded')
    assert.equal(world.client.rpcCalls.length, 2)
    assert.equal(world.client.rpcCalls[1].args.p_idempotency_key, KEY2)
    assertSafeWorld(world)
  })

  it('waiting while another tab leaves an unresolved checkout: review, nothing sent', async () => {
    const world = makeWorld()
    const a = makeTab(world, 'tab-a')
    const b = makeTab(world, 'tab-b')
    await settle()
    const reply = deferred<PostgrestResponseLike>()
    world.client.rpcReplies.push(reply.promise)
    const running = a.controller.submit(draft())
    await settle()
    const queued = b.controller.submit(editedDraft())
    await settle()
    assert.equal(phase(b), 'waiting_for_tab')
    world.client.tableReplies.sales.push(ok([]))
    reply.resolve({ data: null, error: { message: 'boom' }, status: 500 })
    await running
    await queued
    await settle()
    assert.equal(world.client.rpcCalls.length, 1)
    assert.equal(phase(b), 'reconcile', 'the unresolved checkout is shown for review')
    const record = openRecord(world) as { key: string; attemptCount: number }
    assert.deepEqual([record.key, record.attemptCount], [KEY1, 1], 'no attempt recorded by B')
    assert.equal(b.session.map.size, 0)
    assertSafeWorld(world)
  })

  it('a wait with no shared-state change still requires confirmation; nothing is keyed, saved, recorded or sent', async () => {
    const world = makeWorld()
    const tab = makeTab(world)
    await settle()
    const lock = await holdLock(world)
    const running = tab.controller.submit(draft())
    await settle()
    assert.equal(phase(tab), 'waiting_for_tab')
    await lock.release()
    await running
    assert.deepEqual(tab.controller.getSnapshot().state, CONFIRM)
    assert.equal(world.client.rpcCalls.length, 0)
    assert.equal(world.keysIssued, 0)
    assert.equal(openRecord(world), null)
    assert.equal(tab.session.map.size, 0)
    assertSafeWorld(world)
  })

  it('with an open key and saved payloads, a waited submit changes neither', async () => {
    const world = makeWorld()
    const tab = makeTab(world)
    world.client.rpcReplies.push(rpcError('22023', 400, { hint: 'insufficient_stock' }))
    await tab.controller.submit(draft())
    assert.equal(phase(tab), 'rejected')
    const recordBefore = world.local.map.get(openKeyStorageKey(OWNER, BUSINESS))
    const payloadsBefore = tab.session.map.get(payloadStorageKey(OWNER, BUSINESS))
    assert.ok(recordBefore !== undefined && payloadsBefore !== undefined)

    const lock = await holdLock(world)
    const running = tab.controller.submit(editedDraft())
    await settle()
    await lock.release()
    await running
    assert.deepEqual(tab.controller.getSnapshot().state, CONFIRM)
    assert.equal(world.local.map.get(openKeyStorageKey(OWNER, BUSINESS)), recordBefore, 'no attempt recorded')
    assert.equal(tab.session.map.get(payloadStorageKey(OWNER, BUSINESS)), payloadsBefore, 'no payload saved')
    assert.equal(world.client.rpcCalls.length, 1)

    // The fresh submit reuses the same open key, as before.
    world.client.rpcReplies.push(rpcSuccess({ line_count: 2 }))
    await tab.controller.submit(editedDraft())
    assert.equal(phase(tab), 'succeeded')
    assert.equal(world.client.rpcCalls[1].args.p_idempotency_key, KEY1)
    assertSafeWorld(world)
  })

  it('double clicks while waiting cannot bypass the confirmation', async () => {
    const world = makeWorld()
    const tab = makeTab(world)
    await settle()
    const lock = await holdLock(world)
    world.client.rpcReplies.push(rpcSuccess())
    const clicks = [tab.controller.submit(draft()), tab.controller.submit(draft()), tab.controller.submit(editedDraft())]
    await settle()
    await lock.release()
    await Promise.all(clicks)
    await settle()
    assert.deepEqual(tab.controller.getSnapshot().state, CONFIRM)
    assert.equal(world.client.rpcCalls.length, 0)
    assert.equal(world.keysIssued, 0)
    assertSafeWorld(world)
  })

  it('a second controller in the same tab that waits also stops for confirmation', async () => {
    const world = makeWorld()
    const first = makeTab(world, 'tab-a')
    await settle()
    const reply = deferred<PostgrestResponseLike>()
    world.client.rpcReplies.push(reply.promise)
    const running = first.controller.submit(draft())
    await settle()
    // Same tab id, its own controller (for example a second mounted hook).
    const second = createCheckoutController({ client: world.client.asClient(), coordination: first.env }, { ownerUserId: OWNER, businessId: BUSINESS })
    second.setScope({ ownerUserId: OWNER, businessId: BUSINESS })
    const queued = second.submit(draft())
    await settle()
    reply.resolve(rpcSuccess())
    await running
    await queued
    await settle()
    assert.deepEqual(second.getSnapshot().state, CONFIRM)
    assert.equal(world.client.rpcCalls.length, 1)
    second.detach()
    assertSafeWorld(world)
  })

  it('a recovery action that waited also stops; the recovery rules are unchanged', async () => {
    const world = makeWorld()
    const a = makeTab(world, 'tab-a')
    world.client.rpcReplies.push(NETWORK)
    await a.controller.submit(draft())
    a.controller.detach()
    const b = makeTab(world, 'tab-b')
    await settle()
    assert.equal(phase(b), 'reconcile')

    const lock = await holdLock(world)
    const running = b.controller.continueWithCurrentCart(editedDraft())
    await settle()
    await lock.release()
    await running
    assert.equal(phase(b), 'reconcile', 'still the unresolved checkout to review')
    assert.equal(b.controller.getSnapshot().notice, CHECKOUT_NOTICES.waitedForOtherTab)
    assert.equal(world.client.rpcCalls.length, 1)
    assert.equal((openRecord(world) as { attemptCount: number }).attemptCount, 1)
    assert.equal(b.session.map.size, 0)

    // A fresh, unhindered recovery action then works under the same key.
    world.client.rpcReplies.push(rpcSuccess({ line_count: 2 }))
    await b.controller.continueWithCurrentCart(editedDraft())
    assert.equal(phase(b), 'succeeded')
    assert.equal(world.client.rpcCalls[1].args.p_idempotency_key, KEY1)
    assertSafeWorld(world)
  })
})

describe('retries that wait for the lock (same key, same saved payload)', () => {
  /** Another tab holds the business lock; `during` runs inside it before release. */
  async function holdLock(world: World, during: (env: CoordinationEnv) => void = () => {}): Promise<{ release: () => Promise<void> }> {
    const other = makeTab(world, 'tab-holder')
    const gate = deferred<void>()
    const holding = withCheckoutLock(other.env, OWNER, BUSINESS, async () => {
      await gate.promise
      during(other.env)
    })
    await settle()
    return {
      release: async () => {
        gate.resolve()
        await holding
        await settle()
      },
    }
  }

  const savedPayloads = (tab: Tab) => tab.session.map.get(payloadStorageKey(OWNER, BUSINESS))

  it('a manual retry that waits resends the exact saved payload under the same key', async () => {
    const world = makeWorld()
    const tab = makeTab(world)
    world.client.rpcReplies.push(NETWORK)
    await tab.controller.submit(draft())
    assert.equal(phase(tab), 'retry_wait')
    const payloadsBefore = savedPayloads(tab)
    assert.ok(payloadsBefore !== undefined)
    assert.equal((JSON.parse(payloadsBefore) as { entries: unknown[] }).entries.length, 1)

    const lock = await holdLock(world)
    world.client.rpcReplies.push(NETWORK)
    const retrying = tab.controller.retry()
    await settle()
    assert.equal(phase(tab), 'waiting_for_tab')
    assert.equal(tab.scheduled[0].cancelled, true, 'the pending automatic retry was cancelled')
    assert.equal(world.client.rpcCalls.length, 1, 'nothing sent while waiting')
    await lock.release()
    await retrying

    assert.equal(world.client.rpcCalls.length, 2)
    assert.equal(JSON.stringify(world.client.rpcCalls[1].args), JSON.stringify(world.client.rpcCalls[0].args), 'byte-identical payload')
    assert.equal(world.client.rpcCalls[1].args.p_idempotency_key, KEY1)
    assert.equal(world.keysIssued, 1, 'no new key')
    assert.equal(savedPayloads(tab), payloadsBefore, 'no new payload saved')
    const record = openRecord(world) as { key: string; attemptCount: number; lastOutcome: string }
    assert.deepEqual([record.key, record.attemptCount, record.lastOutcome], [KEY1, 2, 'no_evidence'])
    assert.equal(phase(tab), 'retry_wait')
    assertSafeWorld(world)
  })

  it('another tab completes and retires the checkout during the wait: nothing is sent, nothing to retry', async () => {
    const world = makeWorld()
    const tab = makeTab(world)
    world.client.rpcReplies.push(NETWORK)
    await tab.controller.submit(draft())
    assert.equal(phase(tab), 'retry_wait')

    // The other tab proves the sale committed under KEY1 and retires the key.
    const found = classifyKeyLookup(ok([saleRow(KEY1)]), { businessId: BUSINESS, idempotencyKey: KEY1 })
    assert.equal(found.reason, 'committed_row_found')
    const lock = await holdLock(world, (env) => {
      const retired = retireCheckoutKey(env.store, OWNER, BUSINESS, KEY1, { type: 'lookup_found', lookup: found })
      assert.equal(retired.ok, true)
    })
    const retrying = tab.controller.retry()
    await settle()
    assert.equal(phase(tab), 'waiting_for_tab')
    await lock.release()
    await retrying

    assert.equal(world.client.rpcCalls.length, 1, 'no RPC from the retry')
    assert.equal(phase(tab), 'idle')
    assert.equal(tab.controller.getSnapshot().notice, CHECKOUT_NOTICES.nothingToRetry)
    assert.equal(openRecord(world), null)
    assert.equal(world.keysIssued, 1, 'no new key')
    assertSafeWorld(world)
  })

  it('automatic retries that wait resend the same payload, and the limit of three still holds', async () => {
    const world = makeWorld()
    const tab = makeTab(world)
    world.client.rpcReplies.push(rpcError('55P03', 500))
    await tab.controller.submit(draft())
    assert.equal(phase(tab), 'retry_wait')
    const payloadsBefore = savedPayloads(tab)

    for (let i = 0; i < AUTO_RETRY_DELAYS_MS.length; i += 1) {
      assert.equal(tab.scheduled.length, i + 1)
      assert.equal(tab.scheduled[i].delayMs, AUTO_RETRY_DELAYS_MS[i])
      const lock = await holdLock(world)
      world.client.rpcReplies.push(rpcError('55P03', 500))
      tab.scheduled[i].run()
      await settle()
      assert.equal(phase(tab), 'waiting_for_tab')
      assert.equal(world.client.rpcCalls.length, i + 1, 'nothing sent while waiting')
      await lock.release()
      assert.equal(world.client.rpcCalls.length, i + 2)
    }

    assert.equal(phase(tab), 'needs_attention')
    assert.equal(tab.scheduled.length, AUTO_RETRY_DELAYS_MS.length, 'no fourth automatic retry')
    assert.equal(world.client.rpcCalls.length, 1 + AUTO_RETRY_DELAYS_MS.length)
    const first = JSON.stringify(world.client.rpcCalls[0].args)
    assert.ok(world.client.rpcCalls.every((c) => JSON.stringify(c.args) === first), 'every resend is byte-identical')
    assert.equal(world.client.rpcCalls[0].args.p_idempotency_key, KEY1)
    assert.equal(world.keysIssued, 1)
    assert.equal(savedPayloads(tab), payloadsBefore, 'no new payload saved')
    assert.equal((openRecord(world) as { attemptCount: number }).attemptCount, 4)
    assertSafeWorld(world)
  })
})

describe('customer-facing state', () => {
  it('never contains raw database text or details', async () => {
    const world = makeWorld()
    const tab = makeTab(world)
    world.client.rpcReplies.push(rpcError('XX000', 500))
    await tab.controller.submit(draft())
    const snap = tab.controller.getSnapshot()
    assert.equal(snap.state.phase, 'blocked')
    const text = JSON.stringify(snap, bigintSafe)
    assert.equal(text.includes('raw database text'), false)
    assert.equal(text.includes('secret details'), false)
    assert.equal(text.includes('diagnostics'), false)
    if (snap.state.phase === 'blocked') {
      assert.deepEqual(Object.keys(snap.state.error).sort(), ['autoRetry', 'evidence', 'hint', 'httpStatus', 'kind', 'message', 'responded', 'sqlstate'])
    }
  })

  it('cross-tab messages carry no cart or customer data', async () => {
    const world = makeWorld()
    const tab = makeTab(world)
    world.client.rpcReplies.push(rpcSuccess({ payment_method: 'credit', payment_status: 'unpaid', amount_paid: 0 }))
    await tab.controller.submit(draft({ paymentMethod: 'credit', customerName: 'Ramesh', customerPhone: '9876543210', note: 'call first' }))
    const text = JSON.stringify(world.channels.sent)
    for (const secret of ['Ramesh', '9876543210', 'call first', P1, KEY1, '2.000']) assert.equal(text.includes(secret), false)
  })
})

describe('payloadMatchesSale', () => {
  const sale = {
    id: SALE_ID,
    businessId: BUSINESS,
    invoiceSeq: 12,
    invoiceNumber: 'INV-000012',
    idempotencyKey: KEY1,
    paymentMethod: 'cash' as const,
    paymentStatus: 'paid' as const,
    totalPaise: 10000n,
    amountPaidPaise: 10000n,
    totalCostPaise: 6000n,
    lineCount: 1,
    customerName: null,
    customerPhone: null,
    note: null,
    createdBy: OWNER,
    createdAt: '2026-12-18T10:00:01Z',
  }
  const item = {
    id: 'd0000000-0000-4000-8000-000000000001',
    saleId: SALE_ID,
    lineNumber: 1,
    productId: P1,
    skuSnapshot: 'SKU-1',
    productNameSnapshot: 'Rice',
    unitLabelSnapshot: 'pc',
    quantityMilli: 2000n,
    unitPricePaise: 5000n,
    unitCostPaise: 3000n,
    lineTotalPaise: 10000n,
    lineCostPaise: 6000n,
  }
  const payload: RecordSalePayload = {
    p_business_id: BUSINESS,
    p_idempotency_key: KEY1,
    p_payment_method: 'cash',
    p_items: [{ product_id: P1, quantity: '2.000' }],
    p_customer_name: null,
    p_customer_phone: null,
    p_note: null,
  }
  it('matches identical content', () => assert.equal(payloadMatchesSale(payload, sale, [item]), true))
  it('differs on quantity, product, method, customer, key or line count', () => {
    assert.equal(payloadMatchesSale({ ...payload, p_items: [{ product_id: P1, quantity: '2.001' }] }, sale, [item]), false)
    assert.equal(payloadMatchesSale({ ...payload, p_items: [{ product_id: P2, quantity: '2.000' }] }, sale, [item]), false)
    assert.equal(payloadMatchesSale({ ...payload, p_payment_method: 'upi' }, sale, [item]), false)
    assert.equal(payloadMatchesSale({ ...payload, p_customer_name: 'A' }, sale, [item]), false)
    assert.equal(payloadMatchesSale({ ...payload, p_idempotency_key: KEY2 }, sale, [item]), false)
    assert.equal(payloadMatchesSale(payload, sale, [item, { ...item, lineNumber: 2, productId: P2 }]), false)
  })
})

describe('useCheckout (React)', () => {
  it('renders with the controller snapshot and exposes the actions', () => {
    const world = makeWorld()
    let seen: UseCheckoutResult | null = null
    const deps: CheckoutDeps = { client: world.client.asClient(), coordination: makeTab(world).env }
    function Probe(props: { businessId: string | null }) {
      seen = useCheckout({ ownerUserId: OWNER, businessId: props.businessId }, deps)
      return null
    }
    renderToString(createElement(Probe, { businessId: BUSINESS }))
    assert.ok(seen !== null)
    const result = seen as UseCheckoutResult
    assert.deepEqual(result.state, { phase: 'idle' })
    assert.equal(result.busy, false)
    for (const action of ['prepare', 'submit', 'retry', 'checkStatus', 'continueAfterReconciliation', 'continueWithCurrentCart', 'dismissReceipt', 'cancelWaiting'] as const) {
      assert.equal(typeof result[action], 'function')
    }
    renderToString(createElement(Probe, { businessId: null }))
    assert.deepEqual((seen as UseCheckoutResult).state, { phase: 'unavailable', reason: 'no_business' })
    assert.equal(world.locks.requests, 0, 'rendering requests no lock')
    assert.equal(world.client.rpcCalls.length, 0)
  })
})

it('reads only through the store helpers (sanity)', () => {
  const world = makeWorld()
  const tab = makeTab(world)
  assert.deepEqual(readOpenCheckout(tab.env.store, OWNER, BUSINESS), { ok: true, value: { status: 'none' } })
})
