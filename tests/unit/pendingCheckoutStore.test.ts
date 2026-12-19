// Unit tests for src/utils/pendingCheckoutStore.ts.
// Run with Node's built-in test runner (no extra dependencies):
//   node --test tests/unit/

import assert from 'node:assert/strict'
import { beforeEach, describe, it } from 'node:test'
import type { RecordSalePayload } from '../../src/types/sales.ts'
import {
  browserCheckoutStorageEnv,
  markReconciliationRequired,
  openKeyStorageKey,
  openOrGetCheckoutKey,
  payloadStorageKey,
  readCurrentCheckoutPayload,
  readOpenCheckout,
  recordAttemptOutcome,
  recordAttemptStarted,
  retireCheckoutKey,
  saveCheckoutPayload,
  saveRecoveryPayload,
  webCryptoSha256,
  type CheckoutStorageEnv,
  type KeyRetirementProof,
  type StorageLike,
  type StoreResult,
  type StoredOpenCheckoutRecord,
} from '../../src/utils/pendingCheckoutStore.ts'
import { classifyKeyLookup, classifyRecordSaleResponse, type RecordSaleOutcome } from '../../src/utils/saleErrors.ts'

const OWNER = '0e0e0e0e-0000-4000-8000-000000000001'
const OTHER_OWNER = '0e0e0e0e-0000-4000-8000-000000000002'
const BUSINESS = 'b0b0b0b0-0000-4000-8000-000000000001'
const OTHER_BUSINESS = 'b0b0b0b0-0000-4000-8000-000000000002'
const P1 = '11111111-1111-4111-8111-111111111111'
const P2 = '22222222-2222-4222-8222-222222222222'
const SALE_ID = 'c0ffee00-0000-4000-8000-000000000001'
/** A well-formed digest that names no saved payload. */
const OTHER_DIGEST = '0'.repeat(64)

// ---------------------------------------------------------------------------
// Fakes
// ---------------------------------------------------------------------------

class FakeStorage implements StorageLike {
  readonly map = new Map<string, string>()
  failGet = false
  failSet = false
  failRemove = false
  ignoreSet = false
  getItem(key: string): string | null {
    if (this.failGet) throw new Error('SecurityError')
    return this.map.get(key) ?? null
  }
  setItem(key: string, value: string): void {
    if (this.failSet) throw new Error('QuotaExceededError')
    if (!this.ignoreSet) this.map.set(key, value)
  }
  removeItem(key: string): void {
    if (this.failRemove) throw new Error('SecurityError')
    this.map.delete(key)
  }
}

/** Storage that throws a quota error once its contents would exceed a limit. */
class QuotaStorage extends FakeStorage {
  limit = Number.POSITIVE_INFINITY
  setItem(key: string, value: string): void {
    let size = value.length
    for (const [k, v] of this.map) if (k !== key) size += v.length
    if (size > this.limit) {
      const error = new Error('The quota has been exceeded.')
      error.name = 'QuotaExceededError'
      throw error
    }
    super.setItem(key, value)
  }
}

interface TestEnv extends CheckoutStorageEnv {
  readonly localFake: FakeStorage
  readonly sessionFake: FakeStorage
  keysIssued: number
  clock: string
}

let keyCounter = 0
function makeEnv(local = new FakeStorage(), session = new FakeStorage()): TestEnv {
  const env: TestEnv = {
    localFake: local,
    sessionFake: session,
    local,
    session,
    keysIssued: 0,
    clock: '2026-12-18T10:00:00.000Z',
    now: () => env.clock,
    sha256Hex: webCryptoSha256(),
    newKey: () => {
      env.keysIssued += 1
      keyCounter += 1
      return `cccccccc-0000-4000-8000-${keyCounter.toString(16).padStart(12, '0')}`
    },
  }
  return env
}

/** A second tab: same localStorage, its own sessionStorage. */
function otherTab(env: TestEnv): TestEnv {
  return makeEnv(env.localFake, new FakeStorage())
}

function value<T>(result: StoreResult<T>): T {
  if (!result.ok) assert.fail(`expected ok, got ${result.reason}: ${result.detail}`)
  return result.value
}

function reason<T>(result: StoreResult<T>): string {
  assert.equal(result.ok, false, 'expected a failure')
  return result.ok ? '' : result.reason
}

function openKey(env: TestEnv, owner = OWNER, business = BUSINESS): StoredOpenCheckoutRecord {
  return value(openOrGetCheckoutKey(env, owner, business)).record
}

function payload(key: string, overrides: Partial<RecordSalePayload> = {}): RecordSalePayload {
  return {
    p_business_id: BUSINESS,
    p_idempotency_key: key,
    p_payment_method: 'credit',
    p_items: [{ product_id: P1, quantity: '2.500' }],
    p_customer_name: 'Ramesh Kumar',
    p_customer_phone: '+919876543210',
    p_note: 'Deliver after 5pm',
    ...overrides,
  }
}

/** Saves a payload and records the attempt, as the hook will before sending. */
async function sendAttempt(env: TestEnv, key: string, body = payload(key)): Promise<void> {
  const entry = value(await saveCheckoutPayload(env, OWNER, BUSINESS, body))
  const started = value(await recordAttemptStarted(env, OWNER, BUSINESS, key, entry.sha256))
  assert.equal(started.payload.payloadJson, JSON.stringify(body), 'the verified payload is the one to send')
}

function storedRecord(env: TestEnv): Record<string, unknown> | null {
  const raw = env.localFake.map.get(openKeyStorageKey(OWNER, BUSINESS))
  return raw === undefined ? null : (JSON.parse(raw) as Record<string, unknown>)
}

function successOutcome(): RecordSaleOutcome {
  return classifyRecordSaleResponse({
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
}

function failureOutcome(code: string, hint: string | null = null, status = 400): RecordSaleOutcome {
  return classifyRecordSaleResponse({ data: null, error: { code, hint, message: 'raw' }, status })
}

beforeEach(() => {
  keyCounter = 0
})

// ---------------------------------------------------------------------------

describe('open key creation and reuse', () => {
  it('creates a key once and reuses it on every later call', async () => {
    const env = makeEnv()
    const first = value(openOrGetCheckoutKey(env, OWNER, BUSINESS))
    assert.equal(first.created, true)
    for (let i = 0; i < 5; i += 1) {
      const again = value(openOrGetCheckoutKey(env, OWNER, BUSINESS))
      assert.equal(again.created, false)
      assert.equal(again.record.key, first.record.key)
    }
    assert.equal(env.keysIssued, 1)
  })

  it('another tab sees and reuses the same key', async () => {
    const env = makeEnv()
    const key = openKey(env).key
    const tab2 = otherTab(env)
    assert.equal(openKey(tab2).key, key)
    assert.equal(tab2.keysIssued, 0)
  })

  it('the key survives rejections, failures and edited carts', async () => {
    const env = makeEnv()
    const key = openKey(env).key
    await sendAttempt(env, key)
    value(recordAttemptOutcome(env, OWNER, BUSINESS, key, 'rejected'))
    await sendAttempt(env, key, payload(key, { p_items: [{ product_id: P2, quantity: '1.000' }] }))
    value(recordAttemptOutcome(env, OWNER, BUSINESS, key, 'no_evidence'))
    await sendAttempt(env, key)
    value(recordAttemptOutcome(env, OWNER, BUSINESS, key, 'blocked'))
    const record = value(openOrGetCheckoutKey(env, OWNER, BUSINESS)).record
    assert.equal(record.key, key)
    assert.equal(record.attemptCount, 3)
    assert.equal(record.lastOutcome, 'blocked')
    assert.equal(env.keysIssued, 1)
  })

  it('ids are stored lower-case and upper-case arguments find the same record', async () => {
    const env = makeEnv()
    const key = openKey(env, OWNER.toUpperCase(), BUSINESS.toUpperCase()).key
    assert.equal(openKey(env).key, key)
    assert.ok(env.localFake.map.has(openKeyStorageKey(OWNER, BUSINESS)))
  })

  it('rejects non-UUID owner or business ids without touching storage', async () => {
    const env = makeEnv()
    assert.equal(reason(openOrGetCheckoutKey(env, 'me', BUSINESS)), 'invalid_argument')
    assert.equal(reason(openOrGetCheckoutKey(env, OWNER, '')), 'invalid_argument')
    assert.equal(env.localFake.map.size, 0)
  })

  it('fails if key generation throws or returns a non-UUID', async () => {
    const env = makeEnv()
    const throwing = { ...env, newKey: () => { throw new Error('no crypto') } }
    assert.equal(reason(openOrGetCheckoutKey(throwing, OWNER, BUSINESS)), 'key_generation_failed')
    const bad = { ...env, newKey: () => 'not-a-uuid' }
    assert.equal(reason(openOrGetCheckoutKey(bad, OWNER, BUSINESS)), 'key_generation_failed')
    assert.equal(env.localFake.map.size, 0)
  })
})

describe('business and owner isolation', () => {
  it('each business has its own key', async () => {
    const env = makeEnv()
    const a = openKey(env, OWNER, BUSINESS).key
    const b = openKey(env, OWNER, OTHER_BUSINESS).key
    assert.notEqual(a, b)
    assert.equal(openKey(env, OWNER, BUSINESS).key, a)
  })

  it('each owner has their own key for the same business', async () => {
    const env = makeEnv()
    assert.notEqual(openKey(env, OWNER).key, openKey(env, OTHER_OWNER).key)
  })

  it('a record whose contents name another owner fails closed', async () => {
    const env = makeEnv()
    openKey(env)
    const record = storedRecord(env)!
    env.localFake.map.set(openKeyStorageKey(OWNER, BUSINESS), JSON.stringify({ ...record, ownerUserId: OTHER_OWNER }))
    assert.equal(reason(readOpenCheckout(env, OWNER, BUSINESS)), 'record_mismatch')
    assert.equal(reason(openOrGetCheckoutKey(env, OWNER, BUSINESS)), 'record_mismatch')
    assert.equal(env.keysIssued, 1, 'no replacement key')
  })

  it('a record whose contents name another business fails closed', async () => {
    const env = makeEnv()
    openKey(env)
    const record = storedRecord(env)!
    env.localFake.map.set(openKeyStorageKey(OWNER, BUSINESS), JSON.stringify({ ...record, businessId: OTHER_BUSINESS }))
    assert.equal(reason(openOrGetCheckoutKey(env, OWNER, BUSINESS)), 'record_mismatch')
    assert.equal(env.keysIssued, 1)
  })

  it('a payload for another business is refused', async () => {
    const env = makeEnv()
    const key = openKey(env).key
    assert.equal(
      reason(await saveCheckoutPayload(env, OWNER, BUSINESS, payload(key, { p_business_id: OTHER_BUSINESS }))),
      'payload_mismatch',
    )
  })

  it('a payload under a different key is refused', async () => {
    const env = makeEnv()
    openKey(env)
    assert.equal(
      reason(await saveCheckoutPayload(env, OWNER, BUSINESS, payload('dddddddd-0000-4000-8000-000000000001'))),
      'payload_mismatch',
    )
  })
})

describe('customer data stays out of localStorage', () => {
  it('localStorage holds only the approved metadata fields', async () => {
    const env = makeEnv()
    const key = openKey(env).key
    await sendAttempt(env, key)
    value(markReconciliationRequired(env, OWNER, BUSINESS, key, 'idempotency_conflict'))

    assert.equal(env.localFake.map.size, 1)
    const [storageKey, text] = [...env.localFake.map.entries()][0]
    assert.equal(storageKey, `ri:pos:open-key:v2:${OWNER}:${BUSINESS}`)
    assert.deepEqual(Object.keys(JSON.parse(text)).sort(), [
      'attemptCount',
      'businessId',
      'createdAt',
      'key',
      'lastAttemptAt',
      'lastOutcome',
      'ownerUserId',
      'reconciliation',
      'version',
    ])
    for (const secret of ['Ramesh', '9876543210', 'Deliver', P1, '2.500', 'credit', 'p_items', 'token']) {
      assert.equal(text.includes(secret), false, `localStorage must not contain ${secret}`)
    }
  })

  it('the exact payload JSON is kept in sessionStorage', async () => {
    const env = makeEnv()
    const key = openKey(env).key
    const body = payload(key)
    await sendAttempt(env, key, body)
    const read = value(await readCurrentCheckoutPayload(env, OWNER, BUSINESS))
    assert.equal(read.status, 'ready')
    if (read.status === 'ready') {
      assert.equal(read.current.payloadJson, JSON.stringify(body))
      assert.deepEqual(read.current.payload, body)
    }
    assert.ok(env.sessionFake.map.get(payloadStorageKey(OWNER, BUSINESS))?.includes('Ramesh Kumar'))
  })

  it('identical payloads are stored once; edited carts are all kept in order', async () => {
    const env = makeEnv()
    const key = openKey(env).key
    const a = payload(key)
    const b = payload(key, { p_items: [{ product_id: P2, quantity: '1.000' }] })
    await sendAttempt(env, key, a)
    await sendAttempt(env, key, a)
    await sendAttempt(env, key, b)
    const read = value(await readCurrentCheckoutPayload(env, OWNER, BUSINESS))
    assert.equal(read.status, 'ready')
    if (read.status === 'ready') {
      assert.equal(read.history.length, 2)
      assert.deepEqual(read.current.payload, b)
      assert.deepEqual(read.history[0].payload, a)
    }
  })

  it('more than 20 different carts with attempts: every payload is kept, in order', async () => {
    const env = makeEnv()
    const key = openKey(env).key
    const sent: string[] = []
    for (let i = 1; i <= 25; i += 1) {
      const body = payload(key, { p_items: [{ product_id: P1, quantity: `${i}.000` }] })
      await sendAttempt(env, key, body)
      sent.push(JSON.stringify(body))
    }
    const read = value(await readCurrentCheckoutPayload(env, OWNER, BUSINESS))
    assert.equal(read.status, 'ready')
    if (read.status === 'ready') {
      assert.deepEqual(read.history.map((entry) => entry.payloadJson), sent)
      assert.equal(read.current.payloadJson, sent[24])
    }
    const record = value(readOpenCheckout(env, OWNER, BUSINESS))
    assert.equal(record.status === 'open' && record.record.attemptCount, 25)
    assert.equal(openKey(env).key, key)
  })

  it('malformed payload contents are refused', async () => {
    const env = makeEnv()
    const key = openKey(env).key
    const bad: RecordSalePayload[] = [
      payload(key, { p_items: [] }),
      payload(key, { p_items: [{ product_id: P1, quantity: '2.5' }] }),
      payload(key, { p_items: [{ product_id: 'ABCDEFAB-CDEF-4ABC-8DEF-ABCDEFABCDEF', quantity: '1.000' }] }),
      payload(key, { p_payment_method: 'cheque' as never }),
      { ...payload(key), extra: 'x' } as RecordSalePayload,
    ]
    for (const body of bad) {
      assert.equal(reason(await saveCheckoutPayload(env, OWNER, BUSINESS, body)), 'payload_mismatch')
    }
  })
})

describe('missing or corrupt payload in this tab', () => {
  it('a key with no attempts and no payload can be used to build a cart', async () => {
    const env = makeEnv()
    openKey(env)
    const read = value(await readCurrentCheckoutPayload(otherTab(env), OWNER, BUSINESS))
    assert.equal(read.status, 'no_attempts')
  })

  it('another tab with an attempted key but no payload must reconcile, and cannot send', async () => {
    const env = makeEnv()
    const key = openKey(env).key
    await sendAttempt(env, key)
    const tab2 = otherTab(env)
    const read = value(await readCurrentCheckoutPayload(tab2, OWNER, BUSINESS))
    assert.equal(read.status, 'needs_reconciliation')
    if (read.status === 'needs_reconciliation') assert.equal(read.reason, 'missing_payload')
    assert.equal(reason(await saveCheckoutPayload(tab2, OWNER, BUSINESS, payload(key))), 'reconciliation_required')
    assert.equal(reason(await recordAttemptStarted(tab2, OWNER, BUSINESS, key, OTHER_DIGEST)), 'reconciliation_required')
    assert.equal(openKey(tab2).key, key, 'no new key')
    assert.equal(tab2.keysIssued, 0)
  })

  it('a corrupt payload file is reported, never rebuilt or deleted', async () => {
    const env = makeEnv()
    const key = openKey(env).key
    await sendAttempt(env, key)
    const storageKey = payloadStorageKey(OWNER, BUSINESS)
    for (const corrupt of ['{', '[]', '{"version":2}', JSON.stringify({ version: 2, ownerUserId: OWNER, businessId: BUSINESS, key, entries: [{ payloadJson: '{', savedAt: '2026-12-18T10:00:00.000Z' }] })]) {
      env.sessionFake.map.set(storageKey, corrupt)
      const read = value(await readCurrentCheckoutPayload(env, OWNER, BUSINESS))
      assert.equal(read.status, 'needs_reconciliation')
      if (read.status === 'needs_reconciliation') assert.equal(read.reason, 'payload_corrupt')
      assert.equal(reason(await saveCheckoutPayload(env, OWNER, BUSINESS, payload(key))), 'integrity_failed')
      assert.equal(reason(await recordAttemptStarted(env, OWNER, BUSINESS, key, OTHER_DIGEST)), 'integrity_failed')
      assert.equal(env.sessionFake.map.get(storageKey), corrupt, 'left untouched')
    }
    assert.equal(openKey(env).key, key)
  })

  it('a leftover payload file for a retired key does not block a new key', async () => {
    const env = makeEnv()
    const oldKey = openKey(env).key
    await sendAttempt(env, oldKey)
    const tab2 = otherTab(env)
    // Simulate the key being retired elsewhere while this tab keeps its file.
    value(retireCheckoutKey(tab2, OWNER, BUSINESS, oldKey, { type: 'success', outcome: successOutcome() }))
    assert.ok(env.sessionFake.map.has(payloadStorageKey(OWNER, BUSINESS)))
    const newKey = openKey(env).key
    assert.notEqual(newKey, oldKey)
    assert.equal(value(await readCurrentCheckoutPayload(env, OWNER, BUSINESS)).status, 'no_attempts')
    await sendAttempt(env, newKey, payload(newKey))
  })

  it('an attempt cannot start before its payload is saved in this tab', async () => {
    const env = makeEnv()
    const key = openKey(env).key
    assert.equal(reason(await recordAttemptStarted(env, OWNER, BUSINESS, key, OTHER_DIGEST)), 'reconciliation_required')
  })
})

describe('malformed metadata fails closed', () => {
  const corruptions: Array<[string, (r: Record<string, unknown>) => unknown]> = [
    ['not JSON', () => '{not json'],
    ['array', () => []],
    ['wrong version', (r) => ({ ...r, version: 1 })],
    ['extra field', (r) => ({ ...r, customerName: 'Ramesh' })],
    ['missing field', (r) => { const copy = { ...r }; delete copy.attemptCount; return copy }],
    ['key not a UUID', (r) => ({ ...r, key: 'abc' })],
    ['upper-case key', (r) => ({ ...r, key: String(r.key).toUpperCase() })],
    ['negative attemptCount', (r) => ({ ...r, attemptCount: -1 })],
    ['fractional attemptCount', (r) => ({ ...r, attemptCount: 1.5 })],
    ['bad createdAt', (r) => ({ ...r, createdAt: 'yesterday' })],
    ['unknown outcome', (r) => ({ ...r, attemptCount: 1, lastAttemptAt: '2026-12-18T10:00:00.000Z', lastOutcome: 'done' })],
    ['unknown reconciliation', (r) => ({ ...r, reconciliation: 'ignore' })],
    ['attempts without timestamp', (r) => ({ ...r, attemptCount: 2 })],
  ]
  for (const [label, corrupt] of corruptions) {
    it(label, async () => {
      const env = makeEnv()
      openKey(env)
      const storageKey = openKeyStorageKey(OWNER, BUSINESS)
      const replaced = corrupt(storedRecord(env)!)
      const text = typeof replaced === 'string' ? replaced : JSON.stringify(replaced)
      env.localFake.map.set(storageKey, text)

      assert.equal(reason(readOpenCheckout(env, OWNER, BUSINESS)), 'malformed_record')
      assert.equal(reason(openOrGetCheckoutKey(env, OWNER, BUSINESS)), 'malformed_record')
      assert.equal(reason(await readCurrentCheckoutPayload(env, OWNER, BUSINESS)), 'malformed_record')
      assert.equal(env.keysIssued, 1, 'no replacement key')
      assert.equal(env.localFake.map.get(storageKey), text, 'record left untouched')
    })
  }
})

describe('storage unavailable or throwing', () => {
  it('no localStorage: no key is issued', async () => {
    const env = { ...makeEnv(), local: null }
    assert.equal(reason(openOrGetCheckoutKey(env, OWNER, BUSINESS)), 'storage_unavailable')
    assert.equal(reason(readOpenCheckout(env, OWNER, BUSINESS)), 'storage_unavailable')
  })

  it('localStorage read throws: fails closed, no new key', async () => {
    const env = makeEnv()
    openKey(env)
    env.localFake.failGet = true
    assert.equal(reason(openOrGetCheckoutKey(env, OWNER, BUSINESS)), 'storage_error')
    assert.equal(env.keysIssued, 1)
  })

  it('localStorage write throws or is not kept: key creation fails', async () => {
    const env = makeEnv()
    env.localFake.failSet = true
    assert.equal(reason(openOrGetCheckoutKey(env, OWNER, BUSINESS)), 'storage_error')
    env.localFake.failSet = false
    env.localFake.ignoreSet = true
    assert.equal(reason(openOrGetCheckoutKey(env, OWNER, BUSINESS)), 'storage_error')
  })

  it('no sessionStorage: payloads cannot be saved, so nothing can be sent', async () => {
    const env = { ...makeEnv(), session: null }
    const key = openKey(env as TestEnv).key
    assert.equal(reason(await saveCheckoutPayload(env, OWNER, BUSINESS, payload(key))), 'storage_unavailable')
    assert.equal(reason(await recordAttemptStarted(env, OWNER, BUSINESS, key, OTHER_DIGEST)), 'storage_unavailable')
  })

  it('sessionStorage write throws: payload save fails and the key stays', async () => {
    const env = makeEnv()
    const key = openKey(env).key
    env.sessionFake.failSet = true
    assert.equal(reason(await saveCheckoutPayload(env, OWNER, BUSINESS, payload(key))), 'storage_error')
    assert.equal(openKey(env).key, key)
  })

  it('a clock failure stops attempt recording without changing the record', async () => {
    const env = makeEnv()
    const key = openKey(env).key
    const entry = value(await saveCheckoutPayload(env, OWNER, BUSINESS, payload(key)))
    const before = env.localFake.map.get(openKeyStorageKey(OWNER, BUSINESS))
    const broken = { ...env, now: () => 'not a time' }
    assert.equal(reason(await recordAttemptStarted(broken, OWNER, BUSINESS, key, entry.sha256)), 'storage_error')
    assert.equal(env.localFake.map.get(openKeyStorageKey(OWNER, BUSINESS)), before)
  })

  it('browser environment without window has no storage (hashing still available)', async () => {
    const env = browserCheckoutStorageEnv()
    assert.equal(env.local, null)
    assert.equal(env.session, null)
    assert.equal(typeof env.sha256Hex, 'function')
    assert.equal(reason(openOrGetCheckoutKey(env, OWNER, BUSINESS)), 'storage_unavailable')
  })
})

describe('no automatic expiry', () => {
  it('a key years old is still returned and reused', async () => {
    const env = makeEnv()
    env.clock = '2020-01-01T00:00:00.000Z'
    const key = openKey(env).key
    await sendAttempt(env, key)
    env.clock = '2031-06-30T23:59:59.999Z'
    const record = value(openOrGetCheckoutKey(env, OWNER, BUSINESS)).record
    assert.equal(record.key, key)
    assert.equal(record.createdAt, '2020-01-01T00:00:00.000Z')
    assert.equal(value(await readCurrentCheckoutPayload(env, OWNER, BUSINESS)).status, 'ready')
  })

  it('an attempt left in flight is never cleared by time', async () => {
    const env = makeEnv()
    const key = openKey(env).key
    await sendAttempt(env, key)
    env.clock = '2030-01-01T00:00:00.000Z'
    const record = value(readOpenCheckout(env, OWNER, BUSINESS))
    assert.equal(record.status, 'open')
    if (record.status === 'open') assert.equal(record.record.lastOutcome, 'in_flight')
  })
})

describe('attempt metadata and reconciliation flag', () => {
  it('counts attempts and records the last outcome and time', async () => {
    const env = makeEnv()
    const key = openKey(env).key
    env.clock = '2026-12-18T10:05:00.000Z'
    await sendAttempt(env, key)
    let record = value(recordAttemptOutcome(env, OWNER, BUSINESS, key, 'no_evidence'))
    assert.equal(record.attemptCount, 1)
    assert.equal(record.lastAttemptAt, '2026-12-18T10:05:00.000Z')
    assert.equal(record.lastOutcome, 'no_evidence')
    await sendAttempt(env, key)
    record = value(recordAttemptOutcome(env, OWNER, BUSINESS, key, 'rejected'))
    assert.equal(record.attemptCount, 2)
  })

  it('refuses outcome updates for the wrong key or before any attempt', async () => {
    const env = makeEnv()
    const key = openKey(env).key
    assert.equal(reason(recordAttemptOutcome(env, OWNER, BUSINESS, key, 'rejected')), 'invalid_argument')
    await sendAttempt(env, key)
    assert.equal(
      reason(recordAttemptOutcome(env, OWNER, BUSINESS, 'dddddddd-0000-4000-8000-000000000001', 'rejected')),
      'key_mismatch',
    )
    assert.equal(reason(recordAttemptOutcome(env, OWNER, BUSINESS, key, 'in_flight' as never)), 'invalid_argument')
  })

  it('reconciliation blocks further attempts and keeps the key', async () => {
    const env = makeEnv()
    const key = openKey(env).key
    await sendAttempt(env, key)
    value(markReconciliationRequired(env, OWNER, BUSINESS, key, 'idempotency_conflict'))
    assert.equal(reason(await saveCheckoutPayload(env, OWNER, BUSINESS, payload(key))), 'reconciliation_required')
    assert.equal(reason(await recordAttemptStarted(env, OWNER, BUSINESS, key, OTHER_DIGEST)), 'reconciliation_required')
    const read = value(await readCurrentCheckoutPayload(env, OWNER, BUSINESS))
    assert.equal(read.status, 'needs_reconciliation')
    if (read.status === 'needs_reconciliation') assert.equal(read.reason, 'idempotency_conflict')
    assert.equal(openKey(env).key, key)
    assert.equal(env.keysIssued, 1)
  })

  it('cannot mark a key that is not the open one', async () => {
    const env = makeEnv()
    openKey(env)
    assert.equal(
      reason(markReconciliationRequired(env, OWNER, BUSINESS, 'dddddddd-0000-4000-8000-000000000001', 'idempotency_conflict')),
      'key_mismatch',
    )
  })
})

describe('retirement only with proof', () => {
  async function setup(): Promise<{ env: TestEnv; key: string }> {
    const env = makeEnv()
    const key = openKey(env).key
    await sendAttempt(env, key)
    return { env, key }
  }

  it('ordinary failures never delete the open key', async () => {
    const { env, key } = await setup()
    const failures: RecordSaleOutcome[] = [
      failureOutcome('22023'),
      failureOutcome('22023', 'insufficient_stock'),
      failureOutcome('22023', 'product_inactive'),
      failureOutcome('23503'),
      failureOutcome('22003'),
      failureOutcome('42501', null, 403),
      failureOutcome('55P03'),
      failureOutcome('40001'),
      failureOutcome('57014'),
      failureOutcome('23505'),
      failureOutcome('XX000'),
      failureOutcome('PGRST202', null, 404),
      failureOutcome('42883'),
      failureOutcome('PGRST301', null, 401),
      classifyRecordSaleResponse({ data: null, error: { message: 'TypeError: Failed to fetch' }, status: 0 }),
      classifyRecordSaleResponse({ data: null, error: { message: '<html>' }, status: 504 }),
      classifyRecordSaleResponse({ data: null, error: { message: 'garbled' }, status: 200 }),
      classifyRecordSaleResponse({ data: { sale_id: SALE_ID }, error: null, status: 200 }),
    ]
    for (const outcome of failures) {
      const result = retireCheckoutKey(env, OWNER, BUSINESS, key, { type: 'success', outcome })
      assert.equal(reason(result), 'proof_rejected')
    }
    // A conflict error presented as a "success" is also refused.
    assert.equal(
      reason(retireCheckoutKey(env, OWNER, BUSINESS, key, { type: 'success', outcome: failureOutcome('22023', 'idempotency_key_conflict') })),
      'proof_rejected',
    )
    assert.equal(openKey(env).key, key)
    assert.equal(value(await readCurrentCheckoutPayload(env, OWNER, BUSINESS)).status, 'ready')
  })

  it('a lookup with no row, a failed lookup or a mismatched row never retires the key', async () => {
    const { env, key } = await setup()
    const expected = { businessId: BUSINESS, idempotencyKey: key }
    const lookups = [
      classifyKeyLookup({ data: [], error: null, status: 200 }, expected),
      classifyKeyLookup({ data: null, error: null, status: 200 }, expected),
      classifyKeyLookup({ data: null, error: { code: '42501', message: 'x' }, status: 403 }, expected),
      classifyKeyLookup({ data: 'x', error: null, status: 200 }, expected),
      classifyKeyLookup(
        { data: [{ id: SALE_ID, business_id: BUSINESS, idempotency_key: 'dddddddd-0000-4000-8000-000000000001' }], error: null, status: 200 },
        expected,
      ),
    ]
    for (const lookup of lookups) {
      assert.equal(reason(retireCheckoutKey(env, OWNER, BUSINESS, key, { type: 'lookup_found', lookup })), 'proof_rejected')
    }
    assert.equal(openKey(env).key, key)
  })

  it('a hand-made lookup claiming a row for another key is refused', async () => {
    const { env, key } = await setup()
    const forged: KeyRetirementProof = {
      type: 'lookup_found',
      lookup: {
        keyEffect: 'retire_after_reconcile',
        reason: 'committed_row_found',
        row: { id: SALE_ID, business_id: BUSINESS, idempotency_key: 'dddddddd-0000-4000-8000-000000000001' },
      },
    }
    assert.equal(reason(retireCheckoutKey(env, OWNER, BUSINESS, key, forged)), 'proof_rejected')
    assert.equal(openKey(env).key, key)
  })

  it('a conflict retires the key only after it is marked and reconciled with a sale id', async () => {
    const { env, key } = await setup()
    const conflict = failureOutcome('22023', 'idempotency_key_conflict')
    assert.equal(conflict.kind, 'failure')
    if (conflict.kind !== 'failure') return
    const proof: KeyRetirementProof = { type: 'reconciled_conflict', error: conflict.error, reconciledSaleId: SALE_ID }

    assert.equal(reason(retireCheckoutKey(env, OWNER, BUSINESS, key, proof)), 'proof_rejected', 'not marked yet')
    value(markReconciliationRequired(env, OWNER, BUSINESS, key, 'idempotency_conflict'))
    assert.equal(
      reason(retireCheckoutKey(env, OWNER, BUSINESS, key, { ...proof, reconciledSaleId: 'x' })),
      'proof_rejected',
      'sale id required',
    )
    const stock = failureOutcome('22023', 'insufficient_stock')
    if (stock.kind === 'failure') {
      assert.equal(
        reason(retireCheckoutKey(env, OWNER, BUSINESS, key, { type: 'reconciled_conflict', error: stock.error, reconciledSaleId: SALE_ID })),
        'proof_rejected',
        'only a conflict qualifies',
      )
    }
    assert.equal(value(retireCheckoutKey(env, OWNER, BUSINESS, key, proof)).retiredKey, key)
    assert.equal(value(readOpenCheckout(env, OWNER, BUSINESS)).status, 'none')
  })

  it('a valid success retires the key and clears this tab’s payloads', async () => {
    const { env, key } = await setup()
    assert.equal(value(retireCheckoutKey(env, OWNER, BUSINESS, key, { type: 'success', outcome: successOutcome() })).retiredKey, key)
    assert.equal(env.localFake.map.size, 0)
    assert.equal(env.sessionFake.map.size, 0)
    const next = openKey(env).key
    assert.notEqual(next, key)
  })

  it('a lookup that found the committed row retires the key', async () => {
    const { env, key } = await setup()
    const lookup = classifyKeyLookup(
      { data: [{ id: SALE_ID, business_id: BUSINESS, idempotency_key: key }], error: null, status: 200 },
      { businessId: BUSINESS, idempotencyKey: key },
    )
    assert.equal(value(retireCheckoutKey(env, OWNER, BUSINESS, key, { type: 'lookup_found', lookup })).retiredKey, key)
    assert.equal(value(readOpenCheckout(env, OWNER, BUSINESS)).status, 'none')
  })

  it('cannot retire a key that is not the open one, or with no proof', async () => {
    const { env, key } = await setup()
    assert.equal(
      reason(retireCheckoutKey(env, OWNER, BUSINESS, 'dddddddd-0000-4000-8000-000000000001', { type: 'success', outcome: successOutcome() })),
      'key_mismatch',
    )
    assert.equal(reason(retireCheckoutKey(env, OWNER, BUSINESS, key, null as never)), 'proof_rejected')
    assert.equal(reason(retireCheckoutKey(env, OWNER, BUSINESS, key, { type: 'manual' } as never)), 'proof_rejected')
    assert.equal(openKey(env).key, key)
  })

  it('retirement fails safely when storage cannot be changed', async () => {
    const { env, key } = await setup()
    env.localFake.failRemove = true
    assert.equal(reason(retireCheckoutKey(env, OWNER, BUSINESS, key, { type: 'success', outcome: successOutcome() })), 'storage_error')
    env.localFake.failRemove = false
    assert.equal(openKey(env).key, key, 'key still open after the failed removal')
  })

  it('retiring in one business leaves the other business untouched', async () => {
    const env = makeEnv()
    const keyA = openKey(env, OWNER, BUSINESS).key
    const keyB = openKey(env, OWNER, OTHER_BUSINESS).key
    await sendAttempt(env, keyA)
    value(retireCheckoutKey(env, OWNER, BUSINESS, keyA, { type: 'success', outcome: successOutcome() }))
    assert.equal(openKey(env, OWNER, OTHER_BUSINESS).key, keyB)
  })
})

// ---------------------------------------------------------------------------
// Capacity and SHA-256 integrity
// ---------------------------------------------------------------------------

function storedFile(env: TestEnv): { entries: Array<Record<string, unknown>> } & Record<string, unknown> {
  return JSON.parse(env.sessionFake.map.get(payloadStorageKey(OWNER, BUSINESS))!)
}

function writeFile(env: TestEnv, file: unknown): void {
  env.sessionFake.map.set(payloadStorageKey(OWNER, BUSINESS), JSON.stringify(file))
}

/** Replaces text inside the last stored payload while keeping its old digest. */
function tamperLastPayload(env: TestEnv, from: string, to: string): void {
  const file = storedFile(env)
  const last = file.entries[file.entries.length - 1]
  const original = String(last.payloadJson)
  assert.ok(original.includes(from), `payload contains ${from}`)
  last.payloadJson = original.replace(from, to)
  JSON.parse(String(last.payloadJson))
  writeFile(env, file)
}

async function expectIntegrityFailure(env: TestEnv, key: string, expectedRead: string): Promise<void> {
  const read = value(await readCurrentCheckoutPayload(env, OWNER, BUSINESS))
  assert.equal(read.status, 'needs_reconciliation')
  if (read.status === 'needs_reconciliation') assert.equal(read.reason, expectedRead)
  const file = storedFile(env)
  const lastDigest = String(file.entries[file.entries.length - 1].sha256 ?? OTHER_DIGEST)
  const started = await recordAttemptStarted(env, OWNER, BUSINESS, key, lastDigest)
  assert.ok(['integrity_failed', 'integrity_unavailable'].includes(reason(started)))
  assert.equal(openKey(env).key, key, 'key kept, no new key')
  assert.equal(env.keysIssued, 1)
}

describe('storage capacity', () => {
  it('a full sessionStorage refuses the new payload, keeps all earlier ones and blocks sending it', async () => {
    const env = makeEnv(new FakeStorage(), new QuotaStorage())
    const key = openKey(env).key
    for (let i = 1; i <= 3; i += 1) {
      await sendAttempt(env, key, payload(key, { p_items: [{ product_id: P1, quantity: `${i}.000` }] }))
    }
    const before = env.sessionFake.map.get(payloadStorageKey(OWNER, BUSINESS))!
    ;(env.sessionFake as QuotaStorage).limit = before.length

    const next = payload(key, { p_items: [{ product_id: P2, quantity: '9.000' }] })
    assert.equal(reason(await saveCheckoutPayload(env, OWNER, BUSINESS, next)), 'storage_capacity')
    assert.equal(env.sessionFake.map.get(payloadStorageKey(OWNER, BUSINESS)), before, 'evidence unchanged')

    // The unsaved payload cannot be sent: its digest is not the latest saved one.
    const digest = await webCryptoSha256()!(JSON.stringify(next))
    assert.equal(reason(await recordAttemptStarted(env, OWNER, BUSINESS, key, digest)), 'payload_mismatch')

    const read = value(await readCurrentCheckoutPayload(env, OWNER, BUSINESS))
    assert.equal(read.status === 'ready' && read.history.length, 3)
    const record = value(readOpenCheckout(env, OWNER, BUSINESS))
    assert.equal(record.status === 'open' && record.record.attemptCount, 3)
  })

  it('a full localStorage stops the attempt from being recorded (so it is not sent)', async () => {
    const env = makeEnv(new QuotaStorage(), new FakeStorage())
    const key = openKey(env).key
    const entry = value(await saveCheckoutPayload(env, OWNER, BUSINESS, payload(key)))
    const before = env.localFake.map.get(openKeyStorageKey(OWNER, BUSINESS))!
    ;(env.localFake as QuotaStorage).limit = before.length - 1
    assert.equal(reason(await recordAttemptStarted(env, OWNER, BUSINESS, key, entry.sha256)), 'storage_capacity')
    assert.equal(env.localFake.map.get(openKeyStorageKey(OWNER, BUSINESS)), before)
  })

  it('a quota error on key creation is reported as a capacity error', async () => {
    const local = new QuotaStorage()
    local.limit = 10
    assert.equal(reason(openOrGetCheckoutKey(makeEnv(local), OWNER, BUSINESS)), 'storage_capacity')
  })
})

describe('SHA-256 payload integrity', () => {
  async function prepared(body?: (key: string) => RecordSalePayload): Promise<{ env: TestEnv; key: string }> {
    const env = makeEnv()
    const key = openKey(env).key
    await sendAttempt(env, key, body ? body(key) : payload(key))
    return { env, key }
  }

  it('stores the SHA-256 of the exact payload text', async () => {
    assert.equal(
      await webCryptoSha256()!('abc'),
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    )
    const { env, key } = await prepared()
    const entry = storedFile(env).entries[0]
    assert.equal(entry.sha256, await webCryptoSha256()!(String(entry.payloadJson)))
    assert.equal(entry.payloadJson, JSON.stringify(payload(key)))
    assert.equal(env.localFake.map.get(openKeyStorageKey(OWNER, BUSINESS))!.includes(String(entry.sha256)), false)
  })

  it('a changed quantity (still valid) fails verification', async () => {
    const { env, key } = await prepared()
    tamperLastPayload(env, '"2.500"', '"3.000"')
    await expectIntegrityFailure(env, key, 'payload_corrupt')
  })

  it('a changed product id (still a valid UUID) fails verification', async () => {
    const { env, key } = await prepared()
    tamperLastPayload(env, P1, P2)
    await expectIntegrityFailure(env, key, 'payload_corrupt')
  })

  it('changed customer details (still valid) fail verification', async () => {
    for (const [from, to] of [
      ['Ramesh Kumar', 'Suresh Kumar'],
      ['+919876543210', '+919876543211'],
      ['Deliver after 5pm', 'Deliver after 6pm'],
      ['"credit"', '"cash"'],
    ]) {
      const { env, key } = await prepared()
      tamperLastPayload(env, from, to)
      await expectIntegrityFailure(env, key, 'payload_corrupt')
    }
  })

  it('tampering with an older entry is detected too', async () => {
    const env = makeEnv()
    const key = openKey(env).key
    await sendAttempt(env, key)
    await sendAttempt(env, key, payload(key, { p_items: [{ product_id: P2, quantity: '1.000' }] }))
    const file = storedFile(env)
    file.entries[0].payloadJson = String(file.entries[0].payloadJson).replace('"2.500"', '"4.000"')
    writeFile(env, file)
    await expectIntegrityFailure(env, key, 'payload_corrupt')
  })

  it('a missing digest fails closed', async () => {
    const { env, key } = await prepared()
    const file = storedFile(env)
    delete file.entries[0].sha256
    writeFile(env, file)
    await expectIntegrityFailure(env, key, 'payload_corrupt')
  })

  it('an invalid digest fails closed', async () => {
    for (const bad of ['xyz', '', 'A'.repeat(64), '0'.repeat(63), 42, null]) {
      const { env, key } = await prepared()
      const file = storedFile(env)
      file.entries[0].sha256 = bad
      writeFile(env, file)
      await expectIntegrityFailure(env, key, 'payload_corrupt')
    }
  })

  it('a digest of a different payload fails closed', async () => {
    const { env, key } = await prepared()
    const file = storedFile(env)
    file.entries[0].sha256 = await webCryptoSha256()!(JSON.stringify(payload(key, { p_note: null })))
    writeFile(env, file)
    await expectIntegrityFailure(env, key, 'payload_corrupt')
  })

  it('unavailable crypto: nothing can be saved, read as ready, or sent', async () => {
    const { env, key } = await prepared()
    const noCrypto: TestEnv = { ...env, sha256Hex: null }
    const before = env.sessionFake.map.get(payloadStorageKey(OWNER, BUSINESS))
    assert.equal(
      reason(await saveCheckoutPayload(noCrypto, OWNER, BUSINESS, payload(key, { p_note: 'x' }))),
      'integrity_unavailable',
    )
    assert.equal(env.sessionFake.map.get(payloadStorageKey(OWNER, BUSINESS)), before)
    await expectIntegrityFailure(noCrypto, key, 'payload_unverifiable')

    const fresh = makeEnv()
    const freshKey = openKey(fresh).key
    assert.equal(
      reason(await saveCheckoutPayload({ ...fresh, sha256Hex: null }, OWNER, BUSINESS, payload(freshKey))),
      'integrity_unavailable',
    )
    assert.equal(fresh.sessionFake.map.size, 0)
  })

  it('hashing errors fail closed', async () => {
    const failing: Array<(text: string) => Promise<string>> = [
      async () => { throw new Error('OperationError') },
      async () => 'not-hex',
      async () => 'A'.repeat(64),
      async () => 42 as unknown as string,
    ]
    for (const sha256Hex of failing) {
      const { env, key } = await prepared()
      const broken: TestEnv = { ...env, sha256Hex }
      await expectIntegrityFailure(broken, key, 'payload_unverifiable')
      assert.equal(
        reason(await saveCheckoutPayload(broken, OWNER, BUSINESS, payload(key, { p_note: 'y' }))),
        'integrity_unavailable',
      )
    }
  })

  it('an unsent draft that fails verification can be replaced only while no attempt exists', async () => {
    const env = makeEnv()
    const key = openKey(env).key
    value(await saveCheckoutPayload(env, OWNER, BUSINESS, payload(key)))
    tamperLastPayload(env, '"2.500"', '"3.000"')
    const read = value(await readCurrentCheckoutPayload(env, OWNER, BUSINESS))
    assert.equal(read.status, 'needs_reconciliation')
    // attemptCount is 0: nothing was sent, so a fresh save under the same key is allowed.
    await sendAttempt(env, key, payload(key))
    assert.equal(openKey(env).key, key)
    assert.equal(env.keysIssued, 1)
  })

  it('integrity failures never retire the key and never allow a new key', async () => {
    const { env, key } = await prepared()
    tamperLastPayload(env, '"2.500"', '"3.000"')
    await expectIntegrityFailure(env, key, 'payload_corrupt')
    assert.equal(
      reason(retireCheckoutKey(env, OWNER, BUSINESS, key, { type: 'success', outcome: failureOutcome('55P03') })),
      'proof_rejected',
    )
    assert.equal(openKey(env).key, key)
    assert.equal(env.keysIssued, 1)
  })

  it('the payload returned for sending is the verified, latest saved one', async () => {
    const env = makeEnv()
    const key = openKey(env).key
    const a = value(await saveCheckoutPayload(env, OWNER, BUSINESS, payload(key)))
    const b = value(await saveCheckoutPayload(env, OWNER, BUSINESS, payload(key, { p_note: null })))
    assert.equal(reason(await recordAttemptStarted(env, OWNER, BUSINESS, key, a.sha256)), 'payload_mismatch')
    const started = value(await recordAttemptStarted(env, OWNER, BUSINESS, key, b.sha256))
    assert.equal(started.payload.payloadJson, b.payloadJson)
    assert.equal(started.record.attemptCount, 1)
  })
})

describe('recovery after an abandoned tab (same key)', () => {
  /** Tab 1 sent an attempt and closed; tab 2 holds none of its payloads. */
  async function abandoned(): Promise<{ env: TestEnv; tab2: TestEnv; key: string }> {
    const env = makeEnv()
    const key = openKey(env).key
    await sendAttempt(env, key)
    return { env, tab2: otherTab(env), key }
  }

  it('saves the current cart under the same key; the attempt then starts with that verified payload', async () => {
    const { tab2, key } = await abandoned()
    const cart = payload(key, { p_payment_method: 'cash', p_customer_name: null, p_items: [{ product_id: P2, quantity: '1.000' }] })
    const entry = value(await saveRecoveryPayload(tab2, OWNER, BUSINESS, key, cart))
    assert.equal(entry.payloadJson, JSON.stringify(cart))
    const started = value(await recordAttemptStarted(tab2, OWNER, BUSINESS, key, entry.sha256))
    assert.equal(started.payload.payloadJson, JSON.stringify(cart), 'exactly the saved, verified text is sent')
    assert.equal(started.record.key, key, 'same key')
    assert.equal(started.record.attemptCount, 2)
    assert.equal(tab2.keysIssued, 0, 'no replacement key')
    const read = value(await readCurrentCheckoutPayload(tab2, OWNER, BUSINESS))
    assert.equal(read.status, 'ready', 'this tab now holds the payload for retries')
  })

  it('nothing is retired by recovery; retirement still needs proof', async () => {
    const { tab2, key } = await abandoned()
    const entry = value(await saveRecoveryPayload(tab2, OWNER, BUSINESS, key, payload(key)))
    value(await recordAttemptStarted(tab2, OWNER, BUSINESS, key, entry.sha256))
    const notFound = classifyKeyLookup({ data: [], error: null, status: 200 }, { businessId: BUSINESS, idempotencyKey: key })
    assert.equal(notFound.reason, 'not_found')
    assert.equal(reason(retireCheckoutKey(tab2, OWNER, BUSINESS, key, { type: 'lookup_found', lookup: notFound })), 'proof_rejected')
    assert.equal(openKey(tab2).key, key)
  })

  it('refused when the checkout is flagged, unsent, already held here, or the key differs', async () => {
    const flagged = await abandoned()
    value(markReconciliationRequired(flagged.tab2, OWNER, BUSINESS, flagged.key, 'committed_row_found'))
    assert.equal(reason(await saveRecoveryPayload(flagged.tab2, OWNER, BUSINESS, flagged.key, payload(flagged.key))), 'reconciliation_required')

    const fresh = makeEnv()
    const freshKey = openKey(fresh).key
    assert.equal(reason(await saveRecoveryPayload(fresh, OWNER, BUSINESS, freshKey, payload(freshKey))), 'invalid_argument')

    const held = await abandoned()
    assert.equal(reason(await saveRecoveryPayload(held.env, OWNER, BUSINESS, held.key, payload(held.key))), 'invalid_argument')

    const other = await abandoned()
    const wrongKey = 'cccccccc-0000-4000-8000-0000000fffff'
    assert.equal(reason(await saveRecoveryPayload(other.tab2, OWNER, BUSINESS, wrongKey, payload(wrongKey))), 'key_mismatch')
    assert.equal(reason(await saveRecoveryPayload(other.tab2, OTHER_OWNER, BUSINESS, other.key, payload(other.key))), 'key_mismatch')
    assert.equal(reason(await saveRecoveryPayload(other.tab2, OWNER, OTHER_BUSINESS, other.key, payload(other.key))), 'key_mismatch')
    assert.equal(other.tab2.sessionFake.map.size, 0, 'nothing written')
  })

  it('refused for a payload that does not match the key and business', async () => {
    const { tab2, key } = await abandoned()
    const wrongKey = 'cccccccc-0000-4000-8000-0000000fffff'
    for (const bad of [payload(wrongKey), payload(key, { p_business_id: OTHER_BUSINESS }), payload(key, { p_items: [] })]) {
      assert.equal(reason(await saveRecoveryPayload(tab2, OWNER, BUSINESS, key, bad)), 'payload_mismatch')
    }
    assert.equal(tab2.sessionFake.map.size, 0)
  })

  it('a corrupt payload file here is never overwritten', async () => {
    const { tab2, key } = await abandoned()
    const storageKey = payloadStorageKey(OWNER, BUSINESS)
    tab2.sessionFake.map.set(storageKey, '{')
    assert.equal(reason(await saveRecoveryPayload(tab2, OWNER, BUSINESS, key, payload(key))), 'integrity_failed')
    assert.equal(tab2.sessionFake.map.get(storageKey), '{')
  })

  it('no hashing or a full storage: nothing saved, so nothing can be sent', async () => {
    const { tab2, key } = await abandoned()
    const noHash: TestEnv = { ...tab2, sha256Hex: null }
    assert.equal(reason(await saveRecoveryPayload(noHash, OWNER, BUSINESS, key, payload(key))), 'integrity_unavailable')

    const env = makeEnv()
    const k = openKey(env).key
    await sendAttempt(env, k)
    const full = new QuotaStorage()
    full.limit = 10
    const tab3 = makeEnv(env.localFake, full)
    assert.equal(reason(await saveRecoveryPayload(tab3, OWNER, BUSINESS, k, payload(k))), 'storage_capacity')
    assert.equal(full.map.size, 0)
    assert.equal(reason(await recordAttemptStarted(tab3, OWNER, BUSINESS, k, OTHER_DIGEST)), 'reconciliation_required')
    assert.equal((storedRecord(env) as { attemptCount: number }).attemptCount, 1, 'no attempt recorded')
  })
})
