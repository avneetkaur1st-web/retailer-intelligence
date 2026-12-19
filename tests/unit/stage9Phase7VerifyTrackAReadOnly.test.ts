// Local-only unit tests for Stage 9 Phase 7 Track A independent read-only verifier.
//
// Proves fail-closed behavior with ZERO PostgreSQL/network connections, ZERO
// credential-cache reads/writes, ZERO execWrite() calls, and strict read-only checks.

import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, it } from 'node:test'
import { VerifiedPsqlSession, type PsqlChildProcess } from '../../supabase/tests/stage9-phase7/psqlSession.ts'
import {
  DIRECT_POSTGRES_HOST,
  FORBIDDEN_LIVE_PROJECT_REF,
  ISOLATED_PROJECT_REF,
} from '../../supabase/tests/stage9-phase7/safetyGuards.ts'
import { type ReadOnlyPsqlSession } from '../../supabase/tests/stage9-phase7/trackAFinalVerify.ts'
import { TRACK_A_BUSINESS_A_ID, TRACK_A_BUSINESS_B_ID } from '../../supabase/tests/stage9-phase7/trackAFixtures.ts'
import {
  DEFAULT_EXPECTED_TRACK_A_RUN_ID,
  loadRunRegistryStatesReadOnly,
  verifyTrackAReadOnly,
} from '../../supabase/tests/stage9-phase7/verifyTrackAReadOnly.ts'
import { type Phase7RunState } from '../../supabase/tests/stage9-phase7/workerAndRecovery.ts'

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

const SUBRUN_DEFS: readonly {
  readonly suffix: string
  readonly businessId: string
  readonly workerId: string
  readonly detail: string
  readonly seq: number
  readonly extraWorker?: { readonly workerId: string; readonly detail: string; readonly seq: number }
}[] = [
  { suffix: '-p7a01', businessId: TRACK_A_BUSINESS_A_ID, workerId: 'p7a01-w1', detail: 'Committed INV-000001', seq: 1 },
  { suffix: '-p7a02-holder', businessId: TRACK_A_BUSINESS_A_ID, workerId: 'p7a02-holder-b7a', detail: 'commitState=confirmed_committed', seq: 6 },
  { suffix: '-p7a02-b7b', businessId: TRACK_A_BUSINESS_B_ID, workerId: 'p7a02-b7b-1', detail: 'Committed B7B INV-000001', seq: 7 },
  { suffix: '-p7a03-timeout', businessId: TRACK_A_BUSINESS_A_ID, workerId: 'p7a03-timeout-w1', detail: 'Observed expected SQLSTATE 55P03 lock_timeout', seq: 9 },
  { suffix: '-p7a03-retry', businessId: TRACK_A_BUSINESS_A_ID, workerId: 'p7a03-retry-w1', detail: 'Safe retry committed INV-000007', seq: 9 },
  { suffix: '-p7a04-seq', businessId: TRACK_A_BUSINESS_A_ID, workerId: 'p7a04-replay-after-commit', detail: 'P7A-04(a) committed replay matched.', seq: 9 },
  { suffix: '-p7a04c', businessId: TRACK_A_BUSINESS_A_ID, workerId: 'p7a04c-w1', detail: 'replayed=false', seq: 10 },
  {
    suffix: '-p7a04d',
    businessId: TRACK_A_BUSINESS_A_ID,
    workerId: 'p7a04d-qty1',
    detail: 'Loser rejected with 22023/idempotency_key_conflict',
    seq: 11,
    extraWorker: { workerId: 'p7a04d-qty2', detail: 'Winner committed INV-000009', seq: 11 },
  },
  { suffix: '-p7a05', businessId: TRACK_A_BUSINESS_A_ID, workerId: 'p7a05-w1', detail: 'Committed INV-000010', seq: 12 },
  { suffix: '-p7a06-restock', businessId: TRACK_A_BUSINESS_A_ID, workerId: 'p7a06-restock-holder', detail: 'commitState=confirmed_committed', seq: 90 },
  { suffix: '-p7a06', businessId: TRACK_A_BUSINESS_A_ID, workerId: 'p7a06-sale-w1', detail: 'Committed INV-000012', seq: 17 },
  { suffix: '-p7a07a-holder', businessId: TRACK_A_BUSINESS_A_ID, workerId: 'p7a07a-holder-t1', detail: 'commitState=confirmed_committed', seq: 19 },
  { suffix: '-p7a07-t2', businessId: TRACK_A_BUSINESS_A_ID, workerId: 'p7a07-t2-w1', detail: 'Committed INV-000013', seq: 18 },
  { suffix: '-p7a07b-rollback', businessId: TRACK_A_BUSINESS_A_ID, workerId: 'p7a07b-rollback-holder', detail: 'commitState=confirmed_rolled_back', seq: 20 },
  { suffix: '-p7a07-final', businessId: TRACK_A_BUSINESS_A_ID, workerId: 'p7a07-final-w2', detail: 'Committed INV-000015', seq: 22 },
]

function writeCompletedTrackARegistry(
  registryDir: string,
  runId = DEFAULT_EXPECTED_TRACK_A_RUN_ID,
  omitSuffix?: string,
): Record<string, string> {
  const snapshots: Record<string, string> = {}
  for (const def of SUBRUN_DEFS) {
    if (def.suffix === omitSuffix) continue
    const workers: Phase7RunState['workers'][string][] = [
      {
        workerId: def.workerId,
        businessId: def.businessId,
        idempotencyKey: `9a1e700a-0002-4000-8000-04${String(def.seq).padStart(10, '0')}`,
        status: 'succeeded',
        dispatched: def.suffix !== '-p7a07b-rollback',
        cleanedUp: true,
        reconciledByManualReview: false,
        startedAt: '2026-12-18T10:40:00.000Z',
        finishedAt: '2026-12-18T10:40:01.000Z',
        lateSettledAt: null,
        detail: def.detail,
      },
    ]
    if (def.extraWorker) {
      workers.push({
        workerId: def.extraWorker.workerId,
        businessId: def.businessId,
        idempotencyKey: `9a1e700a-0002-4000-8000-04${String(def.extraWorker.seq).padStart(10, '0')}`,
        status: 'succeeded',
        dispatched: true,
        cleanedUp: true,
        reconciledByManualReview: false,
        startedAt: '2026-12-18T10:40:00.000Z',
        finishedAt: '2026-12-18T10:40:01.000Z',
        lateSettledAt: null,
        detail: def.extraWorker.detail,
      })
    }
    const subRun: Phase7RunState = {
      runId: `${runId}${def.suffix}`,
      track: 'track_a_postgres',
      targetRef: ISOLATED_PROJECT_REF,
      status: 'completed',
      startedAt: '2026-12-18T10:40:00.000Z',
      finishedAt: '2026-12-18T10:40:01.000Z',
      workers: Object.fromEntries(workers.map((w) => [w.workerId, w])),
      ambiguousCommits: {},
    }
    const filePath = join(registryDir, `${subRun.runId}.json`)
    const serialized = `${JSON.stringify(subRun, null, 2)}\n`
    writeFileSync(filePath, serialized, { mode: 0o600 })
    snapshots[filePath] = serialized
  }
  return snapshots
}

function createFakePgEnv(dir: string): Record<string, string> {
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

function createMockReadOnlySessionFactory(overrides: {
  readonly isIdentityVerified?: boolean
  readonly conflictLine?: string
  readonly deepLine?: string
  readonly delightsLine?: string
  readonly finalLine?: string
  readonly queryError?: Error
} = {}) {
  const queriesSeen: string[] = []
  let closedCount = 0
  let openedCount = 0

  const openReadOnlySession = async (): Promise<ReadOnlyPsqlSession> => {
    openedCount += 1
    let closed = false
    const base: ReadOnlyPsqlSession = {
      isIdentityVerified: overrides.isIdentityVerified ?? true,
      pid: 4100 + openedCount,
      get isClosed() {
        return closed
      },
      async queryReadOnly(sql: string) {
        queriesSeen.push(sql)
        if (overrides.queryError) {
          throw overrides.queryError
        }
        if (sql.includes('s.invoice_seq = 9')) {
          return [overrides.conflictLine ?? '2.000|INV-000009']
        }
        if (sql.includes('invoiceFormatMismatches') || sql.includes('auth.users AS u')) {
          return [overrides.deepLine ?? '2|0|1:15:15:15:15:15|1:2:2:2:2:2|0|0|6:1:18:0|0|0']
        }
        if (sql.includes('delights') || sql.includes('9a1e5000-')) {
          return [overrides.delightsLine ?? '0|0|1|0|0|4|2']
        }
        if (sql.includes('business_invoice_counters')) {
          return [
            overrides.finalLine ??
              '2|7|2|15|2|17|18|25|87.000|2.000|53.000|49.000|5.000|0.000|96.000|0|0|0',
          ]
        }
        throw new Error(`Unexpected read-only SQL query: ${sql.slice(0, 80)}`)
      },
      async close() {
        closed = true
        closedCount += 1
      },
    }
    // Fail loudly if anything ever attempts to access execWrite or terminateAndWait!
    return new Proxy(base, {
      get(target, prop, receiver) {
        if (prop === 'execWrite' || prop === 'terminateAndWait') {
          throw new Error(`SECURITY VIOLATION: read-only verifier attempted to access "${String(prop)}"!`)
        }
        return Reflect.get(target, prop, receiver)
      },
    })
  }

  return {
    openReadOnlySession,
    get queriesSeen() {
      return queriesSeen
    },
    get closedCount() {
      return closedCount
    },
    get openedCount() {
      return openedCount
    },
  }
}

describe('verifyTrackAReadOnly — independent read-only Track A verification', () => {
  it('verifies completed Track A state strictly read-only without execWrite(), without credential caches, and without PII', async () => {
    const regDir = makeTempDir('p7-ro-ok-')
    const snapshots = writeCompletedTrackARegistry(regDir)
    const mock = createMockReadOnlySessionFactory()

    const report = await verifyTrackAReadOnly({
      registryDir: regDir,
      openReadOnlySession: mock.openReadOnlySession,
    })

    assert.equal(report.ok, true)
    assert.equal(report.mode, 'read_only')
    assert.equal(report.projectRef, ISOLATED_PROJECT_REF)
    assert.equal(report.registryVerified.expectedSubRunsVerified, 15)
    assert.equal(report.registryVerified.p7a04WinningConflictQty, 2)
    assert.equal(report.persistentBoundsVerified.p7aBulkFinalStock, '87.000')
    assert.equal(report.persistentBoundsVerified.sales, 17)
    assert.equal(report.persistentBoundsVerified.saleItems, 18)
    assert.equal(report.persistentBoundsVerified.totalMovements, 25)
    assert.equal(report.protectedDelightsCheck.zeroPhase7Contamination, true)
    assert.equal(report.protectedDelightsCheck.zeroPhase7NamespaceOverlap, true)
    assert.equal(report.protectedDelightsCheck.historicalPreservationProven, false)

    // Opened and closed read-only sessions cleanly (no leaked sessions)
    assert.equal(mock.openedCount, 2)
    assert.equal(mock.closedCount, 2)
    assert.equal(mock.queriesSeen.length, 4)
    for (const q of mock.queriesSeen) {
      assert.match(q.trim(), /^SELECT\b/i)
      assert.equal(/\b(INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE|record_sale|adjust_inventory_stock|RESET default_transaction_read_only)\b/i.test(q), false)
    }

    // Registry files were read-only and never modified
    for (const [path, original] of Object.entries(snapshots)) {
      assert.equal(readFileSync(path, 'utf8'), original)
    }

    // Output exposes no emails, passwords, tokens, or connection credentials
    const serializedReport = JSON.stringify(report)
    assert.equal(serializedReport.includes('@'), false)
    assert.equal(/password|pgpass|sb_secret|eyJ/i.test(serializedReport), false)
  })

  it('rejects wrong project ref, wrong PostgreSQL system_identifier, unverified sessions, and SQLSTATE 25006 write attempts', async () => {
    const regDir = makeTempDir('p7-ro-id-')
    const pgDir = makeTempDir('p7-ro-pg-')
    writeCompletedTrackARegistry(regDir)
    const pgEnv = createFakePgEnv(pgDir)

    // 1. Live project host rejected fail-closed before spawning psql
    await assert.rejects(
      () =>
        verifyTrackAReadOnly({
          registryDir: regDir,
          postgresEnv: { ...pgEnv, PGHOST: `db.${FORBIDDEN_LIVE_PROJECT_REF}.supabase.co` },
        }),
      /live project/,
    )

    // 2. Wrong server identity on VerifiedPsqlSession fails closed before any table query
    const wrongIdChild = (() => {
      const stdout = new EventEmitter()
      const stderr = new EventEmitter()
      const proc = new EventEmitter()
      const child: PsqlChildProcess = {
        stdin: {
          write: (chunk: string) => {
            if (chunk.includes('pg_control_system()')) {
              const sentinel = chunk.match(/SELECT '(__P7_STEP_\d+__)';/)?.[1]
              queueMicrotask(() => stdout.emit('data', Buffer.from(`123|9999999999999999999|postgres\n${sentinel}\n`, 'utf8')))
            }
            return true
          },
          end: () => undefined,
        },
        stdout,
        stderr,
        on: ((e: string, l: (...a: unknown[]) => void) => proc.on(e, l)) as PsqlChildProcess['on'],
        kill: () => {
          queueMicrotask(() => proc.emit('close', 143))
          return true
        },
      }
      return child
    })()

    await assert.rejects(
      () =>
        VerifiedPsqlSession.open({
          postgresEnv: pgEnv,
          spawnImpl: () => wrongIdChild,
        }),
      /system_identifier mismatch/,
    )

    // 3. Session with isIdentityVerified === false refused before any queryReadOnly SQL
    const unverifiedMock = createMockReadOnlySessionFactory({ isIdentityVerified: false })
    await assert.rejects(
      () =>
        verifyTrackAReadOnly({
          registryDir: regDir,
          openReadOnlySession: unverifiedMock.openReadOnlySession,
        }),
      /REFUSED read-only query on unverified PostgreSQL session/,
    )
    assert.equal(unverifiedMock.queriesSeen.length, 0)
    assert.equal(unverifiedMock.closedCount, 1)

    // 4. Attempting write SQL in VerifiedPsqlSession read-only mode (25006) throws and does not fall back to execWrite
    const readOnlyRejectChild = (() => {
      const stdout = new EventEmitter()
      const stderr = new EventEmitter()
      const proc = new EventEmitter()
      const writes: string[] = []
      const child: PsqlChildProcess & { writes: string[] } = {
        writes,
        stdin: {
          write: (chunk: string) => {
            writes.push(chunk)
            const sentinel = chunk.match(/SELECT '(__P7_STEP_\d+__)';/)?.[1]
            if (chunk.includes('pg_control_system()')) {
              queueMicrotask(() => stdout.emit('data', Buffer.from(`999|7719508020808222182|postgres\n${sentinel}\n`, 'utf8')))
            } else {
              queueMicrotask(() => {
                stderr.emit('data', Buffer.from('ERROR:  25006: cannot execute INSERT in a read-only transaction\n', 'utf8'))
                proc.emit('close', 3)
              })
            }
            return true
          },
          end: () => undefined,
        },
        stdout,
        stderr,
        on: ((e: string, l: (...a: unknown[]) => void) => proc.on(e, l)) as PsqlChildProcess['on'],
        kill: () => true,
      }
      return child
    })()

    const roSession = await VerifiedPsqlSession.open({
      postgresEnv: pgEnv,
      spawnImpl: () => readOnlyRejectChild,
    })
    assert.match(readOnlyRejectChild.writes[0], /SET SESSION default_transaction_read_only = on;/)
    await assert.rejects(
      () => roSession.queryReadOnly('INSERT INTO public.sales VALUES (default);'),
      /25006/,
    )
    assert.equal(readOnlyRejectChild.writes.some((w) => w.includes('RESET default_transaction_read_only')), false)
  })

  it('rejects missing/corrupt/incomplete/ambiguous run registry without creating directories', async () => {
    // 1. Missing registry directory must fail without creating it
    const nonexistentDir = join(makeTempDir('p7-ro-parent-'), 'missing-registry-dir')
    await assert.rejects(
      () =>
        verifyTrackAReadOnly({
          registryDir: nonexistentDir,
          openReadOnlySession: createMockReadOnlySessionFactory().openReadOnlySession,
        }),
      /does not exist/,
    )
    assert.equal(existsSync(nonexistentDir), false)

    // 2. Missing sub-run file fails
    const incompleteDir = makeTempDir('p7-ro-missing-sub-')
    writeCompletedTrackARegistry(incompleteDir, DEFAULT_EXPECTED_TRACK_A_RUN_ID, '-p7a05')
    await assert.rejects(
      () =>
        verifyTrackAReadOnly({
          registryDir: incompleteDir,
          openReadOnlySession: createMockReadOnlySessionFactory().openReadOnlySession,
        }),
      /Missing expected completed Track A registry entry "phase7-track-a-run1-p7a05"/,
    )

    // 3. Registry with needs_manual_review / ambiguousCommits fails BEFORE opening DB
    const ambigDir = makeTempDir('p7-ro-ambig-')
    writeCompletedTrackARegistry(ambigDir)
    const ambigStates = loadRunRegistryStatesReadOnly(ambigDir)
    const target = ambigStates.find((s) => s.runId === 'phase7-track-a-run1-p7a06-restock')!
    const mutated: Phase7RunState = {
      ...target,
      status: 'needs_manual_review',
      ambiguousCommits: {
        '9a1e700a-0002-4000-8000-04000000005a': {
          idempotencyKey: '9a1e700a-0002-4000-8000-04000000005a',
          businessId: TRACK_A_BUSINESS_A_ID,
          workerId: 'p7a06-restock-holder',
          payloadHash: 'a'.repeat(64),
          recordedAt: '2026-12-18T10:41:00.000Z',
          reason: 'ambiguous COMMIT',
          resolutionStatus: 'pending_manual_review',
          verifiedSaleId: null,
          reviewerNote: null,
        },
      },
    }
    writeFileSync(join(ambigDir, `${mutated.runId}.json`), JSON.stringify(mutated, null, 2))
    let dbOpenedOnBadRegistry = false
    await assert.rejects(
      () =>
        verifyTrackAReadOnly({
          registryDir: ambigDir,
          openReadOnlySession: async () => {
            dbOpenedOnBadRegistry = true
            throw new Error('must not open DB on ambiguous registry')
          },
        }),
      /not completed \(status=needs_manual_review\)/,
    )
    assert.equal(dbOpenedOnBadRegistry, false)
  })

  it('rejects missing DB records, incorrect stock balances, contaminated delights/Phase3 residue, and query errors', async () => {
    const regDir = makeTempDir('p7-ro-db-fail-')
    writeCompletedTrackARegistry(regDir)

    // 1. Registry/DB conflict winner mismatch -> fails closed
    const conflictMismatch = createMockReadOnlySessionFactory({ conflictLine: '1.000|INV-000009' })
    await assert.rejects(
      () => verifyTrackAReadOnly({ registryDir: regDir, openReadOnlySession: conflictMismatch.openReadOnlySession }),
      /Registry\/database mismatch on P7A-04\(d\)/,
    )
    assert.equal(conflictMismatch.closedCount, 1)

    // 2. Missing sales / wrong bulk stock in verifyFinalTrackAState -> fails closed
    const wrongStock = createMockReadOnlySessionFactory({
      finalLine: '2|7|2|15|2|17|18|25|88.000|2.000|53.000|49.000|5.000|0.000|96.000|0|0|0',
    })
    await assert.rejects(
      () => verifyTrackAReadOnly({ registryDir: regDir, openReadOnlySession: wrongStock.openReadOnlySession }),
      /bulk=88\.000 \(expected 87\.000\)/,
    )
    assert.equal(wrongStock.closedCount, 2)

    // 3. Broken invoice continuity or movement mismatch -> fails closed
    const brokenMov = createMockReadOnlySessionFactory({
      deepLine: '2|0|1:15:15:15:15:15|1:2:2:2:2:2|0|0|6:1:18:0|1|0',
    })
    await assert.rejects(
      () => verifyTrackAReadOnly({ registryDir: regDir, openReadOnlySession: brokenMov.openReadOnlySession }),
      /movement integrity mismatch/,
    )

    // 4. Phase 7 contamination in delights -> fails closed
    const delightsTainted = createMockReadOnlySessionFactory({ delightsLine: '0|0|1|0|1|4|2' })
    await assert.rejects(
      () => verifyTrackAReadOnly({ registryDir: regDir, openReadOnlySession: delightsTainted.openReadOnlySession }),
      /Protected delights store check failed/,
    )

    // 5. Phase 3 residue -> fails closed
    const phase3Residue = createMockReadOnlySessionFactory({ delightsLine: '1|0|1|0|0|4|2' })
    await assert.rejects(
      () => verifyTrackAReadOnly({ registryDir: regDir, openReadOnlySession: phase3Residue.openReadOnlySession }),
      /Phase 3 \(9a1e5000-\) residue/,
    )

    // 6. Query error redacts sensitive tokens & still closes session
    const queryErrMock = createMockReadOnlySessionFactory({
      queryError: new Error('read failed with token sb_secret_SHOULD_BE_REDACTED_123'),
    })
    await assert.rejects(
      () => verifyTrackAReadOnly({ registryDir: regDir, openReadOnlySession: queryErrMock.openReadOnlySession }),
      (err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err)
        return msg.includes('[REDACTED_SUPABASE_KEY]') && !msg.includes('sb_secret_SHOULD_BE_REDACTED_123')
      },
    )
    assert.equal(queryErrMock.closedCount, 1)
  })
})
