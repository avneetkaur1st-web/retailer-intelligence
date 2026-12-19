// Local-only unit tests for Stage 9 Phase 7 Track A concurrency runner,
// verified psql session gate, barriers, SQLSTATE/HINT parsing, dynamic
// P7A-04 conflict winner derivation, and ambiguous-commit recovery.
//
// ZERO database or network connections; uses mocks and temp files only.

import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, it } from 'node:test'
import { buildPhase7Uuid } from '../../supabase/tests/stage9-phase7/namespaceAndOwnership.ts'
import { prepareAndVerifyCredentialCache, type Phase7CredentialCache } from '../../supabase/tests/stage9-phase7/provisionFixtures.ts'
import {
  createStepBarrier,
  parsePsqlVerboseError,
  PsqlQueryError,
  VerifiedPsqlSession,
  type PsqlChildProcess,
  type PsqlExecutionResult,
} from '../../supabase/tests/stage9-phase7/psqlSession.ts'
import {
  DIRECT_POSTGRES_HOST,
  EXPECTED_SERVER_IDENTITY,
  FORBIDDEN_LIVE_PROJECT_REF,
} from '../../supabase/tests/stage9-phase7/safetyGuards.ts'
import {
  TRACK_A_BUSINESS_A_ID,
  TRACK_A_BUSINESS_B_ID,
  TRACK_A_PRODUCTS,
} from '../../supabase/tests/stage9-phase7/trackAFixtures.ts'
import {
  buildAdjustStockCallSql,
  buildRecordSaleCallSql,
  computeSalePayloadHash,
  HolderTransactionTracker,
  observeBlockingLockWait,
  parseLockObservationLines,
  runPhase7TrackA,
  VALID_ADJUST_STOCK_MOVEMENT_TYPES,
  type PsqlSessionLike,
} from '../../supabase/tests/stage9-phase7/trackARunner.ts'
import {
  Phase7RunRegistry,
  resolveAmbiguousCommit,
} from '../../supabase/tests/stage9-phase7/workerAndRecovery.ts'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

after(() => {
  for (const dir of tempDirs) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function makePgEnv(dir: string): Record<string, string> {
  const sslCert = join(dir, 'ca.crt')
  const pgPass = join(dir, 'stage9.pgpass')
  writeFileSync(sslCert, '-----BEGIN CERTIFICATE-----\nFIXTURE\n-----END CERTIFICATE-----\n', { mode: 0o600 })
  writeFileSync(pgPass, `${DIRECT_POSTGRES_HOST}:5432:postgres:postgres:synthetic_nonsecret\n`, { mode: 0o600 })
  chmodSync(pgPass, 0o600)
  return {
    PGHOST: DIRECT_POSTGRES_HOST,
    PGPORT: '5432',
    PGUSER: 'postgres',
    PGDATABASE: 'postgres',
    PGPASSFILE: pgPass,
    PGSSLMODE: 'verify-full',
    PGSSLROOTCERT: sslCert,
  }
}

function seedVerifiedCache(runtimeDir: string): string {
  const { cachePath, cache } = prepareAndVerifyCredentialCache(runtimeDir)
  const verified: Phase7CredentialCache = {
    ...cache,
    accounts: {
      u7a: {
        ...cache.accounts.u7a,
        userId: '5c939e76-68cc-4f65-b16b-f41e36cbc2ed',
        state: 'provisioned_verified',
        createAttemptedAt: '2026-12-18T09:17:25.000Z',
        createAttemptId: '11111111-1111-4111-8111-111111111111',
        verifiedAt: '2026-12-18T09:17:26.000Z',
      },
      u7b: {
        ...cache.accounts.u7b,
        userId: '8d9e59ee-3969-4d75-9bf8-39132b233344',
        state: 'provisioned_verified',
        createAttemptedAt: '2026-12-18T09:17:26.000Z',
        createAttemptId: '22222222-2222-4222-8222-222222222222',
        verifiedAt: '2026-12-18T09:17:27.000Z',
      },
      u7i: {
        ...cache.accounts.u7i,
        userId: '26238807-1621-4db1-b755-d8ac398991be',
        state: 'provisioned_verified',
        createAttemptedAt: '2026-12-18T09:17:28.000Z',
        createAttemptId: '33333333-3333-4333-8333-333333333333',
        verifiedAt: '2026-12-18T09:17:28.500Z',
      },
    },
  }
  writeFileSync(cachePath, `${JSON.stringify(verified, null, 2)}\n`, { mode: 0o600 })
  return cachePath
}

function createFakeChild(
  onCommand: (
    sql: string,
    sentinel: string | null,
    io: { stdout: EventEmitter; stderr: EventEmitter; close: (code: number) => void },
  ) => void,
): { child: PsqlChildProcess; seenWrites: string[]; signalsReceived: string[] } {
  const stdout = new EventEmitter()
  const stderr = new EventEmitter()
  const proc = new EventEmitter()
  const seenWrites: string[] = []
  const signalsReceived: string[] = []
  let closed = false

  const close = (code: number) => {
    if (closed) return
    closed = true
    proc.emit('close', code)
  }

  const child: PsqlChildProcess = {
    stdin: {
      write: (chunk: string) => {
        seenWrites.push(chunk)
        if (chunk.trim() === '\\q') {
          queueMicrotask(() => close(0))
          return true
        }
        const match = chunk.match(/SELECT '(__P7_STEP_\d+__)';/)
        const sentinel = match?.[1] ?? null
        queueMicrotask(() => onCommand(chunk, sentinel, { stdout, stderr, close }))
        return true
      },
      end: () => undefined,
    },
    stdout,
    stderr,
    on: ((event: string, listener: (...args: unknown[]) => void) => {
      proc.on(event, listener)
    }) as PsqlChildProcess['on'],
    kill: (sig = 'SIGTERM') => {
      signalsReceived.push(sig)
      queueMicrotask(() => close(143))
      return true
    },
  }
  return { child, seenWrites, signalsReceived }
}

describe('VerifiedPsqlSession identity gate, error parsing & barriers', () => {
  it('enforces server identity gate on open before any write SQL and rejects bad identity or live host', async () => {
    const dir = makeTempDir('p7-session-')
    const pgEnv = makePgEnv(dir)

    // 1. Live host rejected before spawn
    let spawned = false
    await assert.rejects(
      () =>
        VerifiedPsqlSession.open({
          postgresEnv: { ...pgEnv, PGHOST: `db.${FORBIDDEN_LIVE_PROJECT_REF}.supabase.co` },
          spawnImpl: () => {
            spawned = true
            throw new Error('must not spawn')
          },
        }),
      /live project/,
    )
    assert.equal(spawned, false)

    // 2. Wrong system_identifier aborts & kills connection without running write SQL
    const badIdProc = createFakeChild((_sql, sentinel, io) => {
      io.stdout.emit('data', Buffer.from(`9999|1111111111111111111|postgres\n${sentinel}\n`, 'utf8'))
    })
    await assert.rejects(
      () =>
        VerifiedPsqlSession.open({
          postgresEnv: pgEnv,
          spawnImpl: () => badIdProc.child,
        }),
      /system_identifier mismatch/,
    )
    assert.equal(badIdProc.seenWrites.length, 1)
    assert.match(badIdProc.seenWrites[0], /default_transaction_read_only = on/)
    assert.equal(badIdProc.seenWrites.some((w) => w.includes('RESET default_transaction_read_only')), false)
    assert.ok(badIdProc.signalsReceived.includes('SIGTERM'))

    // 3. Wrong role rejected on open
    const badRoleProc = createFakeChild((_sql, sentinel, io) => {
      io.stdout.emit('data', Buffer.from(`123|${EXPECTED_SERVER_IDENTITY}|anon\n${sentinel}\n`, 'utf8'))
    })
    await assert.rejects(
      () =>
        VerifiedPsqlSession.open({
          postgresEnv: pgEnv,
          spawnImpl: () => badRoleProc.child,
        }),
      /expected PostgreSQL role postgres/,
    )

    // 4. Verified connection handles chunked sentinel output & enables read-write only AFTER verification
    const goodProc = createFakeChild((sql, sentinel, io) => {
      if (sql.includes('pg_control_system()')) {
        // Deliver half a line + half a sentinel across chunks
        io.stdout.emit('data', Buffer.from(`4321|${EXPECTED_SERVER_IDENTITY}`, 'utf8'))
        io.stdout.emit('data', Buffer.from(`|postgres\n${sentinel?.slice(0, 6)}`, 'utf8'))
        io.stdout.emit('data', Buffer.from(`${sentinel?.slice(6)}\n`, 'utf8'))
        return
      }
      io.stdout.emit('data', Buffer.from(`{"ok":true}\n${sentinel}\n`, 'utf8'))
    })
    const session = await VerifiedPsqlSession.open({
      postgresEnv: pgEnv,
      spawnImpl: () => goodProc.child,
    })
    assert.equal(session.isIdentityVerified, true)
    assert.equal(session.pid, 4321)

    const writeRes = await session.execWrite('BEGIN READ WRITE; SELECT 1; COMMIT;')
    assert.equal(writeRes.ok, true)
    assert.match(goodProc.seenWrites[1], /^RESET default_transaction_read_only;/)
    await session.close()
    assert.equal(session.isClosed, true)
  })

  it('parses verbose PostgreSQL SQLSTATE/HINT on expected failures and kills session on AbortSignal', async () => {
    const parsedLock = parsePsqlVerboseError(
      'ERROR:  55P03: canceling statement due to lock timeout\nCONTEXT:  SQL statement "SELECT ..."\n',
    )
    assert.equal(parsedLock.sqlstate, '55P03')
    assert.equal(parsedLock.hint, null)

    const parsedConflict = parsePsqlVerboseError(
      'ERROR:  22023: This idempotency key was already used for a different sale.\nHINT:  idempotency_key_conflict\n',
    )
    assert.equal(parsedConflict.sqlstate, '22023')
    assert.equal(parsedConflict.hint, 'idempotency_key_conflict')

    const dir = makeTempDir('p7-fail-')
    const pgEnv = makePgEnv(dir)
    const errProc = createFakeChild((sql, sentinel, io) => {
      if (sql.includes('pg_control_system()')) {
        io.stdout.emit('data', Buffer.from(`555|${EXPECTED_SERVER_IDENTITY}|postgres\n${sentinel}\n`, 'utf8'))
        return
      }
      io.stderr.emit('data', Buffer.from('ERROR:  55P03: canceling statement due to lock timeout\n', 'utf8'))
      io.close(3)
    })
    const sess = await VerifiedPsqlSession.open({ postgresEnv: pgEnv, spawnImpl: () => errProc.child })
    const failed = await sess.execWrite('SELECT public.record_sale(...);', { expectFailure: true })
    assert.equal(failed.ok, false)
    if (!failed.ok) {
      assert.equal(failed.sqlstate, '55P03')
      assert.equal(failed.exitCode, 3)
    }

    // AbortSignal sends SIGTERM on stalled step
    const hungProc = createFakeChild((sql, sentinel, io) => {
      if (sql.includes('pg_control_system()')) {
        io.stdout.emit('data', Buffer.from(`777|${EXPECTED_SERVER_IDENTITY}|postgres\n${sentinel}\n`, 'utf8'))
      }
      // Deliberately never emit sentinel on second step
    })
    const hungSess = await VerifiedPsqlSession.open({ postgresEnv: pgEnv, spawnImpl: () => hungProc.child })
    const ac = new AbortController()
    const stepPromise = hungSess.execWrite('SELECT 1;', { signal: ac.signal })
    await Promise.resolve()
    ac.abort()
    await assert.rejects(() => stepPromise, /aborted/)
    assert.ok(hungProc.signalsReceived.includes('SIGTERM'))
    await hungSess.terminateAndWait()
  })

  it('synchronizes concurrent workers via createStepBarrier and rejects cleanly on abort', async () => {
    const barrier = createStepBarrier(3)
    const order: string[] = []
    await Promise.all([1, 2, 3].map(async (n) => {
      order.push(`arrive-${n}`)
      await barrier.arriveAndWait()
      order.push(`release-${n}`)
    }))
    assert.equal(order.filter((e) => e.startsWith('arrive-')).length, 3)
    assert.equal(order.filter((e) => e.startsWith('release-')).length, 3)
    const lastArrive = Math.max(...order.map((e, i) => (e.startsWith('arrive-') ? i : -1)))
    const firstRelease = order.findIndex((e) => e.startsWith('release-'))
    assert.ok(lastArrive < firstRelease)

    const abortedBarrier = createStepBarrier(2)
    const ac = new AbortController()
    const p1 = abortedBarrier.arriveAndWait(ac.signal)
    ac.abort()
    await assert.rejects(() => p1, /aborted/)
    await assert.rejects(() => abortedBarrier.arriveAndWait(), /aborted/)
  })

  it('validates adjust_inventory_stock movement types and rejects Phase 3 namespace IDs', () => {
    assert.deepEqual(VALID_ADJUST_STOCK_MOVEMENT_TYPES, ['restock', 'manual_adjustment', 'return', 'shrinkage'])

    const okSql = buildAdjustStockCallSql({
      actorUserId: '5c939e76-68cc-4f65-b16b-f41e36cbc2ed',
      productId: TRACK_A_PRODUCTS[2].id,
      quantityDelta: '5.000',
      movementType: 'restock',
      note: 'test restock',
    })
    assert.match(okSql, /'restock'/)

    assert.throws(
      () =>
        buildAdjustStockCallSql({
          actorUserId: '5c939e76-68cc-4f65-b16b-f41e36cbc2ed',
          productId: TRACK_A_PRODUCTS[2].id,
          quantityDelta: '-1.000',
          movementType: 'restock',
          note: 'bad sign',
        }),
      /positive quantityDelta/,
    )

    assert.throws(
      () =>
        buildRecordSaleCallSql({
          businessId: '9a1e5000-0000-4000-8000-000000000001',
          actorUserId: '5c939e76-68cc-4f65-b16b-f41e36cbc2ed',
          idempotencyKey: buildPhase7Uuid({ track: 'a', runTag: 2, kind: '04', sequence: 1 }),
          paymentMethod: 'cash',
          items: [{ product_id: TRACK_A_PRODUCTS[0].id, quantity: '1.000' }],
          note: 'bad ns',
        }),
      /Phase 3 namespace/,
    )
  })
})

/**
 * In-memory PostgreSQL RPC simulator validating Track A invariants across
 * concurrent callers, uncommitted transactions, lock timeouts, rollbacks, and both
 * P7A-04(d) conflict winner outcomes.
 */
function createInMemoryTrackADb(options: { readonly p7a04ConflictWinnerQty: 1 | 2 }) {
  let seqPid = 2000
  let committedSeqA = 0
  let committedSeqB = 0
  let reservedSeqA = 0
  let reservedSeqB = 0
  let hasCounterA = false
  let hasCounterB = false
  let counterALocked = false
  let productRev1Locked = false
  let restockBlockerPid: number | null = null
  let blockedSalePid: number | null = null
  const productRev1LockWaiters = new Set<{
    readonly onUnlock: () => void
    readonly onTerminate: (reason: string) => void
  }>()
  const p7a06Events: string[] = []
  let logicalMs = Date.parse('2026-12-18T09:20:00.000Z')

  function releaseProductRev1Lock(): void {
    productRev1Locked = false
    restockBlockerPid = null
    for (const waiter of [...productRev1LockWaiters]) {
      waiter.onUnlock()
    }
  }

  const stock: Record<string, number> = Object.fromEntries(
    TRACK_A_PRODUCTS.map((p) => [p.id, Number(p.currentStock)]),
  )
  const committedSales = new Map<
    string,
    {
      sale_id: string
      business_id: string
      invoice_seq: number
      invoice_number: string
      idempotency_key: string
      qty1: number
      total_amount: number
      created_at: string
      itemCount: number
    }
  >()
  let committedItemsCount = 0
  let totalMovements = 6
  let saleSeqUuid = 0

  function parseCallArgs(sql: string) {
    const bizMatch = sql.match(/'([0-9a-f-]{36})'::uuid,\s*'([0-9a-f-]{36})'::uuid,\s*'(cash|upi|card|credit)',\s*'(\[[^\]]*\])'::jsonb/i)
    if (!bizMatch) return null
    return {
      businessId: bizMatch[1].toLowerCase(),
      idempotencyKey: bizMatch[2].toLowerCase(),
      paymentMethod: bizMatch[3],
      items: JSON.parse(bizMatch[4]) as Array<{ product_id: string; quantity: string }>,
    }
  }

  function makeSession(label: string): PsqlSessionLike {
    const myPid = ++seqPid
    let inTx = false
    let txStartIso: string | null = null
    let pendingSale: {
      businessId: string
      idempotencyKey: string
      items: Array<{ product_id: string; quantity: number }>
      seq: number
      sale_id: string
      total: number
      created_at: string
    } | null = null
    let pendingRestock: { productId: string; delta: number } | null = null
    let heldCounterALock = false
    let closed = false
    const sessionTerminationHandlers = new Set<(reason: string) => void>()

    function notifySessionTerminated(reason: string): void {
      closed = true
      for (const notify of [...sessionTerminationHandlers]) {
        notify(reason)
      }
    }

    async function abortableMockDelay(ms: number, signal?: AbortSignal): Promise<void> {
      if (closed) {
        throw new Error(`Mock session "${label}" closed during delay.`)
      }
      if (signal?.aborted) {
        throw new Error(`Mock session "${label}" aborted before delay.`)
      }
      await new Promise<void>((resolveDelay, rejectDelay) => {
        let settled = false
        const cleanup = () => {
          signal?.removeEventListener('abort', onAbort)
          sessionTerminationHandlers.delete(onTerminate)
        }
        const timer = setTimeout(() => {
          if (settled) return
          settled = true
          cleanup()
          resolveDelay()
        }, ms)
        const onTerminate = (reason: string) => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          cleanup()
          rejectDelay(new Error(reason))
        }
        const onAbort = () => onTerminate(`Mock session "${label}" delay aborted by signal.`)
        sessionTerminationHandlers.add(onTerminate)
        signal?.addEventListener('abort', onAbort, { once: true })
      })
    }

    async function waitForProductRev1LockRelease(signal?: AbortSignal): Promise<void> {
      if (!productRev1Locked) return
      if (closed) {
        throw new Error(`Mock session "${label}" closed while waiting on P7A_REV_1 lock.`)
      }
      if (signal?.aborted) {
        throw new Error(`Mock session "${label}" aborted while waiting on P7A_REV_1 lock.`)
      }
      blockedSalePid = myPid
      await new Promise<void>((resolveWait, rejectWait) => {
        let settled = false
        const cleanup = () => {
          signal?.removeEventListener('abort', onAbort)
          productRev1LockWaiters.delete(lockWaiter)
          sessionTerminationHandlers.delete(onTerminate)
          if (blockedSalePid === myPid) {
            blockedSalePid = null
          }
        }
        const onUnlock = () => {
          if (settled) return
          settled = true
          cleanup()
          resolveWait()
        }
        const onTerminate = (reason: string) => {
          if (settled) return
          settled = true
          cleanup()
          rejectWait(new Error(reason))
        }
        const onAbort = () => {
          onTerminate(`Mock session "${label}" aborted while waiting on P7A_REV_1 lock.`)
        }
        const lockWaiter = { onUnlock, onTerminate }
        productRev1LockWaiters.add(lockWaiter)
        sessionTerminationHandlers.add(onTerminate)
        signal?.addEventListener('abort', onAbort, { once: true })
      })
    }

    const session: PsqlSessionLike = {
      isIdentityVerified: true,
      pid: myPid,
      get isClosed() {
        return closed
      },
      async queryReadOnly(sql: string): Promise<readonly string[]> {
        if (sql.includes('pg_control_system')) {
          return [`${myPid}|${EXPECTED_SERVER_IDENTITY}|postgres`]
        }
        if (sql.includes('pg_stat_activity') && sql.includes('pg_blocking_pids')) {
          const pidMatch = sql.match(/WHERE a\.pid = (\d+)/)
          const target = Number(pidMatch?.[1] ?? 0)
          if (blockedSalePid === target && restockBlockerPid !== null) {
            p7a06Events.push(`observer_confirmed_lock:${target}<-${restockBlockerPid}`)
            return [`${target}|active|Lock|transactionid|${restockBlockerPid}`]
          }
          return [`${target}|active|||` ]
        }
        if (sql.includes('SELECT') && sql.includes('last_invoice_seq') && sql.includes('FROM public.sales WHERE idempotency_key')) {
          const m = sql.match(/idempotency_key = '([0-9a-f-]{36})'/)
          const count = m && committedSales.has(m[1]) ? 1 : 0
          return [`${count}|${committedSeqA}`]
        }
        if (sql.includes('initial_import') && sql.includes('inventory_movements')) {
          return [`2|7|6|${committedSales.size}|${(hasCounterA ? 1 : 0) + (hasCounterB ? 1 : 0)}|0`]
        }
        if (sql.includes('stockMismatch') || sql.includes('saleTotalMismatch') || sql.includes('last_invoice_seq::text FROM public.business_invoice_counters')) {
          return [
            [
              '2',
              '7',
              String((hasCounterA ? 1 : 0) + (hasCounterB ? 1 : 0)),
              String(committedSeqA),
              String(committedSeqB),
              String(committedSales.size),
              String(committedItemsCount),
              String(totalMovements),
              stock[TRACK_A_PRODUCTS[0].id].toFixed(3),
              stock[TRACK_A_PRODUCTS[1].id].toFixed(3),
              stock[TRACK_A_PRODUCTS[2].id].toFixed(3),
              stock[TRACK_A_PRODUCTS[3].id].toFixed(3),
              stock[TRACK_A_PRODUCTS[4].id].toFixed(3),
              stock[TRACK_A_PRODUCTS[5].id].toFixed(3),
              stock[TRACK_A_PRODUCTS[6].id].toFixed(3),
              '0',
              '0',
              '0',
            ].join('|'),
          ]
        }
        throw new Error(`Unhandled queryReadOnly in mock DB (${label}): ${sql.slice(0, 80)}`)
      },
      async execWrite(sql: string, opts = {}): Promise<PsqlExecutionResult> {
        const fail = (sqlstate: string, hint: string | null, msg: string): PsqlExecutionResult => {
          if (opts.expectFailure) {
            return { ok: false, sqlstate, hint, message: msg, exitCode: 3 }
          }
          throw new PsqlQueryError(msg, { sqlstate, hint, exitCode: 3 })
        }

        if (sql.includes('BEGIN READ WRITE')) {
          inTx = true
          logicalMs += 50
          txStartIso = new Date(logicalMs).toISOString()
        }

        if (sql.includes('transaction_timestamp()')) {
          return { ok: true, lines: [txStartIso!] }
        }

        if (sql.includes('FROM public.business_invoice_counters') && sql.includes('FOR UPDATE')) {
          counterALocked = true
          heldCounterALock = true
          return { ok: true, lines: [String(committedSeqA)] }
        }

        if (sql.includes('public.adjust_inventory_stock')) {
          const m = sql.match(/'([0-9a-f-]{36})'::uuid,\s*([0-9.-]+)::numeric,\s*'([a-z_]+)'/i)
          assert.ok(m)
          const pid = m[1].toLowerCase()
          const delta = Number(m[2])
          productRev1Locked = true
          restockBlockerPid = myPid
          pendingRestock = { productId: pid, delta }
          if (!sql.includes('COMMIT;')) {
            return { ok: true, lines: [JSON.stringify({ product_id: pid, stock_after: stock[pid] + delta })] }
          }
        }

        if (sql.includes('public.record_sale')) {
          const args = parseCallArgs(sql)!
          const isB = args.businessId === TRACK_A_BUSINESS_B_ID
          if (!isB && counterALocked && !heldCounterALock) {
            return fail('55P03', null, 'ERROR:  55P03: canceling statement due to lock timeout')
          }

          if (args.businessId === TRACK_A_BUSINESS_A_ID) hasCounterA = true
          else hasCounterB = true

          // Wait if P7A-06 holds product lock (releases once COMMIT/ROLLBACK runs or worker cancels)
          if (args.items.some((i) => i.product_id.toLowerCase() === TRACK_A_PRODUCTS[2].id) && productRev1Locked) {
            await waitForProductRev1LockRelease(opts.signal)
          }

          // P7A-04(d) explicit winner simulation
          if (label.includes('p7a04d')) {
            const reqQty = Number(args.items[0].quantity)
            if (reqQty !== options.p7a04ConflictWinnerQty && !committedSales.has(args.idempotencyKey)) {
              await abortableMockDelay(15, opts.signal)
            }
          }

          const existing = committedSales.get(args.idempotencyKey)
          const reqFingerprintKey = JSON.stringify(args.items)
          if (existing) {
            const prev = committedSales.get(args.idempotencyKey)!
            if (prev.qty1 !== Number(args.items[0].quantity)) {
              return fail('22023', 'idempotency_key_conflict', 'ERROR:  22023: idempotency conflict\nHINT:  idempotency_key_conflict')
            }
            const replayJson = JSON.stringify({
              sale_id: existing.sale_id,
              invoice_number: existing.invoice_number,
              invoice_seq: existing.invoice_seq,
              total_amount: existing.total_amount,
              amount_paid: existing.total_amount,
              payment_method: args.paymentMethod,
              payment_status: 'paid',
              line_count: existing.itemCount,
              created_at: existing.created_at,
              replayed: true,
            })
            if (sql.includes('COMMIT;')) inTx = false
            return { ok: true, lines: [replayJson] }
          }

          // Validate product active + stock
          let total = 0
          const parsedItems: Array<{ product_id: string; quantity: number; price: number }> = []
          for (const it of args.items) {
            const pid = it.product_id.toLowerCase()
            const qty = Number(it.quantity)
            const meta = TRACK_A_PRODUCTS.find((p) => p.id === pid)!
            if (!meta.isActive) {
              return fail('22023', 'product_inactive', 'ERROR:  22023: inactive\nHINT:  product_inactive')
            }
            if (stock[pid] < qty) {
              return fail('22023', 'insufficient_stock', 'ERROR:  22023: insufficient\nHINT:  insufficient_stock')
            }
            total += qty * Number(meta.sellingPrice)
            parsedItems.push({ product_id: pid, quantity: qty, price: Number(meta.sellingPrice) })
          }

          const nextSeq = isB ? reservedSeqB + 1 : reservedSeqA + 1
          saleSeqUuid += 1
          const saleId = `9a1e700a-0099-4000-8000-${String(saleSeqUuid).padStart(12, '0')}`
          const createdAt = txStartIso ?? new Date((logicalMs += 50)).toISOString()
          pendingSale = {
            businessId: args.businessId,
            idempotencyKey: args.idempotencyKey,
            items: parsedItems.map((i) => ({ product_id: i.product_id, quantity: i.quantity })),
            seq: nextSeq,
            sale_id: saleId,
            total,
            created_at: createdAt,
          }
          if (isB) reservedSeqB = nextSeq
          else reservedSeqA = nextSeq

          const resJson = JSON.stringify({
            sale_id: saleId,
            invoice_number: `INV-${String(nextSeq).padStart(6, '0')}`,
            invoice_seq: nextSeq,
            total_amount: total,
            amount_paid: total,
            payment_method: args.paymentMethod,
            payment_status: 'paid',
            line_count: parsedItems.length,
            created_at: createdAt,
            replayed: false,
            _fp: reqFingerprintKey,
          })

          if (!sql.includes('COMMIT;')) {
            return { ok: true, lines: [resJson] }
          }
          // Fall through to COMMIT below
          if (sql.includes('COMMIT;')) {
            if (pendingSale) {
              if (pendingSale.businessId === TRACK_A_BUSINESS_B_ID) committedSeqB = pendingSale.seq
              else committedSeqA = pendingSale.seq
              committedSales.set(pendingSale.idempotencyKey, {
                sale_id: pendingSale.sale_id,
                business_id: pendingSale.businessId,
                invoice_seq: pendingSale.seq,
                invoice_number: `INV-${String(pendingSale.seq).padStart(6, '0')}`,
                idempotency_key: pendingSale.idempotencyKey,
                qty1: pendingSale.items[0].quantity,
                total_amount: pendingSale.total,
                created_at: pendingSale.created_at,
                itemCount: pendingSale.items.length,
              })
              for (const item of pendingSale.items) {
                stock[item.product_id] -= item.quantity
                committedItemsCount += 1
                totalMovements += 1
              }
              pendingSale = null
            }
            inTx = false
            return { ok: true, lines: [resJson] }
          }
        }

        if (sql.trim().startsWith('COMMIT;')) {
          if (pendingRestock) {
            p7a06Events.push(`restock_commit:${myPid}`)
            stock[pendingRestock.productId] += pendingRestock.delta
            totalMovements += 1
            pendingRestock = null
            releaseProductRev1Lock()
          }
          if (pendingSale) {
            if (pendingSale.businessId === TRACK_A_BUSINESS_B_ID) committedSeqB = pendingSale.seq
            else committedSeqA = pendingSale.seq
            committedSales.set(pendingSale.idempotencyKey, {
              sale_id: pendingSale.sale_id,
              business_id: pendingSale.businessId,
              invoice_seq: pendingSale.seq,
              invoice_number: `INV-${String(pendingSale.seq).padStart(6, '0')}`,
              idempotency_key: pendingSale.idempotencyKey,
              qty1: pendingSale.items[0].quantity,
              total_amount: pendingSale.total,
              created_at: pendingSale.created_at,
              itemCount: pendingSale.items.length,
            })
            for (const item of pendingSale.items) {
              stock[item.product_id] -= item.quantity
              committedItemsCount += 1
              totalMovements += 1
            }
            pendingSale = null
          }
          inTx = false
          return { ok: true, lines: sql.includes('COMMIT_CONFIRMED') ? ['COMMIT_CONFIRMED'] : [] }
        }

        if (sql.trim().startsWith('ROLLBACK;')) {
          if (pendingSale) {
            if (pendingSale.businessId === TRACK_A_BUSINESS_A_ID) reservedSeqA = committedSeqA
            else reservedSeqB = committedSeqB
            pendingSale = null
          }
          pendingRestock = null
          releaseProductRev1Lock()
          blockedSalePid = null
          if (heldCounterALock) {
            counterALocked = false
            heldCounterALock = false
          }
          inTx = false
          return { ok: true, lines: sql.includes('ROLLBACK_CONFIRMED') ? ['ROLLBACK_CONFIRMED'] : [] }
        }

        if (!inTx) return { ok: true, lines: [] }
        return { ok: true, lines: [] }
      },
      async terminateAndWait() {
        notifySessionTerminated(`Mock session "${label}" terminated via terminateAndWait().`)
      },
      async close() {
        notifySessionTerminated(`Mock session "${label}" closed.`)
      },
    }
    return session
  }

  return {
    makeSession,
    p7a06Events,
    getActiveLockWaitersCount: () => productRev1LockWaiters.size,
    getBlockedSalePid: () => blockedSalePid,
  }
}

describe('Track A end-to-end orchestration, dynamic conflict stock & recovery', () => {
  it('runs P7A-01 through P7A-07 and derives exact bulk stock regardless of which conflict worker wins', async () => {
    for (const winnerQty of [1, 2] as const) {
      const dir = makeTempDir(`p7-tracka-${winnerQty}-`)
      const runtimeDir = join(dir, 'auth')
      const registryDir = join(dir, 'runs')
      seedVerifiedCache(runtimeDir)

      const mockDb = createInMemoryTrackADb({ p7a04ConflictWinnerQty: winnerQty })
      const report = await runPhase7TrackA({
        runId: `test-tracka-win${winnerQty}`,
        runtimeDir,
        registryDir,
        openSession: async (label) => mockDb.makeSession(label),
        delayMs: async () => undefined,
        timestampAdvanceMs: 0,
        lockObservationTimeoutMs: 2_000,
        lockPollIntervalMs: 5,
      })

      assert.equal(report.ok, true)
      assert.deepEqual(report.passedCases, ['P7A-01', 'P7A-02', 'P7A-03', 'P7A-04', 'P7A-05', 'P7A-06', 'P7A-07'])
      assert.equal(report.p7a04WinningConflictQty, winnerQty)
      assert.equal(report.persistentBoundsVerified.sales, 17)
      assert.equal(report.persistentBoundsVerified.saleItems, 18)
      assert.equal(report.persistentBoundsVerified.totalMovements, 25)
      assert.equal(report.persistentBoundsVerified.p7aBulkFinalStock, winnerQty === 1 ? '88.000' : '87.000')

      // Prove P7A-06 released adjustment strictly AFTER observer confirmed the blocking lock wait.
      const obsIdx = mockDb.p7a06Events.findIndex((e) => e.startsWith('observer_confirmed_lock:'))
      const commitIdx = mockDb.p7a06Events.findIndex((e) => e.startsWith('restock_commit:'))
      assert.ok(obsIdx >= 0 && commitIdx > obsIdx)

      // Prove all tracked holder transactions recorded final confirmed states cleanly.
      const states = new Phase7RunRegistry(registryDir).listRunStates()
      const holder02 = states.find((s) => s.runId === `test-tracka-win${winnerQty}-p7a02-holder`)
      const holder06 = states.find((s) => s.runId === `test-tracka-win${winnerQty}-p7a06-restock`)
      const holder07a = states.find((s) => s.runId === `test-tracka-win${winnerQty}-p7a07a-holder`)
      const holder07b = states.find((s) => s.runId === `test-tracka-win${winnerQty}-p7a07b-rollback`)
      assert.equal(holder02?.status, 'completed')
      assert.equal(holder02?.workers['p7a02-holder-b7a']?.detail, 'commitState=confirmed_committed')
      assert.equal(holder06?.status, 'completed')
      assert.equal(holder06?.workers['p7a06-restock-holder']?.detail, 'commitState=confirmed_committed')
      assert.equal(holder07a?.status, 'completed')
      assert.equal(holder07a?.workers['p7a07a-holder-t1']?.detail, 'commitState=confirmed_committed')
      assert.equal(holder07b?.status, 'completed')
      assert.equal(holder07b?.workers['p7a07b-rollback-holder']?.detail, 'commitState=confirmed_rolled_back')
    }
  })

  it('persists ambiguous post-dispatch failure in Phase7RunRegistry and blocks subsequent runs until resolved', async () => {
    const dir = makeTempDir('p7-tracka-ambiguous-')
    const runtimeDir = join(dir, 'auth')
    const registryDir = join(dir, 'runs')
    seedVerifiedCache(runtimeDir)

    let callIndex = 0
    await assert.rejects(
      () =>
        runPhase7TrackA({
          runId: 'ambig-run',
          runtimeDir,
          registryDir,
          openSession: async (): Promise<PsqlSessionLike> => ({
            isIdentityVerified: true,
            pid: 9001,
            isClosed: false,
            queryReadOnly: async () => [`2|7|6|0|0|0`],
            execWrite: async () => {
              callIndex += 1
              if (callIndex === 2) {
                throw new Error('ECONNRESET after dispatching P7A-01 worker 2')
              }
              return { ok: true, lines: [JSON.stringify({ sale_id: 's1', invoice_number: 'INV-000001', invoice_seq: 1, total_amount: 55, amount_paid: 55, payment_method: 'cash', payment_status: 'paid', line_count: 1, created_at: '2026-12-18T09:20:00Z', replayed: false })] }
            },
            terminateAndWait: async () => undefined,
            close: async () => undefined,
          }),
        }),
      /needs_manual_review/,
    )

    const registry = new Phase7RunRegistry(registryDir)
    const states = registry.listRunStates()
    assert.equal(states.length, 1)
    assert.equal(states[0].status, 'needs_manual_review')

    // Subsequent Track A run MUST fail closed while ambiguous item is pending manual review.
    await assert.rejects(
      () =>
        runPhase7TrackA({
          runId: 'next-run-blocked',
          runtimeDir,
          registryDir,
          openSession: async () => {
            throw new Error('must stay blocked before preflight')
          },
        }),
      /pending_manual_review|needs_manual_review|awaiting manual review/,
    )

    // Resolving the ambiguous commit unlocks registry gate cleanly.
    const pendingKey = Object.keys(states[0].ambiguousCommits)[0]
    const resolved = resolveAmbiguousCommit(states[0], pendingKey, {
      kind: 'confirmed_aborted_manual_signoff',
      reviewerNote: 'Verified read-only zero row committed on wpqhaudrhvbulfejmvkk',
    })
    registry.writeRunState(resolved)
    assert.equal(registry.listRunStates()[0].status, 'completed')
    assert.equal(
      registry.canStartRun({
        runId: 'fresh-run-after-review',
        track: 'track_a_postgres',
        targetRef: 'wpqhaudrhvbulfejmvkk',
        maxConcurrency: 1,
        workerTimeoutMs: 5000,
        workers: [
          {
            workerId: 'w1',
            businessId: TRACK_A_BUSINESS_A_ID,
            idempotencyKey: buildPhase7Uuid({ track: 'a', runTag: 2, kind: '04', sequence: 99 }),
            payloadHash: 'a'.repeat(64),
          },
        ],
      }).ok,
      true,
    )
  })
})

describe('P7A-06 PostgreSQL lock-wait observation & safe failure cleanup', () => {
  function makeObserverSession(
    onQuery: (sql: string, pollIndex: number) => Promise<readonly string[]>,
    isVerified = true,
  ): PsqlSessionLike {
    let polls = 0
    return {
      isIdentityVerified: isVerified,
      pid: 7001,
      isClosed: false,
      queryReadOnly: async (sql) => {
        polls += 1
        return onQuery(sql, polls)
      },
      execWrite: async () => ({ ok: true, lines: [] }),
      terminateAndWait: async () => undefined,
      close: async () => undefined,
    }
  }

  it('identifies target backend waiting on expected blocker while ignoring unrelated blockers', async () => {
    const responses = [
      ['3100|active|||'],
      ['3100|active|Lock|tuple|9999'],
      ['3100|active|Client|ClientRead|2100'],
      ['3100|active|Lock|transactionid|9999,2100'],
    ]
    const observer = makeObserverSession(async (sql, poll) => {
      assert.match(sql, /WHERE a\.pid = 3100;/)
      assert.match(sql, /pg_blocking_pids/)
      return responses[poll - 1]
    })

    let fakeNow = 1_000
    const observed = await observeBlockingLockWait({
      observerSession: observer,
      targetPid: 3100,
      expectedBlockerPid: 2100,
      timeoutMs: 3_500,
      pollIntervalMs: 50,
      delay: async (ms) => {
        fakeNow += ms
      },
      clockMs: () => fakeNow,
    })

    assert.equal(observed.targetPid, 3100)
    assert.equal(observed.blockerPid, 2100)
    assert.equal(observed.waitEvent, 'transactionid')
    assert.deepEqual(observed.blockingPids, [9999, 2100])
  })

  it('rejects unrelated lock wait at bounded deadline and validates parser/unverified observer failures', async () => {
    assert.equal(parseLockObservationLines(['3100|active|Lock|tuple|8888'], 3100, 2100), null)

    const unrelatedObserver = makeObserverSession(async () => ['3100|active|Lock|tuple|8888'])
    let fakeNow = 0
    await assert.rejects(
      () =>
        observeBlockingLockWait({
          observerSession: unrelatedObserver,
          targetPid: 3100,
          expectedBlockerPid: 2100,
          timeoutMs: 200,
          pollIntervalMs: 50,
          delay: async (ms) => {
            fakeNow += ms
          },
          clockMs: () => fakeNow,
        }),
      /Timed out after 200ms waiting to observe pid 3100 blocked by adjustment pid 2100/,
    )

    // No wait before deadline
    const neverBlocked = makeObserverSession(async () => ['3100|active|||'])
    let now2 = 0
    await assert.rejects(
      () =>
        observeBlockingLockWait({
          observerSession: neverBlocked,
          targetPid: 3100,
          expectedBlockerPid: 2100,
          timeoutMs: 100,
          pollIntervalMs: 25,
          delay: async (ms) => {
            now2 += ms
          },
          clockMs: () => now2,
        }),
      /Timed out after 100ms/,
    )

    // Observer query error
    const failingObserver = makeObserverSession(async () => {
      throw new Error('observer connection reset')
    })
    await assert.rejects(
      () =>
        observeBlockingLockWait({
          observerSession: failingObserver,
          targetPid: 3100,
          expectedBlockerPid: 2100,
          timeoutMs: 500,
          pollIntervalMs: 50,
        }),
      /observer connection reset/,
    )

    // Unverified observer rejected fail-closed
    const unverifiedObserver = makeObserverSession(async () => ['3100|active|Lock|tuple|2100'], false)
    await assert.rejects(
      () =>
        observeBlockingLockWait({
          observerSession: unverifiedObserver,
          targetPid: 3100,
          expectedBlockerPid: 2100,
          timeoutMs: 500,
          pollIntervalMs: 50,
        }),
      /server identity verification/,
    )

    // Cancellation signal aborts observer
    const ac = new AbortController()
    const slowObserver = makeObserverSession(async () => ['3100|active|||'])
    const obsPromise = observeBlockingLockWait({
      observerSession: slowObserver,
      targetPid: 3100,
      expectedBlockerPid: 2100,
      timeoutMs: 3_500,
      pollIntervalMs: 50,
      delay: async () => {
        ac.abort()
      },
      signal: ac.signal,
    })
    await assert.rejects(() => obsPromise, /aborted/)

    // Reject timeout >= 5000ms to protect 5s DB lock_timeout
    await assert.rejects(
      () =>
        observeBlockingLockWait({
          observerSession: makeObserverSession(async () => []),
          targetPid: 3100,
          expectedBlockerPid: 2100,
          timeoutMs: 5_000,
          pollIntervalMs: 50,
        }),
      /strictly between 0 and 5000ms/,
    )
  })

  it('cancels P7A-06 worker, awaits settlement before rollback/close, and preserves manual-review gate on lock-wait timeout', async () => {
    const dir = makeTempDir('p7-06-timeout-cleanup-')
    const runtimeDir = join(dir, 'auth')
    const registryDir = join(dir, 'runs')
    seedVerifiedCache(runtimeDir)

    const mockDb = createInMemoryTrackADb({ p7a04ConflictWinnerQty: 1 })
    const events: string[] = []
    let fakeClock = 0

    await assert.rejects(
      () =>
        runPhase7TrackA({
          runId: 'p7a06-timeout-test',
          runtimeDir,
          registryDir,
          timestampAdvanceMs: 0,
          lockObservationTimeoutMs: 120,
          lockPollIntervalMs: 30,
          clockMs: () => fakeClock,
          delayMs: async (ms) => {
            fakeClock += ms
          },
          openSession: async (label) => {
            if (label === 'p7a06-restock-holder') {
              const base = mockDb.makeSession(label)
              return {
                ...base,
                execWrite: async (sql, opts) => {
                  if (sql.trim().startsWith('COMMIT;')) {
                    events.push('HOLDER_UNEXPECTED_COMMIT')
                  } else if (sql.trim().startsWith('ROLLBACK;')) {
                    events.push('holder_rollback')
                  }
                  return base.execWrite(sql, opts)
                },
                close: async () => {
                  events.push('holder_close')
                  return base.close()
                },
              }
            }
            if (label === 'p7a06-lock-observer') {
              return {
                isIdentityVerified: true,
                pid: 8881,
                isClosed: false,
                queryReadOnly: async () => ['2099|active|Lock|tuple|99999'],
                execWrite: async () => ({ ok: true, lines: [] }),
                terminateAndWait: async () => undefined,
                close: async () => {
                  events.push('observer_close')
                },
              }
            }
            if (label === 'p7a06-timeout-test-p7a06') {
              return {
                isIdentityVerified: true,
                pid: 2099,
                isClosed: false,
                queryReadOnly: async () => [],
                execWrite: async (_sql, opts) =>
                  new Promise<PsqlExecutionResult>((_res, rej) => {
                    opts?.signal?.addEventListener(
                      'abort',
                      () => {
                        events.push('sale_worker_aborted')
                        rej(new Error('sale aborted after observe timeout'))
                      },
                      { once: true },
                    )
                  }),
                terminateAndWait: async () => undefined,
                close: async () => {
                  events.push('sale_worker_close')
                },
              }
            }
            return mockDb.makeSession(label)
          },
        }),
      /Timed out after 120ms waiting to observe pid 2099/,
    )

    // Adjustment transaction must NEVER commit without positive lock confirmation.
    assert.equal(events.includes('HOLDER_UNEXPECTED_COMMIT'), false)
    // Worker settlement and close MUST happen before holder rollback/close and observer close.
    const workerAbortIdx = events.indexOf('sale_worker_aborted')
    const workerCloseIdx = events.indexOf('sale_worker_close')
    const rollbackIdx = events.indexOf('holder_rollback')
    const holderCloseIdx = events.indexOf('holder_close')
    const observerCloseIdx = events.indexOf('observer_close')
    assert.ok(workerAbortIdx >= 0)
    assert.ok(workerCloseIdx > workerAbortIdx)
    assert.ok(rollbackIdx > workerCloseIdx)
    assert.ok(observerCloseIdx > workerCloseIdx)
    assert.ok(holderCloseIdx > rollbackIdx)

    // Registry MUST preserve manual-review gate since record_sale was already dispatched before cancellation.
    const registry = new Phase7RunRegistry(registryDir)
    const p7a06State = registry.listRunStates().find((s) => s.runId === 'p7a06-timeout-test-p7a06')
    assert.ok(p7a06State)
    assert.equal(p7a06State.status, 'needs_manual_review')
  })
})

describe('Holder COMMIT state tracking & ambiguous COMMIT recovery (P7A-02 / P7A-06 / P7A-07)', () => {
  it('tracks not_dispatched, confirmed_committed, confirmed_rolled_back, and blocks retry on commit_dispatched_unknown', async () => {
    const dir = makeTempDir('p7-holder-unit-')
    const registry = new Phase7RunRegistry(join(dir, 'runs'))
    const key1 = buildPhase7Uuid({ track: 'a', runTag: 2, kind: '04', sequence: 6 })
    const hash1 = computeSalePayloadHash({
      businessId: TRACK_A_BUSINESS_A_ID,
      actorUserId: '5c939e76-68cc-4f65-b16b-f41e36cbc2ed',
      idempotencyKey: key1,
      paymentMethod: 'upi',
      items: [{ product_id: TRACK_A_PRODUCTS[0].id, quantity: '1.000' }],
      note: 'holder-commit-test',
    })

    // 1. Confirmed COMMIT
    const tCommit = new HolderTransactionTracker({
      registry,
      runId: 'unit-holder-commit',
      workerId: 'w-commit',
      businessId: TRACK_A_BUSINESS_A_ID,
      idempotencyKey: key1,
      payloadHash: hash1,
      now: () => '2026-12-18T10:00:00.000Z',
    })
    assert.equal(tCommit.state, 'not_dispatched')
    await tCommit.commit(async () => ({ ok: true, lines: ['COMMIT_CONFIRMED'] }))
    assert.equal(tCommit.state, 'confirmed_committed')
    tCommit.finalizeAfterClose(true)
    const committedState = registry.listRunStates().find((s) => s.runId === 'unit-holder-commit')
    assert.equal(committedState?.status, 'completed')
    assert.deepEqual(committedState?.ambiguousCommits, {})

    // 2. Confirmed ROLLBACK (only after transaction opened AND explicit ROLLBACK_CONFIRMED)
    const key2 = buildPhase7Uuid({ track: 'a', runTag: 2, kind: '04', sequence: 20 })
    const tRollback = new HolderTransactionTracker({
      registry,
      runId: 'unit-holder-rollback',
      workerId: 'w-rollback',
      businessId: TRACK_A_BUSINESS_A_ID,
      idempotencyKey: key2,
      payloadHash: hash1,
      now: () => '2026-12-18T10:01:00.000Z',
    })
    tRollback.markTransactionOpened()
    await tRollback.rollback(
      async () => ({ ok: true, lines: ['ROLLBACK_CONFIRMED'] }),
      { requireConfirmedOutput: true },
    )
    assert.equal(tRollback.state, 'confirmed_rolled_back')
    tRollback.finalizeAfterClose(true, { expectedIntentionalRollback: true })
    assert.equal(registry.listRunStates().find((s) => s.runId === 'unit-holder-rollback')?.status, 'completed')

    // 2b. Unconfirmed ROLLBACK / missing ROLLBACK_CONFIRMED must stay unresolved (NEVER confirmed_rolled_back)
    const key2b = buildPhase7Uuid({ track: 'a', runTag: 2, kind: '04', sequence: 21 })
    const tUnconfirmedRb = new HolderTransactionTracker({
      registry,
      runId: 'unit-holder-unconfirmed-rb',
      workerId: 'w-unconfirmed-rb',
      businessId: TRACK_A_BUSINESS_A_ID,
      idempotencyKey: key2b,
      payloadHash: hash1,
      now: () => '2026-12-18T10:01:30.000Z',
    })
    tUnconfirmedRb.markTransactionOpened()
    await tUnconfirmedRb.rollback(async () => ({ ok: true, lines: [] }))
    assert.equal(tUnconfirmedRb.state, 'unresolved_connection_loss')
    tUnconfirmedRb.finalizeAfterClose(false)
    const unconfirmedRbState = registry.listRunStates().find((s) => s.runId === 'unit-holder-unconfirmed-rb')
    assert.equal(unconfirmedRbState?.status, 'needs_manual_review')
    assert.equal(unconfirmedRbState?.workers['w-unconfirmed-rb']?.status, 'unresolved')
    assert.equal(unconfirmedRbState?.ambiguousCommits[key2b]?.resolutionStatus, 'pending_manual_review')

    // 3. Incomplete output after COMMIT dispatch -> commit_dispatched_unknown + AmbiguousCommitRecord + no retry
    const key3 = buildPhase7Uuid({ track: 'a', runTag: 2, kind: '04', sequence: 19 })
    const tIncomplete = new HolderTransactionTracker({
      registry,
      runId: 'unit-holder-incomplete',
      workerId: 'w-incomplete',
      businessId: TRACK_A_BUSINESS_A_ID,
      idempotencyKey: key3,
      payloadHash: hash1,
      now: () => '2026-12-18T10:02:00.000Z',
    })
    await assert.rejects(
      () => tIncomplete.commit(async () => ({ ok: true, lines: [] })),
      /Incomplete output after COMMIT dispatch/,
    )
    assert.equal(tIncomplete.state, 'commit_dispatched_unknown')
    // Must never allow retrying COMMIT once dispatched
    await assert.rejects(
      () => tIncomplete.commit(async () => ({ ok: true, lines: ['COMMIT_CONFIRMED'] })),
      /cannot dispatch COMMIT in state "commit_dispatched_unknown"/,
    )
    tIncomplete.finalizeAfterClose(true)
    const ambigRun = registry.listRunStates().find((s) => s.runId === 'unit-holder-incomplete')
    assert.equal(ambigRun?.status, 'needs_manual_review')
    const rec = ambigRun?.ambiguousCommits[key3]
    assert.ok(rec)
    assert.equal(rec.businessId, TRACK_A_BUSINESS_A_ID)
    assert.equal(rec.idempotencyKey, key3)
    assert.equal(rec.payloadHash, hash1)
    assert.equal(rec.resolutionStatus, 'pending_manual_review')
  })

  it('requires explicit ROLLBACK_CONFIRMED for confirmed_rolled_back and keeps connection loss before COMMIT unresolved', async () => {
    // Part A: Healthy holder confirms ROLLBACK_CONFIRMED after pre-COMMIT failure -> confirmed_rolled_back
    const dirOkRb = makeTempDir('p7-holder-explicit-rb-')
    const runtimeOkRb = join(dirOkRb, 'auth')
    const registryOkRb = join(dirOkRb, 'runs')
    seedVerifiedCache(runtimeOkRb)

    const mockOkRb = createInMemoryTrackADb({ p7a04ConflictWinnerQty: 1 })
    await assert.rejects(
      () =>
        runPhase7TrackA({
          runId: 'explicit-rb',
          runtimeDir: runtimeOkRb,
          registryDir: registryOkRb,
          delayMs: async () => undefined,
          timestampAdvanceMs: 0,
          lockObservationTimeoutMs: 2_000,
          lockPollIntervalMs: 5,
          openSession: async (label) => {
            if (label === 'p7a07-ts-t1') {
              const base = mockOkRb.makeSession(label)
              return {
                ...base,
                execWrite: async (sql, opts) => {
                  if (sql.includes('public.record_sale')) {
                    throw new Error('Pre-COMMIT validation failure while session stays connected')
                  }
                  // ROLLBACK still runs against healthy PostgreSQL session and returns ROLLBACK_CONFIRMED
                  return base.execWrite(sql, opts)
                },
              }
            }
            return mockOkRb.makeSession(label)
          },
        }),
      /Pre-COMMIT validation failure/,
    )
    const explicitRbState = new Phase7RunRegistry(registryOkRb)
      .listRunStates()
      .find((s) => s.runId === 'explicit-rb-p7a07a-holder')
    assert.equal(explicitRbState?.status, 'failed')
    assert.deepEqual(explicitRbState?.ambiguousCommits, {})
    assert.match(explicitRbState?.workers['p7a07a-holder-t1']?.detail ?? '', /commitState=confirmed_rolled_back/)

    // Part B: Unexpected connection loss while transaction is open (before COMMIT, no ROLLBACK_CONFIRMED)
    // MUST remain unresolved (NEVER labeled confirmed_rolled_back) and block restart until reconciled.
    const dirLoss = makeTempDir('p7-holder-precommit-loss-')
    const runtimeLoss = join(dirLoss, 'auth')
    const registryLoss = join(dirLoss, 'runs')
    seedVerifiedCache(runtimeLoss)

    const mockLoss = createInMemoryTrackADb({ p7a04ConflictWinnerQty: 1 })
    let t1CommitCalled = false
    const key07a = buildPhase7Uuid({ track: 'a', runTag: 2, kind: '04', sequence: 19 })

    await assert.rejects(
      () =>
        runPhase7TrackA({
          runId: 'precommit-connloss',
          runtimeDir: runtimeLoss,
          registryDir: registryLoss,
          delayMs: async () => undefined,
          timestampAdvanceMs: 0,
          lockObservationTimeoutMs: 2_000,
          lockPollIntervalMs: 5,
          openSession: async (label) => {
            if (label === 'p7a07-ts-t1') {
              const base = mockLoss.makeSession(label)
              let lost = false
              return {
                ...base,
                execWrite: async (sql, opts) => {
                  if (sql.includes('public.record_sale')) {
                    lost = true
                    throw new Error('ECONNRESET while T1 transaction was open before COMMIT')
                  }
                  if (sql.trim().startsWith('COMMIT;')) {
                    t1CommitCalled = true
                  }
                  if (lost) {
                    throw new Error('psql session closed; delayed server-side rollback unconfirmed')
                  }
                  return base.execWrite(sql, opts)
                },
                close: async () => {
                  throw new Error('socket already closed')
                },
              }
            }
            return mockLoss.makeSession(label)
          },
        }),
      /ECONNRESET while T1 transaction was open/,
    )

    assert.equal(t1CommitCalled, false)
    const lossRegistry = new Phase7RunRegistry(registryLoss)
    const lossState = lossRegistry.listRunStates().find((s) => s.runId === 'precommit-connloss-p7a07a-holder')
    assert.ok(lossState)
    assert.equal(lossState.status, 'needs_manual_review')
    assert.equal(lossState.workers['p7a07a-holder-t1']?.status, 'unresolved')
    assert.equal(lossState.workers['p7a07a-holder-t1']?.cleanedUp, false)
    assert.match(lossState.workers['p7a07a-holder-t1']?.detail ?? '', /commitState=unresolved_connection_loss/)
    assert.equal(lossState.workers['p7a07a-holder-t1']?.detail?.includes('confirmed_rolled_back'), false)
    assert.equal(lossState.ambiguousCommits[key07a]?.resolutionStatus, 'pending_manual_review')

    // Restart MUST stay blocked while delayed/unconfirmed rollback is unresolved.
    await assert.rejects(
      () =>
        runPhase7TrackA({
          runId: 'precommit-connloss-restart',
          runtimeDir: runtimeLoss,
          registryDir: registryLoss,
          openSession: async () => {
            throw new Error('must remain blocked while unconfirmed rollback is pending reconciliation')
          },
        }),
      /pending manual review|unresolved|cannot issue a new idempotency key/i,
    )

    // Operator reconciles after verifying PostgreSQL server aborted the open transaction.
    const reconciledLoss = resolveAmbiguousCommit(lossState, key07a, {
      kind: 'confirmed_aborted_manual_signoff',
      reviewerNote: 'Verified pg_stat_activity closed and 0 rows for key 19 after delayed rollback',
    })
    lossRegistry.writeRunState(reconciledLoss)
    assert.equal(
      lossRegistry.listRunStates().find((s) => s.runId === 'precommit-connloss-p7a07a-holder')?.status,
      'completed',
    )
  })

  it('preserves pending_manual_review for non-idempotent P7A-06 adjustment COMMIT disconnect without retrying', async () => {
    const dir = makeTempDir('p7-holder-06-ambig-')
    const runtimeDir = join(dir, 'auth')
    const registryDir = join(dir, 'runs')
    seedVerifiedCache(runtimeDir)

    const mockDb = createInMemoryTrackADb({ p7a04ConflictWinnerQty: 1 })
    const restockCorrelationKey = buildPhase7Uuid({ track: 'a', runTag: 2, kind: '04', sequence: 90 })
    let adjustCalls = 0
    let commitCalls = 0

    await assert.rejects(
      () =>
        runPhase7TrackA({
          runId: 'p7a06-ambig',
          runtimeDir,
          registryDir,
          workerTimeoutMs: 1_000,
          cancelGraceMs: 100,
          delayMs: async () => undefined,
          timestampAdvanceMs: 0,
          lockObservationTimeoutMs: 2_000,
          lockPollIntervalMs: 5,
          openSession: async (label) => {
            if (label === 'p7a06-restock-holder') {
              const base = mockDb.makeSession(label)
              return {
                ...base,
                execWrite: async (sql, opts) => {
                  if (sql.includes('adjust_inventory_stock')) {
                    adjustCalls += 1
                  }
                  if (sql.trim().startsWith('COMMIT;')) {
                    commitCalls += 1
                    throw new Error('ECONNRESET during P7A-06 adjust_inventory_stock COMMIT')
                  }
                  return base.execWrite(sql, opts)
                },
              }
            }
            return mockDb.makeSession(label)
          },
        }),
      /ECONNRESET during P7A-06 adjust_inventory_stock COMMIT/,
    )

    assert.equal(adjustCalls, 1)
    assert.equal(commitCalls, 1)
    assert.equal(mockDb.getActiveLockWaitersCount(), 0)
    assert.equal(mockDb.getBlockedSalePid(), null)
    const registry = new Phase7RunRegistry(registryDir)
    const adjState = registry.listRunStates().find((s) => s.runId === 'p7a06-ambig-p7a06-restock')
    assert.ok(adjState)
    assert.equal(adjState.status, 'needs_manual_review')
    const adjAmbig = adjState.ambiguousCommits[restockCorrelationKey]
    assert.ok(adjAmbig)
    assert.equal(adjAmbig.resolutionStatus, 'pending_manual_review')
    assert.match(adjAmbig.reason, /NON-IDEMPOTENT ADJUSTMENT/)
    assert.match(adjAmbig.reason, /no database idempotency_key/)

    // Subsequent execution MUST stay blocked without auto-retrying the non-idempotent adjustment.
    await assert.rejects(
      () =>
        runPhase7TrackA({
          runId: 'p7a06-ambig-restart',
          runtimeDir,
          registryDir,
          openSession: async () => {
            throw new Error('must remain blocked while non-idempotent P7A-06 adjustment awaits manual inspection')
          },
        }),
      /pending manual review|unresolved|cannot issue a new idempotency key/i,
    )
  })

  it('persists AmbiguousCommitRecord on disconnect during COMMIT (P7A-02) and blocks restart until resolved', async () => {
    const dir = makeTempDir('p7-holder-p7a02-drop-')
    const runtimeDir = join(dir, 'auth')
    const registryDir = join(dir, 'runs')
    seedVerifiedCache(runtimeDir)

    const mockDb = createInMemoryTrackADb({ p7a04ConflictWinnerQty: 1 })
    let commitAttempts = 0
    const p7a02Key = buildPhase7Uuid({ track: 'a', runTag: 2, kind: '04', sequence: 6 })
    const expectedHash = computeSalePayloadHash({
      businessId: TRACK_A_BUSINESS_A_ID,
      actorUserId: '5c939e76-68cc-4f65-b16b-f41e36cbc2ed',
      idempotencyKey: p7a02Key,
      paymentMethod: 'upi',
      items: [{ product_id: TRACK_A_PRODUCTS[0].id, quantity: '1.000' }],
      note: 'phase7|run=p7a02-drop|worker=p7a02-b7a|case=P7A-02',
    })

    await assert.rejects(
      () =>
        runPhase7TrackA({
          runId: 'p7a02-drop',
          runtimeDir,
          registryDir,
          delayMs: async () => undefined,
          openSession: async (label) => {
            if (label === 'p7a02-holder-b7a') {
              const base = mockDb.makeSession(label)
              return {
                ...base,
                execWrite: async (sql, opts) => {
                  if (sql.trim().startsWith('COMMIT;')) {
                    commitAttempts += 1
                    throw new Error('ECONNRESET during P7A-02 holder COMMIT')
                  }
                  return base.execWrite(sql, opts)
                },
              }
            }
            return mockDb.makeSession(label)
          },
        }),
      /ECONNRESET during P7A-02 holder COMMIT/,
    )

    assert.equal(commitAttempts, 1)
    const registry = new Phase7RunRegistry(registryDir)
    const holderState = registry.listRunStates().find((s) => s.runId === 'p7a02-drop-p7a02-holder')
    assert.ok(holderState)
    assert.equal(holderState.status, 'needs_manual_review')
    assert.equal(holderState.workers['p7a02-holder-b7a']?.status, 'ambiguous')
    assert.match(holderState.workers['p7a02-holder-b7a']?.detail ?? '', /commitState=commit_dispatched_unknown/)

    const ambig = holderState.ambiguousCommits[p7a02Key]
    assert.ok(ambig)
    assert.equal(ambig.businessId, TRACK_A_BUSINESS_A_ID)
    assert.equal(ambig.idempotencyKey, p7a02Key)
    assert.equal(ambig.payloadHash, expectedHash)
    assert.equal(ambig.resolutionStatus, 'pending_manual_review')

    // Restart with a DIFFERENT runId MUST still be blocked before opening any DB session.
    await assert.rejects(
      () =>
        runPhase7TrackA({
          runId: 'p7a02-drop-restart',
          runtimeDir,
          registryDir,
          openSession: async () => {
            throw new Error('must never open PostgreSQL session while holder commit is unresolved')
          },
        }),
      /pending manual review|unresolved|cannot issue a new idempotency key/i,
    )

    // Reconcile the persisted ambiguous holder record and confirm registry gate clears.
    const reconciled = resolveAmbiguousCommit(holderState, p7a02Key, {
      kind: 'committed_verified',
      saleId: '9a1e700a-0099-4000-8000-000000000006',
      reviewerNote: 'Read-only check confirmed INV-000006 committed on wpqhaudrhvbulfejmvkk',
    })
    registry.writeRunState(reconciled)
    assert.equal(
      registry.listRunStates().find((s) => s.runId === 'p7a02-drop-p7a02-holder')?.status,
      'completed',
    )
    assert.equal(
      registry.canStartRun({
        runId: 'p7a02-drop-restart',
        track: 'track_a_postgres',
        targetRef: 'wpqhaudrhvbulfejmvkk',
        maxConcurrency: 1,
        workerTimeoutMs: 5000,
        workers: [
          {
            workerId: 'w-next',
            businessId: TRACK_A_BUSINESS_A_ID,
            idempotencyKey: buildPhase7Uuid({ track: 'a', runTag: 2, kind: '04', sequence: 99 }),
            payloadHash: expectedHash,
          },
        ],
      }).ok,
      true,
    )
  })

  it('persists AmbiguousCommitRecord on disconnect during P7A-07(a) COMMIT and blocks restart', async () => {
    const dir = makeTempDir('p7-holder-07a-drop-')
    const runtimeDir = join(dir, 'auth')
    const registryDir = join(dir, 'runs')
    seedVerifiedCache(runtimeDir)

    const mockDb = createInMemoryTrackADb({ p7a04ConflictWinnerQty: 1 })
    const key07a = buildPhase7Uuid({ track: 'a', runTag: 2, kind: '04', sequence: 19 })

    await assert.rejects(
      () =>
        runPhase7TrackA({
          runId: 'p7a07a-drop',
          runtimeDir,
          registryDir,
          delayMs: async () => undefined,
          timestampAdvanceMs: 0,
          lockObservationTimeoutMs: 2_000,
          lockPollIntervalMs: 5,
          openSession: async (label) => {
            if (label === 'p7a07-ts-t1') {
              const base = mockDb.makeSession(label)
              return {
                ...base,
                execWrite: async (sql, opts) => {
                  if (sql.trim().startsWith('COMMIT;')) {
                    return { ok: true, lines: [] } // Incomplete COMMIT output (missing COMMIT_CONFIRMED)
                  }
                  return base.execWrite(sql, opts)
                },
              }
            }
            return mockDb.makeSession(label)
          },
        }),
      /Incomplete output after COMMIT dispatch/,
    )

    const registry = new Phase7RunRegistry(registryDir)
    const state = registry.listRunStates().find((s) => s.runId === 'p7a07a-drop-p7a07a-holder')
    assert.ok(state)
    assert.equal(state.status, 'needs_manual_review')
    assert.equal(state.ambiguousCommits[key07a]?.resolutionStatus, 'pending_manual_review')

    await assert.rejects(
      () =>
        runPhase7TrackA({
          runId: 'p7a07a-restart',
          runtimeDir,
          registryDir,
          openSession: async () => {
            throw new Error('must remain blocked while P7A-07a COMMIT outcome is unresolved')
          },
        }),
      /pending manual review|unresolved|cannot issue a new idempotency key/i,
    )
  })

  it('settles mock P7A-06 lock-wait promises immediately on AbortSignal or terminateAndWait with zero leaked waiters', async () => {
    const mockDb = createInMemoryTrackADb({ p7a04ConflictWinnerQty: 1 })
    const holder = mockDb.makeSession('holder-06-lock')
    const saleSql = buildRecordSaleCallSql({
      businessId: TRACK_A_BUSINESS_A_ID,
      actorUserId: '5c939e76-68cc-4f65-b16b-f41e36cbc2ed',
      idempotencyKey: buildPhase7Uuid({ track: 'a', runTag: 2, kind: '04', sequence: 81 }),
      paymentMethod: 'cash',
      items: [{ product_id: TRACK_A_PRODUCTS[2].id, quantity: '1.000' }],
      note: 'mock-lock-cancel-regression',
    })
    const adjustSql = buildAdjustStockCallSql({
      actorUserId: '5c939e76-68cc-4f65-b16b-f41e36cbc2ed',
      productId: TRACK_A_PRODUCTS[2].id,
      quantityDelta: '5.000',
      movementType: 'restock',
      note: 'mock-lock-cancel-holder',
    })

    await holder.execWrite(`BEGIN READ WRITE;\n${adjustSql}`)

    // 1. AbortSignal cancels blocked worker cleanly without polling timers
    const workerAbort = mockDb.makeSession('waiter-abort')
    const ac = new AbortController()
    const abortWaitPromise = workerAbort.execWrite(`BEGIN READ WRITE;\n${saleSql}\nCOMMIT;`, { signal: ac.signal })
    assert.equal(mockDb.getActiveLockWaitersCount(), 1)
    assert.equal(mockDb.getBlockedSalePid(), workerAbort.pid)
    ac.abort()
    await assert.rejects(() => abortWaitPromise, /aborted while waiting on P7A_REV_1 lock/)
    assert.equal(mockDb.getActiveLockWaitersCount(), 0)
    assert.equal(mockDb.getBlockedSalePid(), null)

    // 2. terminateAndWait() settles blocked worker cleanly and sets isClosed
    const workerTerm = mockDb.makeSession('waiter-term')
    const termWaitPromise = workerTerm.execWrite(`BEGIN READ WRITE;\n${saleSql}\nCOMMIT;`)
    assert.equal(mockDb.getActiveLockWaitersCount(), 1)
    assert.equal(mockDb.getBlockedSalePid(), workerTerm.pid)
    await workerTerm.terminateAndWait()
    await assert.rejects(() => termWaitPromise, /terminated via terminateAndWait/)
    assert.equal(workerTerm.isClosed, true)
    assert.equal(mockDb.getActiveLockWaitersCount(), 0)
    assert.equal(mockDb.getBlockedSalePid(), null)

    // 3. Holder ROLLBACK wakes waiter cleanly with zero leaked handles
    await holder.execWrite("ROLLBACK;\nSELECT 'ROLLBACK_CONFIRMED';")
    await holder.close()
    assert.equal(mockDb.getActiveLockWaitersCount(), 0)
  })

  it('closes first session and avoids phantom running state if paired observer openSession fails in P7A-06 or P7A-07b', async () => {
    // Part A: P7A-06 observer openSession failure closes restock holder session cleanly
    const dir06 = makeTempDir('p7-06-open-fail-')
    const runtime06 = join(dir06, 'auth')
    const registry06Dir = join(dir06, 'runs')
    seedVerifiedCache(runtime06)
    const mockDb06 = createInMemoryTrackADb({ p7a04ConflictWinnerQty: 1 })
    let restockClosedOnObsFail = false

    await assert.rejects(
      () =>
        runPhase7TrackA({
          runId: 'obs06-open-fail',
          runtimeDir: runtime06,
          registryDir: registry06Dir,
          delayMs: async () => undefined,
          timestampAdvanceMs: 0,
          openSession: async (label) => {
            if (label === 'p7a06-restock-holder') {
              const base = mockDb06.makeSession(label)
              return {
                ...base,
                close: async () => {
                  restockClosedOnObsFail = true
                  return base.close()
                },
              }
            }
            if (label === 'p7a06-lock-observer') {
              throw new Error('failed opening p7a06 observer')
            }
            return mockDb06.makeSession(label)
          },
        }),
      /failed opening p7a06 observer/,
    )
    assert.equal(restockClosedOnObsFail, true)
    assert.equal(
      new Phase7RunRegistry(registry06Dir).listRunStates().some((s) => s.status === 'running'),
      false,
    )

    // Part B: P7A-07b observer openSession failure closes rollbackSession and leaves zero running registry entries
    const dir07b = makeTempDir('p7-07b-open-fail-')
    const runtime07b = join(dir07b, 'auth')
    const registry07bDir = join(dir07b, 'runs')
    seedVerifiedCache(runtime07b)
    const mockDb07b = createInMemoryTrackADb({ p7a04ConflictWinnerQty: 1 })
    let rbSessionClosedOnObsFail = false

    await assert.rejects(
      () =>
        runPhase7TrackA({
          runId: 'obs07b-open-fail',
          runtimeDir: runtime07b,
          registryDir: registry07bDir,
          delayMs: async () => undefined,
          timestampAdvanceMs: 0,
          lockObservationTimeoutMs: 2_000,
          lockPollIntervalMs: 5,
          openSession: async (label) => {
            if (label === 'p7a07-rollback-holder') {
              const base = mockDb07b.makeSession(label)
              return {
                ...base,
                close: async () => {
                  rbSessionClosedOnObsFail = true
                  return base.close()
                },
              }
            }
            if (label === 'p7a07-observer') {
              throw new Error('failed opening p7a07b observer')
            }
            return mockDb07b.makeSession(label)
          },
        }),
      /failed opening p7a07b observer/,
    )
    assert.equal(rbSessionClosedOnObsFail, true)
    const reg07bStates = new Phase7RunRegistry(registry07bDir).listRunStates()
    assert.equal(reg07bStates.some((s) => s.status === 'running'), false)
    const holder07bState = reg07bStates.find((s) => s.runId === 'obs07b-open-fail-p7a07b-rollback')
    assert.equal(holder07bState?.status, 'failed')
    assert.equal(holder07bState?.workers['p7a07b-rollback-holder']?.cleanedUp, true)
  })
})
