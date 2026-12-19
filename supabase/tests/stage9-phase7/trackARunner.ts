// Stage 9 Phase 7, Checkpoint 4: Track A PostgreSQL Concurrency Runner.
//
// Targets ONLY isolated test project wpqhaudrhvbulfejmvkk
// (system_identifier = 7719508020808222182). Never modifies Phase 3 fixtures
// (9a1e5000-), manual browser business ('delights'), or append-only triggers.
//
// Safety invariants:
// - Every psql connection verifies system_identifier BEFORE executing any write SQL.
// - Persistent run state is recorded via Phase7RunRegistry & executeBoundedWorkerPool;
//   ambiguous or unresolved workers block further runs until manual review.
// - P7A-04 conflicting-payload stock expectations are derived dynamically from the
//   actual winning committed sale rather than assuming which worker wins.

import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { buildSaleTraceNote, buildPhase7Uuid } from './namespaceAndOwnership.ts'
import {
  assertTrackBCacheProvenance,
  DEFAULT_EXTERNAL_CACHE_DIR,
  DEFAULT_PSQL_PATH,
  prepareAndVerifyCredentialCache,
} from './provisionFixtures.ts'
import {
  createStepBarrier,
  PsqlQueryError,
  VerifiedPsqlSession,
  type PsqlExecutionResult,
  type PsqlSpawnFn,
} from './psqlSession.ts'
import {
  ISOLATED_PROJECT_REF,
  PROTECTED_MANUAL_STORE_NAMES,
  redactSensitiveText,
} from './safetyGuards.ts'
import {
  assertSafeUuid,
  sqlTextLiteral,
  TRACK_A_BUSINESS_A_ID,
  TRACK_A_BUSINESS_B_ID,
  type ResolvedPhase7UserIds,
} from './trackAFixtures.ts'
import {
  assertCanIssueNewIdempotencyKey,
  detectUnresolvedWorkers,
  executeBoundedWorkerPool,
  hasPendingManualReview,
  Phase7RunRegistry,
  type AmbiguousCommitRecord,
  type Phase7RunConfig,
  type Phase7RunState,
  type Phase7WorkerSpec,
  type WorkerHandle,
  type WorkerOutcome,
} from './workerAndRecovery.ts'

import {
  parseSingleTextLine,
  PRODUCT_BY_ALIAS,
  TRACK_A_PERSISTENT_BOUNDS,
  verifyFinalTrackAState,
  type ReadOnlyPsqlSession,
} from './trackAFinalVerify.ts'
export { TRACK_A_PERSISTENT_BOUNDS, verifyFinalTrackAState, type ReadOnlyPsqlSession }

export const DEFAULT_TRACK_A_REGISTRY_DIR = join(tmpdir(), 'ri-stage9-phase7-runs')

/**
 * Exact movement types accepted by public.adjust_inventory_stock() in
 * 002_stage7b_business_inventory.sql.
 */
export const VALID_ADJUST_STOCK_MOVEMENT_TYPES = [
  'restock',
  'manual_adjustment',
  'return',
  'shrinkage',
] as const

export type ValidAdjustStockMovementType = (typeof VALID_ADJUST_STOCK_MOVEMENT_TYPES)[number]

export interface SaleRpcResult {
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

export type PsqlSessionLike = ReadOnlyPsqlSession & {
  readonly execWrite: (
    sql: string,
    options?: { readonly expectFailure?: boolean; readonly signal?: AbortSignal },
  ) => Promise<PsqlExecutionResult>
  readonly terminateAndWait: () => Promise<void>
}

export interface TrackARunnerDeps {
  readonly runId?: string
  readonly runtimeDir?: string
  readonly registryDir?: string
  readonly postgresEnv?: Readonly<Record<string, string | undefined>>
  readonly psqlPath?: string
  readonly spawnImpl?: PsqlSpawnFn
  readonly openSession?: (label: string, signal?: AbortSignal) => Promise<PsqlSessionLike>
  readonly delayMs?: (ms: number, signal?: AbortSignal) => Promise<void>
  readonly workerTimeoutMs?: number
  readonly cancelGraceMs?: number
  readonly timestampAdvanceMs?: number
  readonly lockObservationTimeoutMs?: number
  readonly lockPollIntervalMs?: number
  readonly now?: () => string
  readonly clockMs?: () => number
}

export interface TrackAReport {
  readonly ok: true
  readonly runId: string
  readonly projectRef: typeof ISOLATED_PROJECT_REF
  readonly serverIdentityVerified: true
  readonly passedCases: readonly ['P7A-01', 'P7A-02', 'P7A-03', 'P7A-04', 'P7A-05', 'P7A-06', 'P7A-07']
  readonly p7a04WinningConflictQty: 1 | 2
  readonly persistentBoundsVerified: {
    readonly businesses: 2
    readonly products: 7
    readonly counters: 2
    readonly seqB7A: 15
    readonly seqB7B: 2
    readonly sales: 17
    readonly saleItems: 18
    readonly totalMovements: 25
    readonly p7aBulkFinalStock: string
  }
}

export interface SaleCallPayload {
  readonly businessId: string
  readonly actorUserId: string
  readonly idempotencyKey: string
  readonly paymentMethod: 'cash' | 'upi' | 'card' | 'credit'
  readonly items: readonly { readonly product_id: string; readonly quantity: string }[]
  readonly customerName?: string | null
  readonly customerPhone?: string | null
  readonly note: string
}

function defaultDelay(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new Error('Delay aborted.'))
  }
  return new Promise((resolveDelay, rejectDelay) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolveDelay()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      rejectDelay(new Error('Delay aborted.'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

export function computeSalePayloadHash(payload: SaleCallPayload): string {
  const canonical = JSON.stringify({
    business_id: payload.businessId.toLowerCase(),
    payment_method: payload.paymentMethod,
    customer_name: payload.customerName ?? null,
    customer_phone: payload.customerPhone ?? null,
    note: payload.note,
    items: payload.items.map((i) => [i.product_id.toLowerCase(), i.quantity]),
  })
  return createHash('sha256').update(canonical, 'utf8').digest('hex')
}

export function computeAdjustStockPayloadHash(params: {
  readonly businessId: string
  readonly productId: string
  readonly quantityDelta: string
  readonly movementType: ValidAdjustStockMovementType
  readonly note: string
}): string {
  const canonical = JSON.stringify({
    rpc: 'adjust_inventory_stock',
    business_id: params.businessId.toLowerCase(),
    product_id: params.productId.toLowerCase(),
    quantity_delta: params.quantityDelta,
    movement_type: params.movementType,
    note: params.note,
  })
  return createHash('sha256').update(canonical, 'utf8').digest('hex')
}

export function buildAuthenticatedClaimPrefix(actorUserId: string): string {
  const uid = assertSafeUuid(actorUserId, false, 'actorUserId')
  const claimsJson = JSON.stringify({ sub: uid, role: 'authenticated' })
  return [
    "SET LOCAL statement_timeout = '30s';",
    'SET LOCAL ROLE authenticated;',
    `SELECT pg_catalog.set_config('request.jwt.claim.sub', ${sqlTextLiteral(uid)}, true),`,
    `       pg_catalog.set_config('request.jwt.claims', ${sqlTextLiteral(claimsJson)}, true);`,
  ].join('\n')
}

export function buildRecordSaleCallSql(payload: SaleCallPayload): string {
  const bizId = assertSafeUuid(payload.businessId, true, 'businessId')
  const key = assertSafeUuid(payload.idempotencyKey, true, 'idempotencyKey')
  const itemsJson = JSON.stringify(
    payload.items.map((i) => ({
      product_id: assertSafeUuid(i.product_id, true, 'item.product_id'),
      quantity: i.quantity,
    })),
  )
  const customerNameSql = payload.customerName ? sqlTextLiteral(payload.customerName) : 'NULL'
  const customerPhoneSql = payload.customerPhone ? sqlTextLiteral(payload.customerPhone) : 'NULL'

  return [
    buildAuthenticatedClaimPrefix(payload.actorUserId),
    'SELECT public.record_sale(',
    `  ${sqlTextLiteral(bizId)}::uuid,`,
    `  ${sqlTextLiteral(key)}::uuid,`,
    `  ${sqlTextLiteral(payload.paymentMethod)},`,
    `  ${sqlTextLiteral(itemsJson)}::jsonb,`,
    `  ${customerNameSql},`,
    `  ${customerPhoneSql},`,
    `  ${sqlTextLiteral(payload.note)}`,
    ')::text;',
  ].join('\n')
}

export function buildAdjustStockCallSql(params: {
  readonly actorUserId: string
  readonly productId: string
  readonly quantityDelta: string
  readonly movementType: ValidAdjustStockMovementType
  readonly note: string
}): string {
  if (!VALID_ADJUST_STOCK_MOVEMENT_TYPES.includes(params.movementType)) {
    throw new Error(`Invalid adjust_inventory_stock movement type "${params.movementType}".`)
  }
  const prodId = assertSafeUuid(params.productId, true, 'productId')
  const numericDelta = Number(params.quantityDelta)
  if (!Number.isFinite(numericDelta) || numericDelta === 0) {
    throw new Error('quantityDelta must be finite and non-zero.')
  }
  if ((params.movementType === 'restock' || params.movementType === 'return') && numericDelta <= 0) {
    throw new Error(`Movement type ${params.movementType} requires a positive quantityDelta.`)
  }
  if (params.movementType === 'shrinkage' && numericDelta >= 0) {
    throw new Error('Movement type shrinkage requires a negative quantityDelta.')
  }

  return [
    buildAuthenticatedClaimPrefix(params.actorUserId),
    'SELECT public.adjust_inventory_stock(',
    `  ${sqlTextLiteral(prodId)}::uuid,`,
    `  ${numericDelta}::numeric,`,
    `  ${sqlTextLiteral(params.movementType)},`,
    `  ${sqlTextLiteral(params.note)}`,
    ')::text;',
  ].join('\n')
}

function parseSingleJsonLine<T>(lines: readonly string[], label: string): T {
  const data = lines
    .map((l) => l.trim())
    .filter((l) => l !== '' && l !== 'SET' && l !== 'RESET' && l !== 'BEGIN' && l !== 'COMMIT')
  const jsonLine = data.find((l) => l.startsWith('{') && l.endsWith('}'))
  if (!jsonLine) {
    throw new Error(`${label}: expected JSON result line, got [${data.join(' | ')}].`)
  }
  return JSON.parse(jsonLine) as T
}

export interface ObservedLockWait {
  readonly targetPid: number
  readonly blockerPid: number
  readonly waitEvent: string | null
  readonly blockingPids: readonly number[]
}

function combineAbortSignals(
  first: AbortSignal | undefined,
  second: AbortSignal | undefined,
): { readonly signal: AbortSignal; readonly dispose: () => void } {
  const controller = new AbortController()
  const onAbort = (source: AbortSignal) => {
    if (!controller.signal.aborted) {
      controller.abort(source.reason)
    }
  }
  const onFirst = () => first && onAbort(first)
  const onSecond = () => second && onAbort(second)

  if (first?.aborted) {
    controller.abort(first.reason)
  } else if (second?.aborted) {
    controller.abort(second.reason)
  } else {
    first?.addEventListener('abort', onFirst, { once: true })
    second?.addEventListener('abort', onSecond, { once: true })
  }

  return {
    signal: controller.signal,
    dispose: () => {
      first?.removeEventListener('abort', onFirst)
      second?.removeEventListener('abort', onSecond)
    },
  }
}

export function buildLockObservationSql(targetPid: number): string {
  if (!Number.isInteger(targetPid) || targetPid <= 0) {
    throw new RangeError(`targetPid must be a positive integer (got ${targetPid}).`)
  }
  return [
    "SELECT a.pid::text || '|' || COALESCE(a.state, '') || '|' || COALESCE(a.wait_event_type, '') || '|' ||",
    "       COALESCE(a.wait_event, '') || '|' || COALESCE(pg_catalog.array_to_string(pg_catalog.pg_blocking_pids(a.pid), ','), '')",
    'FROM pg_catalog.pg_stat_activity AS a',
    `WHERE a.pid = ${targetPid};`,
  ].join('\n')
}

export function parseLockObservationLines(
  lines: readonly string[],
  expectedTargetPid: number,
  expectedBlockerPid: number,
): ObservedLockWait | null {
  const data = lines
    .map((l) => l.trim())
    .filter((l) => l !== '' && l !== 'SET' && l !== 'RESET' && l !== 'BEGIN' && l !== 'COMMIT')
  if (data.length === 0) return null
  if (data.length !== 1) {
    throw new Error(`Lock observer expected 0 or 1 pg_stat_activity row for pid=${expectedTargetPid}, got ${data.length}.`)
  }
  const parts = data[0].split('|')
  if (parts.length !== 5) {
    throw new Error(`Malformed pg_stat_activity lock observation output: expected 5 fields, got ${parts.length}.`)
  }
  const [pidText, state, waitEventType, waitEvent, blockingCsv] = parts
  const pid = Number.parseInt(pidText, 10)
  if (pid !== expectedTargetPid) {
    throw new Error(`Lock observer pid mismatch: expected ${expectedTargetPid}, got ${pidText}.`)
  }
  const blockingPids = blockingCsv
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item !== '')
    .map((item) => Number.parseInt(item, 10))
    .filter((n) => Number.isInteger(n) && n > 0)

  if (state === 'active' && waitEventType === 'Lock' && blockingPids.includes(expectedBlockerPid)) {
    return {
      targetPid: pid,
      blockerPid: expectedBlockerPid,
      waitEvent: waitEvent || null,
      blockingPids,
    }
  }
  return null
}

/**
 * Polls pg_stat_activity + pg_blocking_pids() from a separate identity-verified
 * read-only observer session until targetPid is actively waiting on a lock held
 * by expectedBlockerPid, or fails closed before the 5s DB lock_timeout.
 */
export async function observeBlockingLockWait(params: {
  readonly observerSession: PsqlSessionLike
  readonly targetPid: number
  readonly expectedBlockerPid: number
  readonly timeoutMs: number
  readonly pollIntervalMs: number
  readonly delay?: (ms: number, signal?: AbortSignal) => Promise<void>
  readonly clockMs?: () => number
  readonly signal?: AbortSignal
}): Promise<ObservedLockWait> {
  if (!params.observerSession.isIdentityVerified) {
    throw new Error('Lock observer session must pass server identity verification before querying pg_stat_activity.')
  }
  if (!Number.isInteger(params.targetPid) || params.targetPid <= 0) {
    throw new Error(`Invalid target backend PID for lock observation: ${params.targetPid}.`)
  }
  if (!Number.isInteger(params.expectedBlockerPid) || params.expectedBlockerPid <= 0) {
    throw new Error(`Invalid blocker backend PID for lock observation: ${params.expectedBlockerPid}.`)
  }
  if (params.targetPid === params.expectedBlockerPid) {
    throw new Error('Target and blocker backend PIDs must be distinct PostgreSQL sessions.')
  }
  if (!Number.isFinite(params.timeoutMs) || params.timeoutMs <= 0 || params.timeoutMs >= 5_000) {
    throw new RangeError(`lockObservationTimeoutMs must be strictly between 0 and 5000ms (got ${params.timeoutMs}).`)
  }

  const clock = params.clockMs ?? (() => Date.now())
  const delay = params.delay ?? defaultDelay
  const sql = buildLockObservationSql(params.targetPid)
  const deadline = clock() + params.timeoutMs

  while (true) {
    if (params.signal?.aborted) {
      throw new Error('Lock-wait observation aborted by signal.')
    }
    const lines = await params.observerSession.queryReadOnly(sql, params.signal)
    const observed = parseLockObservationLines(lines, params.targetPid, params.expectedBlockerPid)
    if (observed !== null) {
      return observed
    }
    const remaining = deadline - clock()
    if (remaining <= 0) {
      throw new Error(
        `Timed out after ${params.timeoutMs}ms waiting to observe pid ${params.targetPid} blocked by adjustment pid ${params.expectedBlockerPid} in pg_stat_activity.`,
      )
    }
    await delay(Math.min(params.pollIntervalMs, remaining), params.signal)
  }
}

function trackAKey(sequence: number): string {
  return buildPhase7Uuid({ track: 'a', runTag: 2, kind: '04', sequence })
}

function makeWorkerSpec(
  workerId: string,
  payload: SaleCallPayload,
  expectedConflictOrReplay = false,
): Phase7WorkerSpec {
  return {
    workerId,
    businessId: payload.businessId,
    businessName: payload.businessId === TRACK_A_BUSINESS_A_ID ? 'Phase 7 Store A' : 'Phase 7 Store B',
    idempotencyKey: payload.idempotencyKey,
    payloadHash: computeSalePayloadHash(payload),
    expectedConflictOrReplay,
  }
}

async function runPoolStep<TRes>(params: {
  readonly runId: string
  readonly workers: readonly Phase7WorkerSpec[]
  readonly maxConcurrency: number
  readonly workerTimeoutMs: number
  readonly cancelGraceMs: number
  readonly registry: Phase7RunRegistry
  readonly openSession: (label: string, signal?: AbortSignal) => Promise<PsqlSessionLike>
  readonly now: () => string
  readonly executeWorker: (
    conn: PsqlSessionLike,
    worker: Phase7WorkerSpec,
    markDispatched: () => void,
    signal: AbortSignal,
  ) => Promise<{ readonly outcome: WorkerOutcome; readonly result?: TRes }>
}): Promise<ReadonlyMap<string, TRes>> {
  const results = new Map<string, TRes>()
  const handle: WorkerHandle<PsqlSessionLike> = {
    openConnection: (signal) => params.openSession(params.runId, signal),
    run: async (conn, worker, markDispatched, signal) => {
      const exec = await params.executeWorker(conn, worker, markDispatched, signal)
      if (exec.result !== undefined) {
        results.set(worker.workerId, exec.result)
      }
      return exec.outcome
    },
    cancel: async (conn) => {
      if (conn) await conn.terminateAndWait()
    },
    closeConnection: async (conn) => {
      await conn.close()
    },
  }

  const config: Phase7RunConfig = {
    runId: params.runId,
    track: 'track_a_postgres',
    targetRef: ISOLATED_PROJECT_REF,
    maxConcurrency: params.maxConcurrency,
    workerTimeoutMs: params.workerTimeoutMs,
    cancelGraceMs: params.cancelGraceMs,
    workers: params.workers,
  }

  const runState = await executeBoundedWorkerPool(config, handle, params.registry, { now: params.now })
  if (runState.status !== 'completed') {
    const details = Object.values(runState.workers)
      .filter((w) => w.status !== 'succeeded')
      .map((w) => `${w.workerId}=${w.status}(${w.detail ?? 'no detail'})`)
      .join('; ')
    throw new Error(`Track A pool run "${params.runId}" ended with status "${runState.status}": ${details}`)
  }
  return results
}

export type HolderCommitState =
  | 'not_dispatched'
  | 'commit_dispatched_unknown'
  | 'confirmed_committed'
  | 'confirmed_rolled_back'
  | 'unresolved_connection_loss'

export type HolderOperationKind =
  | 'idempotent_sale'
  | 'non_idempotent_stock_adjustment'

const NON_IDEMPOTENT_ADJUSTMENT_WARNING =
  '[NON-IDEMPOTENT ADJUSTMENT] adjust_inventory_stock has no database idempotency_key; local key is registry correlation only — cannot uniquely reconcile by key or automatically retry. Inspect public.inventory_movements and public.products manually.'

/**
 * Tracks explicit BEGIN/COMMIT/ROLLBACK lifecycle state for direct holder
 * transactions outside executeBoundedWorkerPool (P7A-02, P7A-06, P7A-07a, P7A-07b).
 * Only explicit PostgreSQL COMMIT_CONFIRMED / ROLLBACK_CONFIRMED responses allow
 * confirmed_* states; unexpected disconnects, delayed rollbacks, or incomplete
 * output while a transaction is open remain unresolved / pending_manual_review.
 */
export class HolderTransactionTracker {
  private readonly registry: Phase7RunRegistry
  private readonly runId: string
  private readonly workerId: string
  private readonly businessId: string
  private readonly idempotencyKey: string
  private readonly payloadHash: string
  private readonly operationKind: HolderOperationKind
  private readonly now: () => string
  private readonly startedAt: string
  private transactionOpened = false
  private commitState: HolderCommitState = 'not_dispatched'
  private ambiguityReason: string | null = null
  private failureBeforeCommit: string | null = null

  constructor(params: {
    readonly registry: Phase7RunRegistry
    readonly runId: string
    readonly workerId: string
    readonly businessId: string
    readonly idempotencyKey: string
    readonly payloadHash: string
    readonly operationKind?: HolderOperationKind
    readonly now: () => string
    readonly deferInitialPersist?: boolean
  }) {
    this.registry = params.registry
    this.runId = params.runId
    this.workerId = params.workerId
    this.businessId = params.businessId.toLowerCase()
    this.idempotencyKey = params.idempotencyKey.toLowerCase()
    this.payloadHash = params.payloadHash
    this.operationKind = params.operationKind ?? 'idempotent_sale'
    this.now = params.now
    this.startedAt = params.now()
    if (!params.deferInitialPersist) {
      this.persistState('running', 'running', false, false, null, 'commitState=not_dispatched')
    }
  }

  get state(): HolderCommitState {
    return this.commitState
  }

  markTransactionOpened(): void {
    this.transactionOpened = true
  }

  private formatSafetyReason(baseReason: string): string {
    const combined =
      this.operationKind === 'non_idempotent_stock_adjustment'
        ? `${NON_IDEMPOTENT_ADJUSTMENT_WARNING} ${baseReason}`
        : baseReason
    return redactSensitiveText(combined)
  }

  private persistState(
    runStatus: Phase7RunState['status'],
    workerStatus: 'running' | 'succeeded' | 'failed' | 'ambiguous' | 'unresolved',
    dispatched: boolean,
    cleanedUp: boolean,
    finishedAt: string | null,
    detail: string,
    ambiguousRecord?: AmbiguousCommitRecord,
  ): void {
    const state: Phase7RunState = {
      runId: this.runId,
      track: 'track_a_postgres',
      targetRef: ISOLATED_PROJECT_REF,
      status: runStatus,
      startedAt: this.startedAt,
      finishedAt,
      workers: {
        [this.workerId]: {
          workerId: this.workerId,
          businessId: this.businessId,
          idempotencyKey: this.idempotencyKey,
          status: workerStatus,
          dispatched,
          cleanedUp,
          reconciledByManualReview: false,
          startedAt: this.startedAt,
          finishedAt,
          lateSettledAt: null,
          detail,
        },
      },
      ambiguousCommits: ambiguousRecord ? { [this.idempotencyKey]: ambiguousRecord } : {},
    }
    this.registry.writeRunState(state)
  }

  private buildManualReviewRecord(reason: string): AmbiguousCommitRecord {
    return {
      idempotencyKey: this.idempotencyKey,
      businessId: this.businessId,
      workerId: this.workerId,
      payloadHash: this.payloadHash,
      recordedAt: this.now(),
      reason,
      resolutionStatus: 'pending_manual_review',
      verifiedSaleId: null,
      reviewerNote: null,
    }
  }

  recordPreCommitFailure(err: unknown): void {
    if (this.commitState !== 'not_dispatched') return
    const raw = err instanceof Error ? err.message : String(err)
    this.failureBeforeCommit = redactSensitiveText(raw)
  }

  async commit(
    execCommit: () => Promise<PsqlExecutionResult>,
    verifyOutput?: (lines: readonly string[]) => void,
  ): Promise<readonly string[]> {
    if (this.commitState !== 'not_dispatched') {
      throw new Error(
        `Holder transaction "${this.runId}" cannot dispatch COMMIT in state "${this.commitState}".`,
      )
    }
    this.transactionOpened = true
    this.commitState = 'commit_dispatched_unknown'
    this.persistState(
      'running',
      'running',
      true,
      false,
      null,
      'commitState=commit_dispatched_unknown',
    )

    try {
      const res = await execCommit()
      if (!res.ok) {
        throw new PsqlQueryError(res.message, {
          sqlstate: res.sqlstate,
          hint: res.hint,
          exitCode: res.exitCode,
        })
      }
      const hasCommitMarker = res.lines.some((line) => line.trim() === 'COMMIT_CONFIRMED')
      if (!hasCommitMarker) {
        throw new Error('Incomplete output after COMMIT dispatch: missing COMMIT_CONFIRMED sentinel.')
      }
      verifyOutput?.(res.lines)
      this.commitState = 'confirmed_committed'
      return res.lines
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err)
      const safeReason = this.formatSafetyReason(`COMMIT dispatched, outcome unknown: ${raw}`)
      this.ambiguityReason = safeReason
      this.persistState(
        'needs_manual_review',
        'ambiguous',
        true,
        false,
        this.now(),
        `commitState=commit_dispatched_unknown | ${safeReason}`,
        this.buildManualReviewRecord(safeReason),
      )
      throw err instanceof Error ? err : new Error(safeReason)
    }
  }

  async rollback(
    execRollback: () => Promise<PsqlExecutionResult>,
    options: { readonly requireConfirmedOutput?: boolean } = {},
  ): Promise<void> {
    if (
      this.commitState === 'commit_dispatched_unknown' ||
      this.commitState === 'confirmed_committed' ||
      this.commitState === 'unresolved_connection_loss'
    ) {
      return
    }
    if (!this.transactionOpened) {
      return
    }
    try {
      const res = await execRollback()
      const hasRollbackMarker = res.ok && res.lines.some((line) => line.trim() === 'ROLLBACK_CONFIRMED')
      if (!hasRollbackMarker) {
        const msg = res.ok
          ? 'Incomplete output after ROLLBACK dispatch: missing ROLLBACK_CONFIRMED sentinel.'
          : res.message
        throw new Error(msg)
      }
      this.commitState = 'confirmed_rolled_back'
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err)
      const safeReason = this.formatSafetyReason(
        `Connection loss or unconfirmed ROLLBACK while transaction was open (outcome unverified; do not assume rollback): ${raw}`,
      )
      this.commitState = 'unresolved_connection_loss'
      this.ambiguityReason = safeReason
      this.persistState(
        'needs_manual_review',
        'unresolved',
        false,
        false,
        this.now(),
        `commitState=unresolved_connection_loss | ${safeReason}`,
        this.buildManualReviewRecord(safeReason),
      )
      if (options.requireConfirmedOutput) {
        throw err instanceof Error ? err : new Error(safeReason)
      }
    }
  }

  finalizeAfterClose(
    cleanedUp: boolean,
    options: { readonly expectedIntentionalRollback?: boolean } = {},
  ): void {
    if (this.commitState === 'commit_dispatched_unknown') {
      const safeReason =
        this.ambiguityReason ??
        this.formatSafetyReason('COMMIT dispatched, outcome unknown prior to session close.')
      this.persistState(
        'needs_manual_review',
        'ambiguous',
        true,
        cleanedUp,
        this.now(),
        `commitState=commit_dispatched_unknown | ${safeReason}`,
        this.buildManualReviewRecord(safeReason),
      )
      return
    }

    if (
      this.commitState === 'unresolved_connection_loss' ||
      (this.commitState === 'not_dispatched' && this.transactionOpened)
    ) {
      this.commitState = 'unresolved_connection_loss'
      const safeReason =
        this.ambiguityReason ??
        this.formatSafetyReason(
          'Open transaction ended without PostgreSQL ROLLBACK_CONFIRMED response; preserving unresolved state for manual verification.',
        )
      this.persistState(
        'needs_manual_review',
        'unresolved',
        false,
        cleanedUp,
        this.now(),
        `commitState=unresolved_connection_loss | ${safeReason}`,
        this.buildManualReviewRecord(safeReason),
      )
      return
    }

    if (this.commitState === 'confirmed_committed') {
      this.persistState(
        'completed',
        'succeeded',
        true,
        cleanedUp,
        this.now(),
        'commitState=confirmed_committed',
      )
      return
    }

    if (this.commitState === 'not_dispatched') {
      const detail = this.failureBeforeCommit
        ? `commitState=not_dispatched | failed before BEGIN transaction: ${this.failureBeforeCommit}`
        : 'commitState=not_dispatched (no BEGIN transaction dispatched)'
      this.persistState('failed', 'failed', false, cleanedUp, this.now(), detail)
      return
    }

    if (options.expectedIntentionalRollback && this.failureBeforeCommit === null) {
      this.persistState(
        'completed',
        'succeeded',
        false,
        cleanedUp,
        this.now(),
        'commitState=confirmed_rolled_back',
      )
      return
    }

    const detail = this.failureBeforeCommit
      ? `commitState=confirmed_rolled_back | pre-COMMIT error: ${this.failureBeforeCommit}`
      : 'commitState=confirmed_rolled_back'
    this.persistState('failed', 'failed', false, cleanedUp, this.now(), detail)
  }
}

async function closeSessionSafely(session: PsqlSessionLike): Promise<boolean> {
  try {
    await session.close()
    return true
  } catch {
    return false
  }
}

async function execSaleTransaction(
  conn: PsqlSessionLike,
  payload: SaleCallPayload,
  markDispatched: () => void,
  signal: AbortSignal,
): Promise<SaleRpcResult> {
  if (!conn.isIdentityVerified) {
    throw new Error('SECURITY GATE: cannot dispatch sale on unverified psql session.')
  }
  markDispatched()
  const res = await conn.execWrite(`BEGIN READ WRITE;\n${buildRecordSaleCallSql(payload)}\nCOMMIT;`, {
    expectFailure: false,
    signal,
  })
  if (!res.ok) {
    throw new PsqlQueryError(res.message, { sqlstate: res.sqlstate, hint: res.hint, exitCode: res.exitCode })
  }
  return parseSingleJsonLine<SaleRpcResult>(res.lines, payload.note)
}

async function verifyTrackABaseline(
  openSession: (label: string, signal?: AbortSignal) => Promise<PsqlSessionLike>,
  users: ResolvedPhase7UserIds,
): Promise<void> {
  const session = await openSession('track-a-preflight')
  try {
    const sql = `
SELECT
  (SELECT pg_catalog.count(*) FROM public.businesses b
   WHERE (b.id = ${sqlTextLiteral(TRACK_A_BUSINESS_A_ID)} AND b.owner_user_id = ${sqlTextLiteral(users.u7a)} AND b.is_active = true)
      OR (b.id = ${sqlTextLiteral(TRACK_A_BUSINESS_B_ID)} AND b.owner_user_id = ${sqlTextLiteral(users.u7b)} AND b.is_active = true))::text
  || '|' ||
  (SELECT pg_catalog.count(*) FROM public.products p
   WHERE p.business_id IN (${sqlTextLiteral(TRACK_A_BUSINESS_A_ID)}, ${sqlTextLiteral(TRACK_A_BUSINESS_B_ID)}))::text
  || '|' ||
  (SELECT pg_catalog.count(*) FROM public.inventory_movements m
   WHERE m.business_id IN (${sqlTextLiteral(TRACK_A_BUSINESS_A_ID)}, ${sqlTextLiteral(TRACK_A_BUSINESS_B_ID)})
     AND m.movement_type = 'initial_import')::text
  || '|' ||
  (SELECT pg_catalog.count(*) FROM public.sales s
   WHERE s.business_id IN (${sqlTextLiteral(TRACK_A_BUSINESS_A_ID)}, ${sqlTextLiteral(TRACK_A_BUSINESS_B_ID)}))::text
  || '|' ||
  (SELECT pg_catalog.count(*) FROM public.business_invoice_counters c
   WHERE c.business_id IN (${sqlTextLiteral(TRACK_A_BUSINESS_A_ID)}, ${sqlTextLiteral(TRACK_A_BUSINESS_B_ID)}))::text
  || '|' ||
  (SELECT pg_catalog.count(*) FROM public.businesses b
   WHERE b.is_active = true AND pg_catalog.lower(b.store_name) LIKE '%${PROTECTED_MANUAL_STORE_NAMES[0]}%'
     AND b.id IN (${sqlTextLiteral(TRACK_A_BUSINESS_A_ID)}, ${sqlTextLiteral(TRACK_A_BUSINESS_B_ID)}))::text;
`
    const line = parseSingleTextLine(await session.queryReadOnly(sql), 'track-a-preflight')
    const [bizCount, prodCount, initMovCount, salesCount, counterCount, protectedHit] = line.split('|')
    if (
      bizCount !== '2' ||
      prodCount !== '7' ||
      initMovCount !== '6' ||
      salesCount !== '0' ||
      counterCount !== '0' ||
      protectedHit !== '0'
    ) {
      throw new Error(
        `Track A pre-flight baseline mismatch (biz=${bizCount}, prod=${prodCount}, init=${initMovCount}, sales=${salesCount}, counters=${counterCount}, protected=${protectedHit}).`,
      )
    }
  } finally {
    await session.close()
  }
}

function assertRegistryCleanForTrackA(registry: Phase7RunRegistry, runId: string): void {
  const states = registry.listRunStates()
  const reasons: string[] = []
  for (const prior of states) {
    if (prior.runId === runId || prior.runId.startsWith(`${runId}-`)) {
      reasons.push(`Duplicate runId prefix "${runId}" already recorded (${prior.runId}).`)
    }
    if (prior.status === 'running') {
      reasons.push(`Prior run "${prior.runId}" is still marked running.`)
    }
    const unresolved = detectUnresolvedWorkers(prior)
    if (unresolved.length > 0) {
      reasons.push(`Prior run "${prior.runId}" has ${unresolved.length} unresolved worker(s).`)
    }
    if (hasPendingManualReview(prior)) {
      reasons.push(`Prior run "${prior.runId}" has pending manual review items (${prior.status}).`)
    }
  }
  for (const bizId of [TRACK_A_BUSINESS_A_ID, TRACK_A_BUSINESS_B_ID]) {
    const keyGate = assertCanIssueNewIdempotencyKey(states, bizId)
    if (!keyGate.ok) reasons.push(...keyGate.reasons)
  }
  if (reasons.length > 0) {
    throw new Error(`Refusing to start Track A before preflight: ${reasons.join(' ')}`)
  }
}

/**
 * Executes Stage 9 Phase 7 Track A (P7A-01 through P7A-07) strictly against
 * wpqhaudrhvbulfejmvkk using verified psql sessions and bounded worker pools.
 */
export async function runPhase7TrackA(deps: TrackARunnerDeps = {}): Promise<TrackAReport> {
  const runId = deps.runId ?? 'phase7-track-a-run1'
  const runtimeDir = deps.runtimeDir ?? DEFAULT_EXTERNAL_CACHE_DIR
  const registryDir = deps.registryDir ?? DEFAULT_TRACK_A_REGISTRY_DIR
  const now = deps.now ?? (() => new Date().toISOString())
  const delay = deps.delayMs ?? defaultDelay
  const workerTimeoutMs = deps.workerTimeoutMs ?? 45_000
  const cancelGraceMs = deps.cancelGraceMs ?? 2_000
  const timestampAdvanceMs = deps.timestampAdvanceMs ?? 150
  const lockObservationTimeoutMs = deps.lockObservationTimeoutMs ?? 3_500
  const lockPollIntervalMs = deps.lockPollIntervalMs ?? 50
  const clockMs = deps.clockMs ?? (() => Date.now())

  if (!Number.isFinite(lockObservationTimeoutMs) || lockObservationTimeoutMs <= 0 || lockObservationTimeoutMs >= 5_000) {
    throw new RangeError(`lockObservationTimeoutMs must be > 0 and < 5000ms (got ${lockObservationTimeoutMs}).`)
  }
  if (!Number.isFinite(lockPollIntervalMs) || lockPollIntervalMs <= 0) {
    throw new RangeError(`lockPollIntervalMs must be > 0 (got ${lockPollIntervalMs}).`)
  }

  const { cache } = prepareAndVerifyCredentialCache(runtimeDir)
  assertTrackBCacheProvenance(cache)

  const users: ResolvedPhase7UserIds = {
    u7a: assertSafeUuid(cache.accounts.u7a.userId!, false, 'u7a'),
    u7b: assertSafeUuid(cache.accounts.u7b.userId!, false, 'u7b'),
    u7i: assertSafeUuid(cache.accounts.u7i.userId!, false, 'u7i'),
  }

  const pgEnv = deps.postgresEnv ?? process.env
  const psqlPath = deps.psqlPath ?? DEFAULT_PSQL_PATH
  const openSession: (label: string, signal?: AbortSignal) => Promise<PsqlSessionLike> =
    deps.openSession ??
    ((label, signal) =>
      VerifiedPsqlSession.open({
        postgresEnv: pgEnv,
        psqlPath,
        spawnImpl: deps.spawnImpl,
        signal,
        label,
      }))

  const registry = new Phase7RunRegistry(registryDir)
  assertRegistryCleanForTrackA(registry, runId)
  await verifyTrackABaseline(openSession, users)

  // ---- P7A-01: Concurrent same-business counter creation race & serialization ----
  const p7a01Payloads = Array.from({ length: 5 }, (_, idx): SaleCallPayload => ({
    businessId: TRACK_A_BUSINESS_A_ID,
    actorUserId: users.u7a,
    idempotencyKey: trackAKey(idx + 1),
    paymentMethod: 'cash',
    items: [{ product_id: PRODUCT_BY_ALIAS.P7A_BULK.id, quantity: '1.000' }],
    note: buildSaleTraceNote(runId, `p7a01-w${idx + 1}`, 'P7A-01'),
  }))
  const p7a01Barrier = createStepBarrier(5)
  const p7a01Results = await runPoolStep<SaleRpcResult>({
    runId: `${runId}-p7a01`,
    workers: p7a01Payloads.map((p, idx) => makeWorkerSpec(`p7a01-w${idx + 1}`, p)),
    maxConcurrency: 5,
    workerTimeoutMs,
    cancelGraceMs,
    registry,
    openSession,
    now,
    executeWorker: async (conn, worker, markDispatched, signal) => {
      const idx = Number(worker.workerId.replace('p7a01-w', '')) - 1
      await p7a01Barrier.arriveAndWait(signal)
      const res = await execSaleTransaction(conn, p7a01Payloads[idx], markDispatched, signal)
      if (res.replayed !== false) {
        return { outcome: { kind: 'failed', dispatched: true, detail: 'Expected replayed=false in P7A-01.' } }
      }
      return { outcome: { kind: 'succeeded', detail: `Committed ${res.invoice_number}` }, result: res }
    },
  })
  const seqs01 = [...p7a01Results.values()].map((r) => r.invoice_seq).sort((a, b) => a - b)
  if (seqs01.join(',') !== '1,2,3,4,5') {
    throw new Error(`P7A-01 expected gapless sequences 1..5, got [${seqs01.join(',')}].`)
  }

  // ---- P7A-02: Cross-business non-blocking concurrency ----
  const p7a02PayloadA: SaleCallPayload = {
    businessId: TRACK_A_BUSINESS_A_ID,
    actorUserId: users.u7a,
    idempotencyKey: trackAKey(6),
    paymentMethod: 'upi',
    items: [{ product_id: PRODUCT_BY_ALIAS.P7A_BULK.id, quantity: '1.000' }],
    note: buildSaleTraceNote(runId, 'p7a02-b7a', 'P7A-02'),
  }
  const p7a02PayloadsB: readonly SaleCallPayload[] = [
    {
      businessId: TRACK_A_BUSINESS_B_ID,
      actorUserId: users.u7b,
      idempotencyKey: trackAKey(7),
      paymentMethod: 'card',
      items: [{ product_id: PRODUCT_BY_ALIAS.P7B_ITEM.id, quantity: '2.000' }],
      note: buildSaleTraceNote(runId, 'p7a02-b7b-1', 'P7A-02'),
    },
    {
      businessId: TRACK_A_BUSINESS_B_ID,
      actorUserId: users.u7b,
      idempotencyKey: trackAKey(8),
      paymentMethod: 'cash',
      items: [{ product_id: PRODUCT_BY_ALIAS.P7B_ITEM.id, quantity: '2.000' }],
      note: buildSaleTraceNote(runId, 'p7a02-b7b-2', 'P7A-02'),
    },
  ]

  const holderTracker02 = new HolderTransactionTracker({
    registry,
    runId: `${runId}-p7a02-holder`,
    workerId: 'p7a02-holder-b7a',
    businessId: p7a02PayloadA.businessId,
    idempotencyKey: p7a02PayloadA.idempotencyKey,
    payloadHash: computeSalePayloadHash(p7a02PayloadA),
    now,
    deferInitialPersist: true,
  })
  const sessionA02 = await openSession('p7a02-holder-b7a')
  try {
    holderTracker02.markTransactionOpened()
    const holderOpen = await sessionA02.execWrite(
      `BEGIN READ WRITE;\n${buildRecordSaleCallSql(p7a02PayloadA)}`,
    )
    if (!holderOpen.ok) {
      throw new Error(`P7A-02 B7A holder failed opening sale: ${holderOpen.message}`)
    }
    const resAUncommitted = parseSingleJsonLine<SaleRpcResult>(holderOpen.lines, 'P7A-02-B7A')

    const p7a02Barrier = createStepBarrier(2)
    const bResults02 = await runPoolStep<SaleRpcResult>({
      runId: `${runId}-p7a02-b7b`,
      workers: p7a02PayloadsB.map((p, idx) => makeWorkerSpec(`p7a02-b7b-${idx + 1}`, p)),
      maxConcurrency: 2,
      workerTimeoutMs,
      cancelGraceMs,
      registry,
      openSession,
      now,
      executeWorker: async (conn, worker, markDispatched, signal) => {
        const idx = worker.workerId.endsWith('-1') ? 0 : 1
        await p7a02Barrier.arriveAndWait(signal)
        const res = await execSaleTransaction(conn, p7a02PayloadsB[idx], markDispatched, signal)
        return { outcome: { kind: 'succeeded', detail: `Committed B7B ${res.invoice_number}` }, result: res }
      },
    })
    const seqs02B = [...bResults02.values()].map((r) => r.invoice_seq).sort((a, b) => a - b)
    if (seqs02B.join(',') !== '1,2') {
      throw new Error(`P7A-02 expected B7B sequences 1,2 while B7A held lock, got [${seqs02B.join(',')}].`)
    }
    await holderTracker02.commit(() =>
      sessionA02.execWrite("COMMIT;\nSELECT 'COMMIT_CONFIRMED';"),
    )
    if (resAUncommitted.invoice_seq !== 6) {
      throw new Error(`P7A-02 expected B7A invoice_seq=6, got ${resAUncommitted.invoice_seq}.`)
    }
  } catch (err) {
    holderTracker02.recordPreCommitFailure(err)
    if (holderTracker02.state === 'not_dispatched') {
      await holderTracker02.rollback(() =>
        sessionA02.execWrite("ROLLBACK;\nSELECT 'ROLLBACK_CONFIRMED';"),
      )
    }
    throw err
  } finally {
    const cleanedUp = await closeSessionSafely(sessionA02)
    holderTracker02.finalizeAfterClose(cleanedUp)
  }

  // ---- P7A-03: Real 5-second lock_timeout (55P03) & safe same-key retry ----
  const p7a03Payload: SaleCallPayload = {
    businessId: TRACK_A_BUSINESS_A_ID,
    actorUserId: users.u7a,
    idempotencyKey: trackAKey(9),
    paymentMethod: 'cash',
    items: [{ product_id: PRODUCT_BY_ALIAS.P7A_BULK.id, quantity: '1.000' }],
    note: buildSaleTraceNote(runId, 'p7a03-caller', 'P7A-03'),
  }
  const lockHolder03 = await openSession('p7a03-counter-lock-holder')
  try {
    const holdRes = await lockHolder03.execWrite(
      `BEGIN READ WRITE;\nSELECT last_invoice_seq::text FROM public.business_invoice_counters WHERE business_id = ${sqlTextLiteral(TRACK_A_BUSINESS_A_ID)} FOR UPDATE;`,
    )
    if (!holdRes.ok) {
      throw new Error(`P7A-03 failed locking B7A counter: ${holdRes.message}`)
    }
    await runPoolStep<void>({
      runId: `${runId}-p7a03-timeout`,
      workers: [makeWorkerSpec('p7a03-timeout-w1', p7a03Payload)],
      maxConcurrency: 1,
      workerTimeoutMs,
      cancelGraceMs,
      registry,
      openSession,
      now,
      executeWorker: async (conn, _worker, markDispatched, signal) => {
        markDispatched()
        const failRes = await conn.execWrite(
          `BEGIN READ WRITE;\n${buildRecordSaleCallSql(p7a03Payload)}\nCOMMIT;`,
          { expectFailure: true, signal },
        )
        if (failRes.ok || failRes.sqlstate !== '55P03') {
          return {
            outcome: {
              kind: 'failed',
              dispatched: true,
              detail: `Expected SQLSTATE 55P03 on P7A-03, got ok=${failRes.ok} sqlstate=${failRes.ok ? 'none' : failRes.sqlstate}`,
            },
          }
        }
        return { outcome: { kind: 'succeeded', detail: 'Observed expected SQLSTATE 55P03 lock_timeout' } }
      },
    })
  } finally {
    await lockHolder03.execWrite('ROLLBACK;').catch(() => undefined)
    await lockHolder03.close()
  }

  // Same-key + same-payload safe retry after lock release (must get INV-000007, no gap).
  const p7a03RetryMap = await runPoolStep<SaleRpcResult>({
    runId: `${runId}-p7a03-retry`,
    workers: [makeWorkerSpec('p7a03-retry-w1', p7a03Payload, true)],
    maxConcurrency: 1,
    workerTimeoutMs,
    cancelGraceMs,
    registry,
    openSession,
    now,
    executeWorker: async (conn, _worker, markDispatched, signal) => {
      const res = await execSaleTransaction(conn, p7a03Payload, markDispatched, signal)
      if (res.invoice_seq !== 7 || res.replayed !== false) {
        return {
          outcome: {
            kind: 'failed',
            dispatched: true,
            detail: `Expected seq=7, replayed=false after 55P03 retry; got seq=${res.invoice_seq}, replayed=${res.replayed}.`,
          },
        }
      }
      return { outcome: { kind: 'succeeded', detail: `Safe retry committed ${res.invoice_number}` }, result: res }
    },
  })
  const committed03 = p7a03RetryMap.get('p7a03-retry-w1')!

  // ---- P7A-04: Committed replay, different-payload conflict, and concurrent races ----
  const p7a03ConflictPayload: SaleCallPayload = {
    ...p7a03Payload,
    items: [{ product_id: PRODUCT_BY_ALIAS.P7A_BULK.id, quantity: '2.000' }],
    note: buildSaleTraceNote(runId, 'p7a04-conflict', 'P7A-04b'),
  }
  await runPoolStep<void>({
    runId: `${runId}-p7a04-seq`,
    workers: [
      makeWorkerSpec('p7a04-replay-after-commit', p7a03Payload, true),
      makeWorkerSpec('p7a04-conflict-after-commit', p7a03ConflictPayload, true),
    ],
    maxConcurrency: 1,
    workerTimeoutMs,
    cancelGraceMs,
    registry,
    openSession,
    now,
    executeWorker: async (conn, worker, markDispatched, signal) => {
      if (worker.workerId === 'p7a04-replay-after-commit') {
        const res = await execSaleTransaction(conn, p7a03Payload, markDispatched, signal)
        if (!res.replayed || res.sale_id !== committed03.sale_id || res.invoice_seq !== 7) {
          return { outcome: { kind: 'failed', dispatched: true, detail: 'P7A-04(a) replay mismatch.' } }
        }
        return { outcome: { kind: 'succeeded', detail: 'P7A-04(a) committed replay matched.' } }
      }
      markDispatched()
      const errRes = await conn.execWrite(
        `BEGIN READ WRITE;\n${buildRecordSaleCallSql(p7a03ConflictPayload)}\nCOMMIT;`,
        { expectFailure: true, signal },
      )
      if (errRes.ok || errRes.sqlstate !== '22023' || errRes.hint !== 'idempotency_key_conflict') {
        return {
          outcome: {
            kind: 'failed',
            dispatched: true,
            detail: `P7A-04(b) expected 22023/idempotency_key_conflict, got ok=${errRes.ok}`,
          },
        }
      }
      return { outcome: { kind: 'succeeded', detail: 'P7A-04(b) rejected conflicting payload.' } }
    },
  })

  // P7A-04(c): Concurrent identical-key race (seq 8).
  const p7a04ReplayRacePayload: SaleCallPayload = {
    businessId: TRACK_A_BUSINESS_A_ID,
    actorUserId: users.u7a,
    idempotencyKey: trackAKey(10),
    paymentMethod: 'cash',
    items: [{ product_id: PRODUCT_BY_ALIAS.P7A_BULK.id, quantity: '1.000' }],
    note: buildSaleTraceNote(runId, 'p7a04c-race', 'P7A-04c'),
  }
  const barrier04c = createStepBarrier(2)
  const race04c = await runPoolStep<SaleRpcResult>({
    runId: `${runId}-p7a04c`,
    workers: [
      makeWorkerSpec('p7a04c-w1', p7a04ReplayRacePayload, true),
      makeWorkerSpec('p7a04c-w2', p7a04ReplayRacePayload, true),
    ],
    maxConcurrency: 2,
    workerTimeoutMs,
    cancelGraceMs,
    registry,
    openSession,
    now,
    executeWorker: async (conn, _worker, markDispatched, signal) => {
      await barrier04c.arriveAndWait(signal)
      const res = await execSaleTransaction(conn, p7a04ReplayRacePayload, markDispatched, signal)
      return { outcome: { kind: 'succeeded', detail: `replayed=${res.replayed}` }, result: res }
    },
  })
  const race04cVals = [...race04c.values()]
  if (
    race04cVals.filter((r) => !r.replayed).length !== 1 ||
    race04cVals.filter((r) => r.replayed).length !== 1 ||
    race04cVals[0].sale_id !== race04cVals[1].sale_id ||
    race04cVals[0].invoice_seq !== 8
  ) {
    throw new Error('P7A-04(c) concurrent replay race did not converge cleanly on invoice_seq=8.')
  }

  // P7A-04(d): Concurrent different-payload race (seq 9) — derive stock expectation from actual winner!
  const p7a04dKey = trackAKey(11)
  const p7a04dPayload1: SaleCallPayload = {
    businessId: TRACK_A_BUSINESS_A_ID,
    actorUserId: users.u7a,
    idempotencyKey: p7a04dKey,
    paymentMethod: 'cash',
    items: [{ product_id: PRODUCT_BY_ALIAS.P7A_BULK.id, quantity: '1.000' }],
    note: buildSaleTraceNote(runId, 'p7a04d-w1', 'P7A-04d'),
  }
  const p7a04dPayload2: SaleCallPayload = {
    businessId: TRACK_A_BUSINESS_A_ID,
    actorUserId: users.u7a,
    idempotencyKey: p7a04dKey,
    paymentMethod: 'cash',
    items: [{ product_id: PRODUCT_BY_ALIAS.P7A_BULK.id, quantity: '2.000' }],
    note: buildSaleTraceNote(runId, 'p7a04d-w2', 'P7A-04d'),
  }
  const barrier04d = createStepBarrier(2)
  const race04d = await runPoolStep<
    | { readonly won: true; readonly qty: 1 | 2; readonly sale: SaleRpcResult }
    | { readonly won: false }
  >({
    runId: `${runId}-p7a04d`,
    workers: [
      makeWorkerSpec('p7a04d-qty1', p7a04dPayload1, true),
      makeWorkerSpec('p7a04d-qty2', p7a04dPayload2, true),
    ],
    maxConcurrency: 2,
    workerTimeoutMs,
    cancelGraceMs,
    registry,
    openSession,
    now,
    executeWorker: async (conn, worker, markDispatched, signal) => {
      const isQty1 = worker.workerId === 'p7a04d-qty1'
      const payload = isQty1 ? p7a04dPayload1 : p7a04dPayload2
      await barrier04d.arriveAndWait(signal)
      markDispatched()
      const res = await conn.execWrite(`BEGIN READ WRITE;\n${buildRecordSaleCallSql(payload)}\nCOMMIT;`, {
        expectFailure: true,
        signal,
      })
      if (res.ok) {
        const sale = parseSingleJsonLine<SaleRpcResult>(res.lines, worker.workerId)
        return {
          outcome: { kind: 'succeeded', detail: `Winner committed ${sale.invoice_number}` },
          result: { won: true, qty: isQty1 ? 1 : 2, sale },
        }
      }
      if (res.sqlstate === '22023' && res.hint === 'idempotency_key_conflict') {
        return {
          outcome: { kind: 'succeeded', detail: 'Loser rejected with 22023/idempotency_key_conflict' },
          result: { won: false },
        }
      }
      return {
        outcome: {
          kind: 'failed',
          dispatched: true,
          detail: `Unexpected P7A-04(d) error: ${res.sqlstate}/${res.hint}`,
        },
      }
    },
  })
  const winners04d = [...race04d.values()].filter(
    (entry): entry is { readonly won: true; readonly qty: 1 | 2; readonly sale: SaleRpcResult } => entry.won,
  )
  const losers04d = [...race04d.values()].filter((entry) => !entry.won)
  if (winners04d.length !== 1 || losers04d.length !== 1 || winners04d[0].sale.invoice_seq !== 9) {
    throw new Error('P7A-04(d) expected exactly 1 winner (seq 9) and 1 conflict rejection.')
  }
  const winningConflictQty = winners04d[0].qty
  const expectedWinnerTotal = winningConflictQty === 1 ? 55 : 110
  if (Number(winners04d[0].sale.total_amount) !== expectedWinnerTotal) {
    throw new Error(
      `P7A-04(d) winner qty=${winningConflictQty} expected total_amount=${expectedWinnerTotal}, got ${winners04d[0].sale.total_amount}.`,
    )
  }

  // ---- P7A-05: Limited-stock concurrent checkout integrity (P7A_SCARCE = 10, 5 x 4) ----
  const p7a05Payloads = Array.from({ length: 5 }, (_, idx): SaleCallPayload => ({
    businessId: TRACK_A_BUSINESS_A_ID,
    actorUserId: users.u7a,
    idempotencyKey: trackAKey(12 + idx),
    paymentMethod: 'cash',
    items: [{ product_id: PRODUCT_BY_ALIAS.P7A_SCARCE.id, quantity: '4.000' }],
    note: buildSaleTraceNote(runId, `p7a05-w${idx + 1}`, 'P7A-05'),
  }))
  const barrier05 = createStepBarrier(5)
  const results05 = await runPoolStep<{ readonly committed: boolean; readonly seq?: number }>({
    runId: `${runId}-p7a05`,
    workers: p7a05Payloads.map((p, idx) => makeWorkerSpec(`p7a05-w${idx + 1}`, p)),
    maxConcurrency: 5,
    workerTimeoutMs,
    cancelGraceMs,
    registry,
    openSession,
    now,
    executeWorker: async (conn, worker, markDispatched, signal) => {
      const idx = Number(worker.workerId.replace('p7a05-w', '')) - 1
      await barrier05.arriveAndWait(signal)
      markDispatched()
      const res = await conn.execWrite(`BEGIN READ WRITE;\n${buildRecordSaleCallSql(p7a05Payloads[idx])}\nCOMMIT;`, {
        expectFailure: true,
        signal,
      })
      if (res.ok) {
        const sale = parseSingleJsonLine<SaleRpcResult>(res.lines, worker.workerId)
        return {
          outcome: { kind: 'succeeded', detail: `Committed ${sale.invoice_number}` },
          result: { committed: true, seq: sale.invoice_seq },
        }
      }
      if (res.sqlstate === '22023' && res.hint === 'insufficient_stock') {
        return {
          outcome: { kind: 'succeeded', detail: 'Rejected cleanly with insufficient_stock' },
          result: { committed: false },
        }
      }
      return {
        outcome: { kind: 'failed', dispatched: true, detail: `Unexpected P7A-05 outcome: ${res.sqlstate}/${res.hint}` },
      }
    },
  })
  const committed05 = [...results05.values()].filter((r) => r.committed).map((r) => r.seq!).sort((a, b) => a - b)
  const rejected05 = [...results05.values()].filter((r) => !r.committed)
  if (committed05.join(',') !== '10,11' || rejected05.length !== 3) {
    throw new Error(`P7A-05 expected 2 commits [10,11] and 3 insufficient_stock rejections, got [${committed05.join(',')}].`)
  }

  // ---- P7A-06: adjust_inventory_stock ('restock') vs record_sale product-lock overlap ----
  const adjustSql06 = buildAdjustStockCallSql({
    actorUserId: users.u7a,
    productId: PRODUCT_BY_ALIAS.P7A_REV_1.id,
    quantityDelta: '5.000',
    movementType: 'restock',
    note: `phase7|run=${runId}|case=P7A-06`,
  })
  const salePayload06: SaleCallPayload = {
    businessId: TRACK_A_BUSINESS_A_ID,
    actorUserId: users.u7a,
    idempotencyKey: trackAKey(17),
    paymentMethod: 'upi',
    // Pass reverse UUID order [P7A_REV_2, P7A_REV_1] to exercise ORDER BY p.id + product lock overlap.
    items: [
      { product_id: PRODUCT_BY_ALIAS.P7A_REV_2.id, quantity: '1.000' },
      { product_id: PRODUCT_BY_ALIAS.P7A_REV_1.id, quantity: '2.000' },
    ],
    note: buildSaleTraceNote(runId, 'p7a06-sale', 'P7A-06'),
  }
  // adjust_inventory_stock has no database idempotency_key; trackAKey(90) is used
  // strictly as a local registry correlation identifier, never for DB idempotency.
  const restockRegistryCorrelationKey06 = trackAKey(90)
  const restockHash06 = computeAdjustStockPayloadHash({
    businessId: TRACK_A_BUSINESS_A_ID,
    productId: PRODUCT_BY_ALIAS.P7A_REV_1.id,
    quantityDelta: '5.000',
    movementType: 'restock',
    note: `phase7|run=${runId}|case=P7A-06`,
  })
  const holderTracker06 = new HolderTransactionTracker({
    registry,
    runId: `${runId}-p7a06-restock`,
    workerId: 'p7a06-restock-holder',
    businessId: TRACK_A_BUSINESS_A_ID,
    idempotencyKey: restockRegistryCorrelationKey06,
    payloadHash: restockHash06,
    operationKind: 'non_idempotent_stock_adjustment',
    now,
    deferInitialPersist: true,
  })
  let restockSession06: PsqlSessionLike | null = null
  let observerSession06: PsqlSessionLike | null = null
  let salePromise06: Promise<ReadonlyMap<string, SaleRpcResult>> | null = null
  const saleCancel06 = new AbortController()

  try {
    restockSession06 = await openSession('p7a06-restock-holder')
    observerSession06 = await openSession('p7a06-lock-observer')
    const activeRestock06 = restockSession06
    const restockPid06 = activeRestock06.pid
    if (restockPid06 === null || !Number.isInteger(restockPid06) || restockPid06 <= 0) {
      throw new Error('P7A-06 adjustment session did not capture a valid pg_backend_pid().')
    }
    holderTracker06.markTransactionOpened()
    const beginRestock = await activeRestock06.execWrite(`BEGIN READ WRITE;\n${adjustSql06}`)
    if (!beginRestock.ok) {
      throw new Error(`P7A-06 restock failed to acquire product lock: ${beginRestock.message}`)
    }

    let resolveSalePid!: (pid: number) => void
    let rejectSalePid!: (err: Error) => void
    const salePidPromise = new Promise<number>((res, rej) => {
      resolveSalePid = res
      rejectSalePid = rej
    })

    salePromise06 = runPoolStep<SaleRpcResult>({
      runId: `${runId}-p7a06`,
      workers: [makeWorkerSpec('p7a06-sale-w1', salePayload06)],
      maxConcurrency: 1,
      workerTimeoutMs,
      cancelGraceMs,
      registry,
      openSession,
      now,
      executeWorker: async (conn, _worker, markDispatched, poolSignal) => {
        const salePid = conn.pid
        if (!conn.isIdentityVerified || salePid === null || !Number.isInteger(salePid) || salePid <= 0) {
          const pidErr = new Error('P7A-06 record_sale worker connection lacked verified pg_backend_pid().')
          rejectSalePid(pidErr)
          throw pidErr
        }
        resolveSalePid(salePid)
        const combined = combineAbortSignals(poolSignal, saleCancel06.signal)
        try {
          const res = await execSaleTransaction(conn, salePayload06, markDispatched, combined.signal)
          return { outcome: { kind: 'succeeded', detail: `Committed ${res.invoice_number}` }, result: res }
        } finally {
          combined.dispose()
        }
      },
    })

    // Fail fast on pid wait if the worker aborts before obtaining a backend pid.
    const earlySaleFailure = salePromise06.then(
      () => {
        throw new Error('P7A-06 worker settled before reporting pg_backend_pid().')
      },
      (err: unknown) => {
        throw err instanceof Error ? err : new Error(String(err))
      },
    )
    earlySaleFailure.catch(() => undefined)
    const targetSalePid = await Promise.race([salePidPromise, earlySaleFailure])

    // Positively confirm targetSalePid is actively waiting on a lock held by restockPid06
    // via pg_stat_activity + pg_blocking_pids(), bounded strictly below PostgreSQL's 5s lock_timeout.
    const observeAbort06 = new AbortController()
    const earlySaleMonitor = salePromise06.then(
      () => {
        observeAbort06.abort(new Error('P7A-06 record_sale completed without blocking on P7A_REV_1 lock.'))
        throw new Error('P7A-06 record_sale completed without blocking on P7A_REV_1 lock.')
      },
      (err: unknown) => {
        const wrapped = err instanceof Error ? err : new Error(String(err))
        observeAbort06.abort(wrapped)
        throw wrapped
      },
    )
    // Prevent unhandled rejection when observeBlockingLockWait wins or errors first.
    earlySaleMonitor.catch(() => undefined)

    try {
      await Promise.race([
        observeBlockingLockWait({
          observerSession: observerSession06,
          targetPid: targetSalePid,
          expectedBlockerPid: restockPid06,
          timeoutMs: lockObservationTimeoutMs,
          pollIntervalMs: lockPollIntervalMs,
          delay,
          clockMs,
          signal: observeAbort06.signal,
        }),
        earlySaleMonitor,
      ])
    } catch (observeErr) {
      saleCancel06.abort(observeErr)
      throw observeErr
    }

    await holderTracker06.commit(() =>
      activeRestock06.execWrite("COMMIT;\nSELECT 'COMMIT_CONFIRMED';"),
    )

    const p7a06Map = await salePromise06
    const sale06 = p7a06Map.get('p7a06-sale-w1')!
    if (sale06.invoice_seq !== 12) {
      throw new Error(`P7A-06 expected invoice_seq=12, got ${sale06.invoice_seq}.`)
    }
  } catch (err) {
    holderTracker06.recordPreCommitFailure(err)
    throw err
  } finally {
    // Wait for worker session settlement before rolling back or closing holder/observer sessions.
    if (salePromise06 !== null) {
      await salePromise06.catch(() => undefined)
    }
    if (restockSession06 !== null) {
      const closingRestock06 = restockSession06
      if (holderTracker06.state === 'not_dispatched') {
        await holderTracker06.rollback(() =>
          closingRestock06.execWrite("ROLLBACK;\nSELECT 'ROLLBACK_CONFIRMED';"),
        )
      }
      if (observerSession06 !== null) {
        await closeSessionSafely(observerSession06)
      }
      const restockClosed = await closeSessionSafely(closingRestock06)
      holderTracker06.finalizeAfterClose(restockClosed)
    } else if (observerSession06 !== null) {
      await closeSessionSafely(observerSession06)
    }
  }

  // ---- P7A-07: Timestamp inversion, rollback & dirty-read isolation, mid-RPC failure ----
  const payload07T2: SaleCallPayload = {
    businessId: TRACK_A_BUSINESS_A_ID,
    actorUserId: users.u7a,
    idempotencyKey: trackAKey(18),
    paymentMethod: 'cash',
    items: [{ product_id: PRODUCT_BY_ALIAS.P7A_BULK.id, quantity: '1.000' }],
    note: buildSaleTraceNote(runId, 'p7a07-t2', 'P7A-07a'),
  }
  const payload07T1: SaleCallPayload = {
    businessId: TRACK_A_BUSINESS_A_ID,
    actorUserId: users.u7a,
    idempotencyKey: trackAKey(19),
    paymentMethod: 'cash',
    items: [{ product_id: PRODUCT_BY_ALIAS.P7A_BULK.id, quantity: '1.000' }],
    note: buildSaleTraceNote(runId, 'p7a07-t1', 'P7A-07a'),
  }

  const holderTracker07a = new HolderTransactionTracker({
    registry,
    runId: `${runId}-p7a07a-holder`,
    workerId: 'p7a07a-holder-t1',
    businessId: payload07T1.businessId,
    idempotencyKey: payload07T1.idempotencyKey,
    payloadHash: computeSalePayloadHash(payload07T1),
    now,
    deferInitialPersist: true,
  })
  const sessionT1 = await openSession('p7a07-ts-t1')
  try {
    holderTracker07a.markTransactionOpened()
    const startT1 = await sessionT1.execWrite('BEGIN READ WRITE;\nSELECT pg_catalog.transaction_timestamp()::text;')
    if (!startT1.ok) {
      throw new Error(`P7A-07 T1 failed starting transaction: ${startT1.message}`)
    }
    await delay(timestampAdvanceMs)

    const t2Map = await runPoolStep<SaleRpcResult>({
      runId: `${runId}-p7a07-t2`,
      workers: [makeWorkerSpec('p7a07-t2-w1', payload07T2)],
      maxConcurrency: 1,
      workerTimeoutMs,
      cancelGraceMs,
      registry,
      openSession,
      now,
      executeWorker: async (conn, _worker, markDispatched, signal) => {
        const res = await execSaleTransaction(conn, payload07T2, markDispatched, signal)
        return { outcome: { kind: 'succeeded', detail: `Committed ${res.invoice_number}` }, result: res }
      },
    })
    const resT2 = t2Map.get('p7a07-t2-w1')!

    const openT1Sale = await sessionT1.execWrite(buildRecordSaleCallSql(payload07T1))
    if (!openT1Sale.ok) {
      throw new Error(`P7A-07 T1 sale execution failed prior to COMMIT: ${openT1Sale.message}`)
    }
    const resT1 = parseSingleJsonLine<SaleRpcResult>(openT1Sale.lines, 'P7A-07-T1')
    await holderTracker07a.commit(() =>
      sessionT1.execWrite("COMMIT;\nSELECT 'COMMIT_CONFIRMED';"),
    )
    if (resT2.invoice_seq !== 13 || resT1.invoice_seq !== 14) {
      throw new Error(`P7A-07(a) expected sequences T2=13, T1=14; got T2=${resT2.invoice_seq}, T1=${resT1.invoice_seq}.`)
    }
    if (!(Date.parse(resT1.created_at) < Date.parse(resT2.created_at))) {
      throw new Error(
        `P7A-07(a) expected timestamp inversion (T1.created_at=${resT1.created_at} < T2.created_at=${resT2.created_at}).`,
      )
    }
  } catch (err) {
    holderTracker07a.recordPreCommitFailure(err)
    if (holderTracker07a.state === 'not_dispatched') {
      await holderTracker07a.rollback(() =>
        sessionT1.execWrite("ROLLBACK;\nSELECT 'ROLLBACK_CONFIRMED';"),
      )
    }
    throw err
  } finally {
    const cleanedUp = await closeSessionSafely(sessionT1)
    holderTracker07a.finalizeAfterClose(cleanedUp)
  }

  // P7A-07(b): Explicit ROLLBACK + cross-session dirty-read isolation.
  const payload07Rollback: SaleCallPayload = {
    businessId: TRACK_A_BUSINESS_A_ID,
    actorUserId: users.u7a,
    idempotencyKey: trackAKey(20),
    paymentMethod: 'cash',
    items: [{ product_id: PRODUCT_BY_ALIAS.P7A_BULK.id, quantity: '1.000' }],
    note: buildSaleTraceNote(runId, 'p7a07-rollback', 'P7A-07b'),
  }
  const holderTracker07b = new HolderTransactionTracker({
    registry,
    runId: `${runId}-p7a07b-rollback`,
    workerId: 'p7a07b-rollback-holder',
    businessId: payload07Rollback.businessId,
    idempotencyKey: payload07Rollback.idempotencyKey,
    payloadHash: computeSalePayloadHash(payload07Rollback),
    now,
    deferInitialPersist: true,
  })
  let rollbackSession: PsqlSessionLike | null = null
  let observerSession: PsqlSessionLike | null = null
  try {
    rollbackSession = await openSession('p7a07-rollback-holder')
    observerSession = await openSession('p7a07-observer')
    const activeRollback = rollbackSession
    const activeObserver = observerSession
    holderTracker07b.markTransactionOpened()
    const rbExec = await activeRollback.execWrite(`BEGIN READ WRITE;\n${buildRecordSaleCallSql(payload07Rollback)}`)
    if (!rbExec.ok) {
      throw new Error(`P7A-07(b) uncommitted sale failed: ${rbExec.message}`)
    }
    const dirtyCheckLine = parseSingleTextLine(
      await activeObserver.queryReadOnly(
        `SELECT (SELECT pg_catalog.count(*) FROM public.sales WHERE idempotency_key = ${sqlTextLiteral(payload07Rollback.idempotencyKey)})::text || '|' || (SELECT last_invoice_seq::text FROM public.business_invoice_counters WHERE business_id = ${sqlTextLiteral(TRACK_A_BUSINESS_A_ID)});`,
      ),
      'P7A-07b-dirty-check',
    )
    if (dirtyCheckLine !== '0|14') {
      throw new Error(`P7A-07(b) observer saw uncommitted state: ${dirtyCheckLine} (expected 0|14).`)
    }
    await holderTracker07b.rollback(
      () => activeRollback.execWrite("ROLLBACK;\nSELECT 'ROLLBACK_CONFIRMED';"),
      { requireConfirmedOutput: true },
    )
  } catch (err) {
    holderTracker07b.recordPreCommitFailure(err)
    if (rollbackSession !== null && holderTracker07b.state === 'not_dispatched') {
      const failingRollback = rollbackSession
      await holderTracker07b.rollback(() =>
        failingRollback.execWrite("ROLLBACK;\nSELECT 'ROLLBACK_CONFIRMED';"),
      )
    }
    throw err
  } finally {
    if (observerSession !== null) {
      await closeSessionSafely(observerSession)
    }
    if (rollbackSession !== null) {
      const rbClosed = await closeSessionSafely(rollbackSession)
      holderTracker07b.finalizeAfterClose(rbClosed, { expectedIntentionalRollback: true })
    }
  }

  // P7A-07(c): Mid-RPC failure rollback (inactive product) followed by gapless INV-000015.
  const payload07InactiveFail: SaleCallPayload = {
    businessId: TRACK_A_BUSINESS_A_ID,
    actorUserId: users.u7a,
    idempotencyKey: trackAKey(21),
    paymentMethod: 'cash',
    items: [
      { product_id: PRODUCT_BY_ALIAS.P7A_BULK.id, quantity: '1.000' },
      { product_id: PRODUCT_BY_ALIAS.P7A_INACTIVE.id, quantity: '1.000' },
    ],
    note: buildSaleTraceNote(runId, 'p7a07-inactive-fail', 'P7A-07c'),
  }
  const payload07Final: SaleCallPayload = {
    businessId: TRACK_A_BUSINESS_A_ID,
    actorUserId: users.u7a,
    idempotencyKey: trackAKey(22),
    paymentMethod: 'cash',
    items: [{ product_id: PRODUCT_BY_ALIAS.P7A_BULK.id, quantity: '1.000' }],
    note: buildSaleTraceNote(runId, 'p7a07-final', 'P7A-07c'),
  }

  const final07Map = await runPoolStep<SaleRpcResult | null>({
    runId: `${runId}-p7a07-final`,
    workers: [
      makeWorkerSpec('p7a07-inactive-w1', payload07InactiveFail),
      makeWorkerSpec('p7a07-final-w2', payload07Final),
    ],
    maxConcurrency: 1,
    workerTimeoutMs,
    cancelGraceMs,
    registry,
    openSession,
    now,
    executeWorker: async (conn, worker, markDispatched, signal) => {
      if (worker.workerId === 'p7a07-inactive-w1') {
        markDispatched()
        const failRes = await conn.execWrite(
          `BEGIN READ WRITE;\n${buildRecordSaleCallSql(payload07InactiveFail)}\nCOMMIT;`,
          { expectFailure: true, signal },
        )
        if (failRes.ok || failRes.sqlstate !== '22023' || failRes.hint !== 'product_inactive') {
          return {
            outcome: {
              kind: 'failed',
              dispatched: true,
              detail: `Expected 22023/product_inactive, got ok=${failRes.ok}`,
            },
          }
        }
        return { outcome: { kind: 'succeeded', detail: 'Rejected inactive item atomically' }, result: null }
      }
      const res = await execSaleTransaction(conn, payload07Final, markDispatched, signal)
      if (res.invoice_seq !== 15) {
        return {
          outcome: {
            kind: 'failed',
            dispatched: true,
            detail: `Expected gapless final seq=15 after rollback/failure, got ${res.invoice_seq}.`,
          },
        }
      }
      return { outcome: { kind: 'succeeded', detail: `Committed ${res.invoice_number}` }, result: res }
    },
  })
  if (final07Map.get('p7a07-final-w2')?.invoice_seq !== 15) {
    throw new Error('P7A-07(c) missing final seq=15 confirmation.')
  }

  const p7aBulkFinalStock = await verifyFinalTrackAState(openSession, winningConflictQty)

  return {
    ok: true,
    runId,
    projectRef: ISOLATED_PROJECT_REF,
    serverIdentityVerified: true,
    passedCases: ['P7A-01', 'P7A-02', 'P7A-03', 'P7A-04', 'P7A-05', 'P7A-06', 'P7A-07'],
    p7a04WinningConflictQty: winningConflictQty,
    persistentBoundsVerified: {
      businesses: 2,
      products: 7,
      counters: 2,
      seqB7A: 15,
      seqB7B: 2,
      sales: 17,
      saleItems: 18,
      totalMovements: 25,
      p7aBulkFinalStock,
    },
  }
}

const isCliEntry =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href

if (isCliEntry) {
  runPhase7TrackA()
    .then((report) => {
      process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
    })
    .catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err)
      process.stderr.write(`STOP: ${redactSensitiveText(msg)}\n`)
      process.exitCode = 1
    })
}
