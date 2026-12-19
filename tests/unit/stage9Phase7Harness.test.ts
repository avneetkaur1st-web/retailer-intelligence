// Local-only safety, namespace, worker-lifecycle, and dry-run unit tests for
// Stage 9 Phase 7 isolated test harness (ZERO database or network connections).
//
// Run with Node's built-in test runner:
//   node --test tests/unit/stage9Phase7Harness.test.ts

import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, it } from 'node:test'
import {
  buildPhase7Uuid,
  buildSaleTraceNote,
  PERSISTENT_RESIDUE_POLICY,
  SCHEMA_ID_OWNERSHIP,
} from '../../supabase/tests/stage9-phase7/namespaceAndOwnership.ts'
import {
  DIRECT_POSTGRES_HOST,
  EXPECTED_POSTGREST_ORIGIN,
  EXPECTED_SERVER_IDENTITY,
  FORBIDDEN_LIVE_PROJECT_REF,
  ISOLATED_PROJECT_REF,
  redactSensitiveText,
  validateEnvFilePath,
  validatePostgresConnectionConfig,
  validatePostgrestConfig,
  validateServerIdentity,
  validateTestEntityIdentifier,
  type TimeoutBudgetConfig,
} from '../../supabase/tests/stage9-phase7/safetyGuards.ts'
import {
  assertCanIssueNewIdempotencyKey,
  detectUnresolvedWorkers,
  executeBoundedWorkerPool,
  Phase7RunRegistry,
  resolveAmbiguousCommit,
  resolveWorkerCleanupIssue,
  validateRunConfig,
  type Phase7RunConfig,
  type Phase7RunState,
  type WorkerHandle,
  type WorkerOutcome,
} from '../../supabase/tests/stage9-phase7/workerAndRecovery.ts'
import { runPhase7DryRun } from '../../supabase/tests/stage9-phase7/harness.ts'

const tempRoots: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempRoots.push(dir)
  return dir
}

after(() => {
  for (const dir of tempRoots) {
    rmSync(dir, { recursive: true, force: true })
  }
})

const VALID_TIMEOUTS: TimeoutBudgetConfig = {
  connectTimeoutSeconds: 10,
  statementTimeoutMs: 15_000,
  lockTimeoutMs: 5_000,
  idleInTransactionSessionTimeoutMs: 30_000,
}

const VALID_SHA256 = 'a'.repeat(64)
const BIZ_7A = buildPhase7Uuid({ track: 'a', runTag: 1, kind: '02', sequence: 1 })
const KEY_7A_1 = buildPhase7Uuid({ track: 'a', runTag: 1, kind: '04', sequence: 1 })
const KEY_7A_2 = buildPhase7Uuid({ track: 'a', runTag: 1, kind: '04', sequence: 2 })

function createValidPgFixtureFiles(dir: string): { pgPass: string; sslCert: string } {
  const sslCert = join(dir, 'supabase-ca.crt')
  const pgPass = join(dir, 'stage9.pgpass')
  writeFileSync(sslCert, '-----BEGIN CERTIFICATE-----\nFAKE-CA-FIXTURE\n-----END CERTIFICATE-----\n', {
    mode: 0o600,
  })
  writeFileSync(
    pgPass,
    `${DIRECT_POSTGRES_HOST}:5432:postgres:postgres:synthetic_nonsecret_placeholder\n`,
    { mode: 0o600 },
  )
  chmodSync(pgPass, 0o600)
  return { pgPass, sslCert }
}

function makeValidRunConfig(overrides: Partial<Phase7RunConfig> = {}): Phase7RunConfig {
  return {
    runId: 'p7_run_001',
    track: 'track_a_postgres',
    targetRef: ISOLATED_PROJECT_REF,
    maxConcurrency: 2,
    workerTimeoutMs: 15_000,
    workers: [
      {
        workerId: 'w1',
        businessId: BIZ_7A,
        businessName: 'Phase 7 Store Alpha',
        idempotencyKey: KEY_7A_1,
        payloadHash: VALID_SHA256,
      },
      {
        workerId: 'w2',
        businessId: BIZ_7A,
        businessName: 'Phase 7 Store Alpha',
        idempotencyKey: KEY_7A_2,
        payloadHash: VALID_SHA256,
      },
    ],
    ...overrides,
  }
}

describe('Phase 7 safetyGuards — live project, host, identity & credential guards', () => {
  it('rejects live project ref across PostgreSQL, PostgREST, and env file paths', () => {
    const dir = makeTempDir('p7-live-ref-')
    const { pgPass, sslCert } = createValidPgFixtureFiles(dir)

    const liveHost = validatePostgresConnectionConfig({
      env: {
        PGHOST: `db.${FORBIDDEN_LIVE_PROJECT_REF}.supabase.co`,
        PGPORT: '5432',
        PGUSER: 'postgres',
        PGDATABASE: 'postgres',
        PGPASSFILE: pgPass,
        PGSSLMODE: 'verify-full',
        PGSSLROOTCERT: sslCert,
      },
      timeouts: VALID_TIMEOUTS,
    })
    assert.equal(liveHost.ok, false)
    if (!liveHost.ok) {
      assert.ok(liveHost.reasons.some((r) => r.includes(FORBIDDEN_LIVE_PROJECT_REF)))
    }

    const liveRest = validatePostgrestConfig({
      url: `https://${FORBIDDEN_LIVE_PROJECT_REF.toUpperCase()}.supabase.co`,
      anonKeyPresent: true,
      envFilePath: '.env.stage9.local',
    })
    assert.equal(liveRest.ok, false)
    if (!liveRest.ok) {
      assert.ok(liveRest.reasons.some((r) => r.includes(FORBIDDEN_LIVE_PROJECT_REF)))
    }
  })

  it('rejects unknown hosts, IP addresses, HTTP URLs, and wrong server identities', () => {
    const dir = makeTempDir('p7-host-')
    const { pgPass, sslCert } = createValidPgFixtureFiles(dir)

    const ipHost = validatePostgresConnectionConfig({
      env: {
        PGHOST: '127.0.0.1',
        PGPORT: '5432',
        PGUSER: 'postgres',
        PGDATABASE: 'postgres',
        PGPASSFILE: pgPass,
        PGSSLMODE: 'verify-full',
        PGSSLROOTCERT: sslCert,
      },
      timeouts: VALID_TIMEOUTS,
    })
    assert.equal(ipHost.ok, false)

    const httpRest = validatePostgrestConfig({
      url: `http://${ISOLATED_PROJECT_REF}.supabase.co`,
      anonKeyPresent: true,
      envFilePath: '.env.stage9.local',
    })
    assert.equal(httpRest.ok, false)

    const unknownRest = validatePostgrestConfig({
      url: 'https://example.supabase.co',
      anonKeyPresent: true,
      envFilePath: '.env.stage9.local',
    })
    assert.equal(unknownRest.ok, false)

    assert.equal(validateServerIdentity(EXPECTED_SERVER_IDENTITY).ok, true)
    assert.equal(validateServerIdentity('UNSET').ok, false)
    assert.equal(validateServerIdentity('9999999999999999999').ok, false)
    assert.equal(validateServerIdentity(null).ok, false)
  })

  it('rejects missing, insecure-permission, symlinked, wildcard, or .env.local credentials', () => {
    const dir = makeTempDir('p7-creds-')
    const { pgPass, sslCert } = createValidPgFixtureFiles(dir)

    // Insecure permissions (0644)
    chmodSync(pgPass, 0o644)
    const badPerm = validatePostgresConnectionConfig({
      env: {
        PGHOST: DIRECT_POSTGRES_HOST,
        PGPORT: '5432',
        PGUSER: 'postgres',
        PGDATABASE: 'postgres',
        PGPASSFILE: pgPass,
        PGSSLMODE: 'verify-full',
        PGSSLROOTCERT: sslCert,
      },
      timeouts: VALID_TIMEOUTS,
    })
    assert.equal(badPerm.ok, false)
    if (!badPerm.ok) assert.ok(badPerm.reasons.some((r) => r.includes('0600')))

    // Wildcard line inside 0600 passfile
    chmodSync(pgPass, 0o600)
    writeFileSync(pgPass, '*:5432:postgres:postgres:bad\n', { mode: 0o600 })
    const wildcard = validatePostgresConnectionConfig({
      env: {
        PGHOST: DIRECT_POSTGRES_HOST,
        PGPORT: '5432',
        PGUSER: 'postgres',
        PGDATABASE: 'postgres',
        PGPASSFILE: pgPass,
        PGSSLMODE: 'verify-full',
        PGSSLROOTCERT: sslCert,
      },
      timeouts: VALID_TIMEOUTS,
    })
    assert.equal(wildcard.ok, false)

    // Symlink passfile & missing passfile
    const symPass = join(dir, 'sym.pgpass')
    symlinkSync(pgPass, symPass)
    const symCheck = validatePostgresConnectionConfig({
      env: {
        PGHOST: DIRECT_POSTGRES_HOST,
        PGPORT: '5432',
        PGUSER: 'postgres',
        PGDATABASE: 'postgres',
        PGPASSFILE: symPass,
        PGSSLMODE: 'verify-full',
        PGSSLROOTCERT: sslCert,
      },
      timeouts: VALID_TIMEOUTS,
    })
    assert.equal(symCheck.ok, false)

    const missingCheck = validatePostgresConnectionConfig({
      env: {
        PGHOST: DIRECT_POSTGRES_HOST,
        PGPORT: '5432',
        PGUSER: 'postgres',
        PGDATABASE: 'postgres',
        PGPASSFILE: join(dir, 'missing.pgpass'),
        PGSSLMODE: 'verify-full',
        PGSSLROOTCERT: sslCert,
      },
      timeouts: VALID_TIMEOUTS,
    })
    assert.equal(missingCheck.ok, false)

    // Forbidden PG* env var (PGOPTIONS)
    const pgOptionsRejected = validatePostgresConnectionConfig({
      env: {
        PGHOST: DIRECT_POSTGRES_HOST,
        PGPORT: '5432',
        PGUSER: 'postgres',
        PGDATABASE: 'postgres',
        PGPASSFILE: pgPass,
        PGSSLMODE: 'verify-full',
        PGSSLROOTCERT: sslCert,
        PGOPTIONS: '-c default_transaction_read_only=off',
      },
      timeouts: VALID_TIMEOUTS,
    })
    assert.equal(pgOptionsRejected.ok, false)

    // Reject .env.local and .env explicitly
    assert.equal(validateEnvFilePath('.env.local').ok, false)
    assert.equal(validateEnvFilePath('/app/.env.local').ok, false)
    assert.equal(validateEnvFilePath('.env').ok, false)
    assert.equal(validateEnvFilePath('.env.stage9.local').ok, true)

    // Secret redaction
    const redacted = redactSensitiveText(
      'err jwt=eyJhbGciOiJIUzI1NiJ9.payload1234.sig123 key=sb_publishable_secret123 uri=postgresql://postgres:mysecret@host/db',
    )
    assert.equal(redacted.includes('payload1234'), false)
    assert.equal(redacted.includes('secret123'), false)
    assert.equal(redacted.includes('mysecret'), false)
  })
})

describe('Phase 7 namespace & protected entity guards', () => {
  it('rejects Phase 3 (9a1e5000-) IDs and manual delights store references', () => {
    const phase3Check = validateTestEntityIdentifier({
      id: '9a1e5000-0000-4000-8000-000000000201',
      businessName: 'Some Store',
    })
    assert.equal(phase3Check.ok, false)

    const delightsCheck = validateTestEntityIdentifier({
      id: BIZ_7A,
      businessName: '  Delights  ',
    })
    assert.equal(delightsCheck.ok, false)

    const protectedIdCheck = validateTestEntityIdentifier({
      id: BIZ_7A,
      protectedBusinessIds: [BIZ_7A.toUpperCase()],
    })
    assert.equal(protectedIdCheck.ok, false)

    const validPhase7 = validateTestEntityIdentifier({
      id: BIZ_7A,
      businessName: 'Phase 7 Isolated Store',
      requirePhase7Prefix: true,
    })
    assert.equal(validPhase7.ok, true)
  })

  it('documents append-only residue policy and generates bounded trace notes', () => {
    assert.equal(PERSISTENT_RESIDUE_POLICY.triggersMustStayEnabled, true)
    assert.equal(PERSISTENT_RESIDUE_POLICY.neverDeleteCommittedFinancialRows, true)
    assert.ok(SCHEMA_ID_OWNERSHIP.some((row) => row.table === 'public.sales' && row.appendOnly))
    const note = buildSaleTraceNote('p7_run_001', 'worker-a', 'concurrent_race')
    assert.equal(note, 'phase7|run=p7_run_001|worker=worker-a|case=concurrent_race')
    assert.ok(note.length <= 300)
  })
})

describe('Phase 7 worker lifecycle, registry & ambiguous commit recovery', () => {
  it('rejects invalid worker configurations, duplicate run IDs, and unresolved prior workers', () => {
    // Duplicate workerId & reused idempotency key without flag
    const invalidCfg = validateRunConfig(
      makeValidRunConfig({
        maxConcurrency: 0,
        workers: [
          {
            workerId: 'dup',
            businessId: BIZ_7A,
            businessName: 'delights',
            idempotencyKey: KEY_7A_1,
            payloadHash: VALID_SHA256,
          },
          {
            workerId: 'dup',
            businessId: '9a1e5000-0000-4000-8000-000000000201',
            idempotencyKey: KEY_7A_1,
            payloadHash: 'short',
          },
        ],
      }),
    )
    assert.equal(invalidCfg.ok, false)
    if (!invalidCfg.ok) {
      assert.ok(invalidCfg.reasons.some((r) => r.includes('maxConcurrency')))
      assert.ok(invalidCfg.reasons.some((r) => r.includes('Duplicate workerId')))
      assert.ok(invalidCfg.reasons.some((r) => r.includes('9a1e5000-')))
      assert.ok(invalidCfg.reasons.some((r) => r.includes('delights')))
      assert.ok(invalidCfg.reasons.some((r) => r.includes('payloadHash')))
    }

    const regDir = makeTempDir('p7-reg-')
    const registry = new Phase7RunRegistry(regDir)

    const crashedPrior: Phase7RunState = {
      runId: 'p7_run_001',
      track: 'track_a_postgres',
      targetRef: ISOLATED_PROJECT_REF,
      status: 'running',
      startedAt: '2026-12-18T08:00:00.000Z',
      finishedAt: null,
      workers: {
        w1: {
          workerId: 'w1',
          businessId: BIZ_7A,
          idempotencyKey: KEY_7A_1,
          status: 'running',
          dispatched: true,
          cleanedUp: false,
          reconciledByManualReview: false,
          startedAt: '2026-12-18T08:00:01.000Z',
          finishedAt: null,
          lateSettledAt: null,
          detail: null,
        },
      },
      ambiguousCommits: {},
    }

    assert.equal(detectUnresolvedWorkers(crashedPrior).length, 1)
    registry.writeRunState(crashedPrior)

    // Same runId rejected AND unresolved worker blocks new runId too
    const dupGate = registry.canStartRun(makeValidRunConfig({ runId: 'p7_run_001' }))
    assert.equal(dupGate.ok, false)
    if (!dupGate.ok) assert.ok(dupGate.reasons.some((r) => r.includes('Duplicate runId')))

    const blockedGate = registry.canStartRun(makeValidRunConfig({ runId: 'p7_run_002' }))
    assert.equal(blockedGate.ok, false)
    if (!blockedGate.ok) assert.ok(blockedGate.reasons.some((r) => r.includes('unresolved worker')))
  })

  it('captures failure after dispatch, runs cleanup safely, and blocks new keys/runs until manual review', async () => {
    const regDir = makeTempDir('p7-ambig-')
    const registry = new Phase7RunRegistry(regDir)
    const closedConnections: string[] = []

    const handle: WorkerHandle<string> = {
      openConnection: async () => `conn-${Math.random().toString(16).slice(2, 6)}`,
      run: async (_conn, worker, markDispatched) => {
        markDispatched()
        if (worker.workerId === 'w1') {
          throw new Error('ECONNRESET while waiting on record_sale commit')
        }
        return { kind: 'succeeded', detail: 'INV-000001' }
      },
      closeConnection: async (conn) => {
        closedConnections.push(conn)
      },
    }

    const result = await executeBoundedWorkerPool(makeValidRunConfig({ runId: 'p7_run_ambig' }), handle, registry)

    assert.equal(closedConnections.length, 2)
    assert.equal(result.workers.w1.cleanedUp, true)
    assert.equal(result.workers.w1.status, 'ambiguous')
    assert.equal(result.workers.w2.status, 'succeeded')
    assert.equal(result.status, 'needs_manual_review')

    const ambig = result.ambiguousCommits[KEY_7A_1]
    assert.ok(ambig !== undefined)
    assert.equal(ambig.idempotencyKey, KEY_7A_1)
    assert.equal(ambig.payloadHash, VALID_SHA256)
    assert.equal(ambig.resolutionStatus, 'pending_manual_review')

    // Must forbid generating a new idempotency key while w1 is pending_manual_review
    assert.equal(assertCanIssueNewIdempotencyKey([result], BIZ_7A).ok, false)

    // Subsequent run on same business must be refused by registry
    const nextRunGate = registry.canStartRun(
      makeValidRunConfig({
        runId: 'p7_run_next',
        workers: [
          {
            workerId: 'w3',
            businessId: BIZ_7A,
            idempotencyKey: buildPhase7Uuid({ track: 'a', runTag: 2, kind: '04', sequence: 1 }),
            payloadHash: VALID_SHA256,
          },
        ],
      }),
    )
    assert.equal(nextRunGate.ok, false)

    // Manual verification resolves ambiguous state cleanly
    const verifiedSaleId = buildPhase7Uuid({ track: 'a', runTag: 1, kind: '04', sequence: 99 })
    const resolved = resolveAmbiguousCommit(result, KEY_7A_1, {
      kind: 'committed_verified',
      saleId: verifiedSaleId,
      reviewerNote: 'Verified INV-000001 exists in sales with idempotency_key match',
    })
    assert.equal(resolved.status, 'completed')
    assert.equal(resolved.ambiguousCommits[KEY_7A_1].resolutionStatus, 'committed_verified')
    assert.equal(assertCanIssueNewIdempotencyKey([resolved], BIZ_7A).ok, true)
    registry.writeRunState(resolved)
    assert.equal(
      registry.canStartRun(
        makeValidRunConfig({
          runId: 'p7_run_after_reconcile',
          workers: [
            {
              workerId: 'w3',
              businessId: BIZ_7A,
              idempotencyKey: buildPhase7Uuid({ track: 'a', runTag: 2, kind: '04', sequence: 2 }),
              payloadHash: VALID_SHA256,
            },
          ],
        }),
      ).ok,
      true,
    )
  })

  it('marks worker unresolved on timeout while operation remains pending, skips racing cleanup, and blocks replacement keys & runs', async () => {
    const regDir = makeTempDir('p7-timeout-pending-')
    const registry = new Phase7RunRegistry(regDir)
    const events: string[] = []
    let releasePending!: (value: WorkerOutcome) => void

    const handle: WorkerHandle<string> = {
      openConnection: async () => {
        events.push('open')
        return 'conn-pending'
      },
      run: async (_conn, _worker, _markDispatched, signal) => {
        events.push('run-started')
        signal.addEventListener('abort', () => events.push('abort-signaled'))
        // Deliberately ignore abort signal to model a stuck DB/socket call.
        return new Promise<WorkerOutcome>((resolve) => {
          releasePending = resolve
        })
      },
      cancel: async () => {
        events.push('cancel-hook')
      },
      closeConnection: async () => {
        events.push('close-started')
      },
    }

    const fastSchedule = (cb: () => void) => {
      const id = setTimeout(cb, 5)
      return () => clearTimeout(id)
    }

    const config = makeValidRunConfig({
      runId: 'p7_run_timeout_pending',
      cancelGraceMs: 500,
      workers: [
        {
          workerId: 'w1',
          businessId: BIZ_7A,
          idempotencyKey: KEY_7A_1,
          payloadHash: VALID_SHA256,
        },
      ],
    })

    const result = await executeBoundedWorkerPool(config, handle, registry, {
      scheduleTimeout: fastSchedule,
    })

    // Cancellation was requested, but operation never stopped -> MUST remain unresolved & uncleaned.
    assert.deepEqual(events, ['open', 'run-started', 'abort-signaled', 'cancel-hook'])
    assert.equal(result.workers.w1.status, 'unresolved')
    assert.equal(result.workers.w1.cleanedUp, false)
    assert.equal(result.status, 'needs_manual_review')

    const persisted = registry.listRunStates()
    assert.equal(persisted.length, 1)
    assert.equal(persisted[0].workers.w1.status, 'unresolved')
    assert.equal(persisted[0].ambiguousCommits[KEY_7A_1].idempotencyKey, KEY_7A_1)
    assert.equal(persisted[0].ambiguousCommits[KEY_7A_1].payloadHash, VALID_SHA256)
    assert.equal(persisted[0].ambiguousCommits[KEY_7A_1].resolutionStatus, 'pending_manual_review')

    // No replacement idempotency key and no new run while unresolved.
    assert.equal(assertCanIssueNewIdempotencyKey([result], BIZ_7A).ok, false)
    assert.equal(
      registry.canStartRun(
        makeValidRunConfig({
          runId: 'p7_run_blocked_pending',
          workers: [
            {
              workerId: 'w2',
              businessId: BIZ_7A,
              idempotencyKey: KEY_7A_2,
              payloadHash: VALID_SHA256,
            },
          ],
        }),
      ).ok,
      false,
    )

    // Release mock promise so test cleanup finishes cleanly without waiting forever.
    releasePending({ kind: 'failed', dispatched: false, detail: 'released after test assertion' })
  })

  it('defers connection cleanup until late completion after timeout and keeps manual reconciliation required', async () => {
    const regDir = makeTempDir('p7-timeout-late-')
    const registry = new Phase7RunRegistry(regDir)
    const events: string[] = []
    let releaseLate!: (value: WorkerOutcome) => void
    let notifyLateSettled!: (state: Phase7RunState) => void
    const lateSettledPromise = new Promise<Phase7RunState>((resolve) => {
      notifyLateSettled = resolve
    })

    const handle: WorkerHandle<string> = {
      openConnection: async () => {
        events.push('open')
        return 'conn-late'
      },
      run: async (_conn, _worker, markDispatched, signal) => {
        events.push('run-started')
        signal.addEventListener('abort', () => events.push('abort-signaled'))
        return new Promise<WorkerOutcome>((resolve) => {
          releaseLate = (outcome) => {
            markDispatched()
            events.push('run-late-finished')
            resolve(outcome)
          }
        })
      },
      closeConnection: async () => {
        events.push('close-started')
      },
    }

    const fastSchedule = (cb: () => void) => {
      const id = setTimeout(cb, 5)
      return () => clearTimeout(id)
    }

    const result = await executeBoundedWorkerPool(
      makeValidRunConfig({
        runId: 'p7_run_late',
        cancelGraceMs: 500,
        workers: [
          {
            workerId: 'w1',
            businessId: BIZ_7A,
            idempotencyKey: KEY_7A_1,
            payloadHash: VALID_SHA256,
          },
        ],
      }),
      handle,
      registry,
      {
        scheduleTimeout: fastSchedule,
        onLateSettlement: (_workerId, updated) => notifyLateSettled(updated),
      },
    )

    // Pool finished before late worker completed: cleanup MUST NOT have started yet.
    assert.equal(result.workers.w1.status, 'unresolved')
    assert.equal(result.workers.w1.cleanedUp, false)
    assert.equal(events.includes('close-started'), false)

    // Now the late operation finishes and commits: cleanup runs strictly AFTER completion.
    releaseLate({ kind: 'succeeded', detail: 'INV-LATE-001' })
    const latePersisted = await lateSettledPromise

    const finishIdx = events.indexOf('run-late-finished')
    const closeIdx = events.indexOf('close-started')
    assert.ok(finishIdx >= 0 && closeIdx > finishIdx, `expected close after finish, got ${events.join(' -> ')}`)

    // Persisted state now reflects cleanup, but STILL requires manual reconciliation!
    assert.equal(latePersisted.workers.w1.cleanedUp, true)
    assert.ok(latePersisted.workers.w1.lateSettledAt !== null)
    assert.equal(latePersisted.workers.w1.status, 'unresolved')
    assert.equal(latePersisted.status, 'needs_manual_review')
    assert.equal(latePersisted.ambiguousCommits[KEY_7A_1].resolutionStatus, 'pending_manual_review')
    assert.equal(assertCanIssueNewIdempotencyKey([latePersisted], BIZ_7A).ok, false)

    const nextBlocked = registry.canStartRun(
      makeValidRunConfig({
        runId: 'p7_run_after_late',
        workers: [
          {
            workerId: 'w2',
            businessId: BIZ_7A,
            idempotencyKey: KEY_7A_2,
            payloadHash: VALID_SHA256,
          },
        ],
      }),
    )
    assert.equal(nextBlocked.ok, false)

    // Reconcile manually -> unblocks subsequent runs.
    const reconciled = resolveAmbiguousCommit(latePersisted, KEY_7A_1, {
      kind: 'committed_verified',
      saleId: buildPhase7Uuid({ track: 'a', runTag: 1, kind: '04', sequence: 88 }),
      reviewerNote: 'Late completion committed INV-LATE-001 verified',
    })
    registry.writeRunState(reconciled)
    assert.equal(reconciled.status, 'completed')
    assert.equal(assertCanIssueNewIdempotencyKey([reconciled], BIZ_7A).ok, true)
    assert.equal(
      registry.canStartRun(
        makeValidRunConfig({
          runId: 'p7_run_after_late_reconciled',
          workers: [
            {
              workerId: 'w2',
              businessId: BIZ_7A,
              idempotencyKey: KEY_7A_2,
              payloadHash: VALID_SHA256,
            },
          ],
        }),
      ).ok,
      true,
    )
  })

  it('waits for confirmed cancellation within grace period before cleaning up connection', async () => {
    const regDir = makeTempDir('p7-timeout-cancel-')
    const registry = new Phase7RunRegistry(regDir)
    const events: string[] = []

    const handle: WorkerHandle<string> = {
      openConnection: async () => {
        events.push('open')
        return 'conn-cancelable'
      },
      run: async (_conn, _worker, _markDispatched, signal) => {
        events.push('run-started')
        return new Promise<WorkerOutcome>((resolve) => {
          signal.addEventListener('abort', () => {
            setTimeout(() => {
              events.push('run-aborted-cleanly')
              resolve({ kind: 'failed', dispatched: false, detail: 'Aborted before dispatch' })
            }, 8)
          })
        })
      },
      closeConnection: async () => {
        events.push('close-started')
      },
    }

    let step = 0
    const schedule = (cb: () => void) => {
      step += 1
      const delay = step === 1 ? 5 : 40
      const id = setTimeout(cb, delay)
      return () => clearTimeout(id)
    }

    const result = await executeBoundedWorkerPool(
      makeValidRunConfig({
        runId: 'p7_run_cancelled',
        cancelGraceMs: 500,
        workers: [
          {
            workerId: 'w1',
            businessId: BIZ_7A,
            idempotencyKey: KEY_7A_1,
            payloadHash: VALID_SHA256,
          },
        ],
      }),
      handle,
      registry,
      { scheduleTimeout: schedule },
    )

    assert.deepEqual(events, ['open', 'run-started', 'run-aborted-cleanly', 'close-started'])
    assert.equal(result.workers.w1.status, 'failed')
    assert.equal(result.workers.w1.cleanedUp, true)
    assert.equal(result.status, 'failed')
    assert.equal(Object.keys(result.ambiguousCommits).length, 0)
  })

  it('flags connection cleanup failures as unresolved and blocks next runs until acknowledged', async () => {
    const regDir = makeTempDir('p7-cleanup-fail-')
    const registry = new Phase7RunRegistry(regDir)

    const handle: WorkerHandle<string> = {
      openConnection: async () => 'conn-bad-close',
      run: async (_conn, _worker, markDispatched) => {
        markDispatched()
        return { kind: 'succeeded', detail: 'INV-000005' }
      },
      closeConnection: async () => {
        throw new Error('EPIPE closing PostgreSQL socket')
      },
    }

    const result = await executeBoundedWorkerPool(
      makeValidRunConfig({
        runId: 'p7_run_close_err',
        workers: [
          {
            workerId: 'w1',
            businessId: BIZ_7A,
            idempotencyKey: KEY_7A_1,
            payloadHash: VALID_SHA256,
          },
        ],
      }),
      handle,
      registry,
    )

    assert.equal(result.workers.w1.status, 'succeeded')
    assert.equal(result.workers.w1.cleanedUp, false)
    assert.match(result.workers.w1.detail ?? '', /Connection cleanup failed/)
    assert.equal(result.status, 'needs_manual_review')
    assert.equal(detectUnresolvedWorkers(result).length, 1)
    assert.equal(assertCanIssueNewIdempotencyKey([result], BIZ_7A).ok, false)

    const nextBlocked = registry.canStartRun(
      makeValidRunConfig({
        runId: 'p7_run_after_close_err',
        workers: [
          {
            workerId: 'w2',
            businessId: BIZ_7A,
            idempotencyKey: KEY_7A_2,
            payloadHash: VALID_SHA256,
          },
        ],
      }),
    )
    assert.equal(nextBlocked.ok, false)

    const acknowledged = resolveWorkerCleanupIssue(
      result,
      'w1',
      'Confirmed pg_stat_activity shows session already terminated',
    )
    registry.writeRunState(acknowledged)
    assert.equal(acknowledged.status, 'completed')
    assert.equal(
      registry.canStartRun(
        makeValidRunConfig({
          runId: 'p7_run_after_ack',
          workers: [
            {
              workerId: 'w2',
              businessId: BIZ_7A,
              idempotencyKey: KEY_7A_2,
              payloadHash: VALID_SHA256,
            },
          ],
        }),
      ).ok,
      true,
    )
  })
})

describe('Phase 7 harness — safe dry-run mode', () => {
  it('validates both Track A and Track B dry-runs without making any network or DB connections', () => {
    const dir = makeTempDir('p7-dry-')
    const { pgPass, sslCert } = createValidPgFixtureFiles(dir)
    const regDir = join(dir, 'registry')

    const trackADry = runPhase7DryRun({
      runConfig: makeValidRunConfig({ runId: 'p7_dry_track_a', track: 'track_a_postgres' }),
      postgresConfig: {
        env: {
          PGHOST: DIRECT_POSTGRES_HOST,
          PGPORT: '5432',
          PGUSER: 'postgres',
          PGDATABASE: 'postgres',
          PGPASSFILE: pgPass,
          PGSSLMODE: 'verify-full',
          PGSSLROOTCERT: sslCert,
        },
        timeouts: VALID_TIMEOUTS,
      },
      expectedServerIdentity: EXPECTED_SERVER_IDENTITY,
      registryDir: regDir,
    })

    assert.equal(trackADry.ok, true)
    assert.equal(trackADry.networkConnectionsAttempted, 0)
    assert.equal(trackADry.databaseConnectionsAttempted, 0)
    if (trackADry.ok) {
      assert.equal(trackADry.track, 'track_a_postgres')
      assert.equal(trackADry.plannedCases.length, 7)
    }

    const trackBDry = runPhase7DryRun({
      runConfig: makeValidRunConfig({
        runId: 'p7_dry_track_b',
        track: 'track_b_postgrest',
        workers: [
          {
            workerId: 'rest_w1',
            businessId: buildPhase7Uuid({ track: 'b', runTag: 1, kind: '02', sequence: 1 }),
            idempotencyKey: buildPhase7Uuid({ track: 'b', runTag: 1, kind: '04', sequence: 1 }),
            payloadHash: VALID_SHA256,
          },
        ],
      }),
      postgrestConfig: {
        url: EXPECTED_POSTGREST_ORIGIN,
        anonKeyPresent: true,
        envFilePath: '.env.stage9.local',
      },
      expectedServerIdentity: EXPECTED_SERVER_IDENTITY,
      registryDir: regDir,
    })

    assert.equal(trackBDry.ok, true)
    assert.equal(trackBDry.networkConnectionsAttempted, 0)
    assert.equal(trackBDry.databaseConnectionsAttempted, 0)
    if (trackBDry.ok) {
      assert.equal(trackBDry.track, 'track_b_postgrest')
      assert.equal(trackBDry.plannedCases.length, 6)
    }

    // Dry-run fails closed on wrong server identity or live project target
    const badDry = runPhase7DryRun({
      runConfig: makeValidRunConfig({
        runId: 'p7_dry_bad',
        track: 'track_b_postgrest',
        targetRef: FORBIDDEN_LIVE_PROJECT_REF,
      }),
      postgrestConfig: {
        url: `https://${FORBIDDEN_LIVE_PROJECT_REF}.supabase.co`,
        anonKeyPresent: true,
        envFilePath: '.env.local',
      },
      expectedServerIdentity: 'UNSET',
    })
    assert.equal(badDry.ok, false)
    assert.equal(badDry.networkConnectionsAttempted, 0)
    assert.equal(badDry.databaseConnectionsAttempted, 0)
  })
})
