// Worker pool, persistent run-state registry, and fail-closed ambiguous-commit
// recovery logic for Stage 9 Phase 7.
//
// Invariants:
// - Never reuse a runId or launch a new run while earlier workers remain
//   running/unresolved/uncleaned or ambiguous commits await manual review.
// - Never treat a timeout as proof that the underlying worker operation stopped.
// - Always signal explicit cancellation (AbortSignal + optional cancel hook) and
//   wait for confirmed termination before calling closeConnection().
// - If termination cannot be confirmed within cancelGraceMs, mark the worker
//   unresolved, retain its original idempotencyKey + payloadHash, do NOT race
//   cleanup against the running operation, and require manual reconciliation.
// - Never auto-generate a replacement idempotency key while unresolved.

import { randomUUID } from 'node:crypto'
import {
  closeSync,
  constants,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { redactSensitiveText, validateTestEntityIdentifier } from './safetyGuards.ts'

export type Phase7Track = 'track_a_postgres' | 'track_b_postgrest'
export type Phase7RunStatus = 'running' | 'completed' | 'failed' | 'needs_manual_review'
export type WorkerLifecycleStatus =
  | 'pending'
  | 'running'
  | 'succeeded'
  | 'rejected'
  | 'ambiguous'
  | 'unresolved'
  | 'failed'

export const DEFAULT_CANCEL_GRACE_MS = 2_000

export interface Phase7WorkerSpec {
  readonly workerId: string
  readonly businessId: string
  readonly businessName?: string
  readonly idempotencyKey: string
  readonly payloadHash: string
  readonly expectedConflictOrReplay?: boolean
}

export interface Phase7RunConfig {
  readonly runId: string
  readonly track: Phase7Track
  readonly targetRef: string
  readonly maxConcurrency: number
  readonly workerTimeoutMs: number
  readonly cancelGraceMs?: number
  readonly protectedBusinessIds?: readonly string[]
  readonly workers: readonly Phase7WorkerSpec[]
}

export interface WorkerExecutionRecord {
  readonly workerId: string
  readonly businessId: string
  readonly idempotencyKey: string
  readonly status: WorkerLifecycleStatus
  readonly dispatched: boolean
  readonly cleanedUp: boolean
  readonly reconciledByManualReview: boolean
  readonly startedAt: string | null
  readonly finishedAt: string | null
  readonly lateSettledAt: string | null
  readonly detail: string | null
}

export type AmbiguousResolutionStatus =
  | 'pending_manual_review'
  | 'committed_verified'
  | 'confirmed_aborted_manual_signoff'

export interface AmbiguousCommitRecord {
  readonly idempotencyKey: string
  readonly businessId: string
  readonly workerId: string
  readonly payloadHash: string
  readonly recordedAt: string
  readonly reason: string
  readonly resolutionStatus: AmbiguousResolutionStatus
  readonly verifiedSaleId: string | null
  readonly reviewerNote: string | null
}

export interface Phase7RunState {
  readonly runId: string
  readonly track: Phase7Track
  readonly targetRef: string
  readonly status: Phase7RunStatus
  readonly startedAt: string
  readonly finishedAt: string | null
  readonly workers: Readonly<Record<string, WorkerExecutionRecord>>
  readonly ambiguousCommits: Readonly<Record<string, AmbiguousCommitRecord>>
}

export type WorkerOutcome =
  | { readonly kind: 'succeeded'; readonly detail: string }
  | { readonly kind: 'rejected'; readonly detail: string }
  | { readonly kind: 'ambiguous'; readonly dispatched: true; readonly reason: string }
  | { readonly kind: 'failed'; readonly dispatched: boolean; readonly detail: string }

export interface WorkerHandle<TConn> {
  readonly openConnection: (signal: AbortSignal) => Promise<TConn>
  readonly run: (
    conn: TConn,
    worker: Phase7WorkerSpec,
    markDispatched: () => void,
    signal: AbortSignal,
  ) => Promise<WorkerOutcome>
  readonly cancel?: (conn: TConn | null, worker: Phase7WorkerSpec) => Promise<void> | void
  readonly closeConnection: (conn: TConn) => Promise<void>
}

export interface PoolExecutionOptions {
  readonly now?: () => string
  readonly scheduleTimeout?: (callback: () => void, delayMs: number) => () => void
  readonly onLateSettlement?: (workerId: string, updatedState: Phase7RunState) => void
}

export type RunValidationResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reasons: readonly string[] }

const SAFE_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{1,79}$/
const SHA256_HEX_RE = /^[0-9a-f]{64}$/i

export function validateRunConfig(config: Phase7RunConfig): RunValidationResult {
  const reasons: string[] = []

  if (!SAFE_ID_RE.test(config.runId)) {
    reasons.push(`Invalid runId "${config.runId}": use 2-80 alphanumeric, dash or underscore characters.`)
  }
  if (!Number.isInteger(config.maxConcurrency) || config.maxConcurrency < 1 || config.maxConcurrency > 16) {
    reasons.push('maxConcurrency must be an integer between 1 and 16.')
  }
  if (!Number.isInteger(config.workerTimeoutMs) || config.workerTimeoutMs < 1000 || config.workerTimeoutMs > 120_000) {
    reasons.push('workerTimeoutMs must be an integer between 1000 and 120000.')
  }
  if (
    config.cancelGraceMs !== undefined &&
    (!Number.isInteger(config.cancelGraceMs) || config.cancelGraceMs < 100 || config.cancelGraceMs > 30_000)
  ) {
    reasons.push('cancelGraceMs must be an integer between 100 and 30000.')
  }
  if (config.workers.length === 0) {
    reasons.push('At least one worker specification is required.')
  }

  const seenWorkerIds = new Set<string>()
  const seenKeysByBusiness = new Map<string, string>()

  for (const w of config.workers) {
    if (!SAFE_ID_RE.test(w.workerId)) {
      reasons.push(`Invalid workerId "${w.workerId}".`)
    } else if (seenWorkerIds.has(w.workerId)) {
      reasons.push(`Duplicate workerId "${w.workerId}" in run configuration.`)
    } else {
      seenWorkerIds.add(w.workerId)
    }

    const bizCheck = validateTestEntityIdentifier({
      id: w.businessId,
      businessName: w.businessName,
      protectedBusinessIds: config.protectedBusinessIds,
    })
    if (!bizCheck.ok) {
      reasons.push(`Worker ${w.workerId}: ${bizCheck.reasons.join(' ')}`)
    }

    const keyCheck = validateTestEntityIdentifier({ id: w.idempotencyKey })
    if (!keyCheck.ok) {
      reasons.push(`Worker ${w.workerId}: ${keyCheck.reasons.join(' ')}`)
    }

    if (!SHA256_HEX_RE.test(w.payloadHash)) {
      reasons.push(`Worker ${w.workerId}: payloadHash must be a 64-char hex SHA-256 digest.`)
    }

    const compositeKey = `${w.businessId.toLowerCase()}::${w.idempotencyKey.toLowerCase()}`
    const firstOwner = seenKeysByBusiness.get(compositeKey)
    if (firstOwner !== undefined && w.expectedConflictOrReplay !== true) {
      reasons.push(
        `Worker ${w.workerId} reuses idempotencyKey from worker ${firstOwner} without expectedConflictOrReplay=true.`,
      )
    }
    if (firstOwner === undefined) {
      seenKeysByBusiness.set(compositeKey, w.workerId)
    }
  }

  return reasons.length === 0 ? { ok: true } : { ok: false, reasons }
}

/**
 * Inspects a persisted run state and returns all workers that are active,
 * unconfirmed/unresolved, ambiguous, or failed connection cleanup without
 * explicit reconciliation sign-off.
 */
export function detectUnresolvedWorkers(runState: Phase7RunState): readonly WorkerExecutionRecord[] {
  return Object.values(runState.workers).filter((worker) => {
    if (worker.status === 'pending' || worker.status === 'running') {
      return true
    }
    const ambiguousEntry = runState.ambiguousCommits[worker.idempotencyKey]
    const entryResolved =
      ambiguousEntry !== undefined && ambiguousEntry.resolutionStatus !== 'pending_manual_review'
    const isReconciled = worker.reconciledByManualReview || entryResolved

    if (worker.status === 'unresolved' || worker.status === 'ambiguous') {
      return !isReconciled
    }
    if (worker.startedAt !== null && !worker.cleanedUp) {
      return !isReconciled
    }
    return false
  })
}

export function hasPendingManualReview(runState: Phase7RunState): boolean {
  return (
    Object.values(runState.ambiguousCommits).some((entry) => entry.resolutionStatus === 'pending_manual_review') ||
    detectUnresolvedWorkers(runState).some((w) => w.status !== 'pending' && w.status !== 'running')
  )
}

/**
 * Enforces the Phase 4/7 key rule: a replacement idempotency key MUST NOT be
 * generated while an ambiguous/unresolved operation exists for that business.
 */
export function assertCanIssueNewIdempotencyKey(
  priorStates: readonly Phase7RunState[],
  businessId: string,
): RunValidationResult {
  const normalized = businessId.trim().toLowerCase()
  const reasons: string[] = []
  for (const state of priorStates) {
    for (const record of Object.values(state.ambiguousCommits)) {
      if (
        record.businessId.toLowerCase() === normalized &&
        record.resolutionStatus === 'pending_manual_review'
      ) {
        reasons.push(
          `Cannot issue a new idempotency key for business ${normalized}: run ${state.runId} has unresolved/ambiguous key ${record.idempotencyKey} awaiting manual review.`,
        )
      }
    }
    for (const worker of detectUnresolvedWorkers(state)) {
      if (worker.businessId.toLowerCase() === normalized) {
        reasons.push(
          `Cannot issue a new idempotency key for business ${normalized}: run ${state.runId} worker ${worker.workerId} is unresolved (${worker.status}, cleanedUp=${worker.cleanedUp}).`,
        )
      }
    }
  }
  return reasons.length === 0 ? { ok: true } : { ok: false, reasons }
}

function deriveRunStatusAfterManualAction(
  workers: Readonly<Record<string, WorkerExecutionRecord>>,
  ambiguousCommits: Readonly<Record<string, AmbiguousCommitRecord>>,
): Phase7RunStatus {
  const nextDraft: Phase7RunState = {
    runId: 'tmp',
    track: 'track_a_postgres',
    targetRef: 'tmp',
    status: 'needs_manual_review',
    startedAt: '',
    finishedAt: null,
    workers,
    ambiguousCommits,
  }
  if (hasPendingManualReview(nextDraft)) {
    return 'needs_manual_review'
  }
  const anyFailure = Object.values(workers).some((w) => w.status === 'failed' || w.status === 'rejected')
  return anyFailure ? 'failed' : 'completed'
}

/**
 * Resolves a pending ambiguous/unresolved commit record only after explicit verification.
 */
export function resolveAmbiguousCommit(
  runState: Phase7RunState,
  idempotencyKey: string,
  resolution:
    | { readonly kind: 'committed_verified'; readonly saleId: string; readonly reviewerNote: string }
    | { readonly kind: 'confirmed_aborted_manual_signoff'; readonly reviewerNote: string },
): Phase7RunState {
  const normalizedKey = idempotencyKey.toLowerCase()
  const existing = runState.ambiguousCommits[normalizedKey]
  if (!existing) {
    throw new Error(`No ambiguous commit record found for key ${idempotencyKey}.`)
  }
  if (resolution.reviewerNote.trim() === '') {
    throw new Error('Manual resolution requires a non-empty reviewerNote.')
  }
  if (resolution.kind === 'committed_verified') {
    const idCheck = validateTestEntityIdentifier({ id: resolution.saleId })
    if (!idCheck.ok) {
      throw new Error(`Invalid verified saleId: ${idCheck.reasons.join(' ')}`)
    }
  }

  const cleanNote = redactSensitiveText(resolution.reviewerNote.trim())
  const updatedRecord: AmbiguousCommitRecord = {
    ...existing,
    resolutionStatus: resolution.kind,
    verifiedSaleId: resolution.kind === 'committed_verified' ? resolution.saleId.toLowerCase() : null,
    reviewerNote: cleanNote,
  }

  const nextAmbiguous = {
    ...runState.ambiguousCommits,
    [normalizedKey]: updatedRecord,
  }

  const targetWorker = runState.workers[existing.workerId]
  const nextWorkers = targetWorker
    ? {
        ...runState.workers,
        [existing.workerId]: {
          ...targetWorker,
          reconciledByManualReview: true,
          detail: targetWorker.detail
            ? `${targetWorker.detail} [Manual review: ${cleanNote}]`
            : `Manual review: ${cleanNote}`,
        },
      }
    : runState.workers

  return {
    ...runState,
    status: deriveRunStatusAfterManualAction(nextWorkers, nextAmbiguous),
    workers: nextWorkers,
    ambiguousCommits: nextAmbiguous,
  }
}

/**
 * Manually acknowledges a worker connection cleanup failure after confirming
 * the session terminated on the database server.
 */
export function resolveWorkerCleanupIssue(
  runState: Phase7RunState,
  workerId: string,
  reviewerNote: string,
): Phase7RunState {
  const targetWorker = runState.workers[workerId]
  if (!targetWorker) {
    throw new Error(`Unknown worker "${workerId}".`)
  }
  if (reviewerNote.trim() === '') {
    throw new Error('Manual cleanup resolution requires a non-empty reviewerNote.')
  }
  const cleanNote = redactSensitiveText(reviewerNote.trim())
  const nextWorkers = {
    ...runState.workers,
    [workerId]: {
      ...targetWorker,
      reconciledByManualReview: true,
      detail: targetWorker.detail ? `${targetWorker.detail} [Cleanup verified: ${cleanNote}]` : cleanNote,
    },
  }
  return {
    ...runState,
    status: deriveRunStatusAfterManualAction(nextWorkers, runState.ambiguousCommits),
    workers: nextWorkers,
  }
}

export const INITIALIZATION_LOCK_FILE_NAME = '.init.lock'

export interface RegistryInitializationLock {
  readonly lockPath: string
  readonly lockId: string
  release(): void
}

export interface ClaimedRunHandle {
  readonly runId: string
  updateState(state: Phase7RunState): void
}

/**
 * File-backed persistent registry storing Phase 7 run state with atomic
 * temp-write + rename and 0600 permissions so crashed or timed-out runs are detected.
 */
export class Phase7RunRegistry {
  private readonly dir: string
  private writeSeq = 0
  private readonly claimedRunTokens = new Map<string, string>()

  constructor(dir: string) {
    this.dir = dir
    mkdirSync(this.dir, { recursive: true, mode: 0o700 })
  }

  acquireInitializationLock(): RegistryInitializationLock {
    const dirStat = lstatSync(this.dir)
    if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
      throw new Error(`Registry directory "${this.dir}" must be a regular non-symlink directory.`)
    }
    const lockPath = join(this.dir, INITIALIZATION_LOCK_FILE_NAME)
    const lockId = randomUUID()
    const payload = JSON.stringify(
      {
        lockId,
        pid: process.pid,
        acquiredAt: new Date().toISOString(),
      },
      null,
      2,
    )
    try {
      writeFileSync(lockPath, payload, { encoding: 'utf8', mode: 0o600, flag: 'wx' })
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException)?.code === 'EEXIST') {
        throw new Error(
          `Refusing Track B run: initialization lock "${INITIALIZATION_LOCK_FILE_NAME}" is already held by another process.`,
          { cause: err },
        )
      }
      throw err
    }

    let released = false
    return {
      lockPath,
      lockId,
      release: () => {
        if (released) return
        const lockStat = lstatSync(lockPath)
        if (lockStat.isSymbolicLink() || !lockStat.isFile()) {
          throw new Error(
            `Refusing to release lock: "${INITIALIZATION_LOCK_FILE_NAME}" is not a regular file.`,
          )
        }
        const parsed = JSON.parse(readFileSync(lockPath, 'utf8')) as { readonly lockId?: unknown }
        if (typeof parsed?.lockId !== 'string' || parsed.lockId !== lockId) {
          throw new Error(
            `Refusing to release lock "${INITIALIZATION_LOCK_FILE_NAME}" owned by another process.`,
          )
        }
        unlinkSync(lockPath)
        released = true
      },
    }
  }

  claimInitialRunState(initialState: Phase7RunState): ClaimedRunHandle {
    if (!SAFE_ID_RE.test(initialState.runId)) {
      throw new Error(`Unsafe runId "${initialState.runId}".`)
    }
    if (initialState.status !== 'running') {
      throw new Error(`Initial claimed run state for "${initialState.runId}" must have status "running".`)
    }
    if (this.claimedRunTokens.has(initialState.runId)) {
      throw new Error(`Run "${initialState.runId}" has already been claimed by this registry instance.`)
    }
    const dirStat = lstatSync(this.dir)
    if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
      throw new Error(`Registry directory "${this.dir}" must be a regular non-symlink directory.`)
    }

    const finalPath = join(this.dir, `${initialState.runId}.json`)
    let fd: number | null = null
    let createdByThisCall = false
    let writeCompleted = false
    try {
      try {
        fd = openSync(finalPath, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY, 0o600)
        createdByThisCall = true
      } catch (err: unknown) {
        if ((err as NodeJS.ErrnoException)?.code === 'EEXIST') {
          throw new Error(
            `Refusing initial registry creation for "${initialState.runId}": "${initialState.runId}.json" already exists.`,
            { cause: err },
          )
        }
        throw err
      }
      writeFileSync(fd, JSON.stringify(initialState, null, 2), 'utf8')
      writeCompleted = true
    } finally {
      if (fd !== null) {
        closeSync(fd)
      }
      if (createdByThisCall && !writeCompleted) {
        try {
          unlinkSync(finalPath)
        } catch {
          // Best-effort cleanup of incomplete file created exclusively by this call.
        }
      }
    }

    const claimToken = randomUUID()
    this.claimedRunTokens.set(initialState.runId, claimToken)
    return {
      runId: initialState.runId,
      updateState: (nextState: Phase7RunState) => {
        this.updateClaimedRunState(initialState.runId, claimToken, nextState)
      },
    }
  }

  private updateClaimedRunState(claimedRunId: string, claimToken: string, state: Phase7RunState): void {
    if (this.claimedRunTokens.get(claimedRunId) !== claimToken) {
      throw new Error(`Refusing registry update: run "${claimedRunId}" is not claimed by this instance.`)
    }
    if (state.runId !== claimedRunId) {
      throw new Error(
        `Refusing registry update: claimed run "${claimedRunId}" cannot overwrite "${state.runId}.json".`,
      )
    }
    const finalPath = join(this.dir, `${claimedRunId}.json`)
    const fileStat = lstatSync(finalPath)
    if (fileStat.isSymbolicLink() || !fileStat.isFile()) {
      throw new Error(`Refusing registry update: claimed file "${claimedRunId}.json" is not a regular file.`)
    }
    this.writeRunState(state)
  }

  listRunStates(): readonly Phase7RunState[] {
    const files = readdirSync(this.dir).filter((name) => name.endsWith('.json')).sort()
    const states: Phase7RunState[] = []
    for (const file of files) {
      const raw = readFileSync(join(this.dir, file), 'utf8')
      states.push(JSON.parse(raw) as Phase7RunState)
    }
    return states
  }

  writeRunState(state: Phase7RunState): void {
    if (!SAFE_ID_RE.test(state.runId)) {
      throw new Error(`Unsafe runId "${state.runId}".`)
    }
    this.writeSeq += 1
    const finalPath = join(this.dir, `${state.runId}.json`)
    const tmpPath = join(this.dir, `.${state.runId}.${process.pid}.${this.writeSeq}.tmp`)
    writeFileSync(tmpPath, JSON.stringify(state, null, 2), { encoding: 'utf8', mode: 0o600 })
    renameSync(tmpPath, finalPath)
  }

  canStartRun(config: Phase7RunConfig): RunValidationResult {
    const reasons: string[] = []
    const existingStates = this.listRunStates()

    for (const prior of existingStates) {
      if (prior.runId === config.runId) {
        reasons.push(`Duplicate runId "${config.runId}": this run ID has already been recorded.`)
      }
      if (prior.status === 'running') {
        reasons.push(`Prior run "${prior.runId}" is still marked running; abort/inspect it before starting a new run.`)
      }
      const unresolved = detectUnresolvedWorkers(prior)
      if (unresolved.length > 0) {
        reasons.push(
          `Prior run "${prior.runId}" has ${unresolved.length} unresolved worker(s) (${unresolved.map((u) => u.workerId).join(', ')}).`,
        )
      }
      if (hasPendingManualReview(prior)) {
        reasons.push(`Prior run "${prior.runId}" has unresolved/ambiguous item(s) awaiting manual review.`)
      }
    }

    for (const w of config.workers) {
      const keyGate = assertCanIssueNewIdempotencyKey(existingStates, w.businessId)
      if (!keyGate.ok) {
        reasons.push(...keyGate.reasons)
      }
    }

    return reasons.length === 0 ? { ok: true } : { ok: false, reasons }
  }
}

const defaultScheduleTimeout = (callback: () => void, delayMs: number): (() => void) => {
  const timerId = setTimeout(callback, delayMs)
  return () => clearTimeout(timerId)
}

/**
 * Executes workers up to `config.maxConcurrency`:
 * - Signals cancellation (`AbortSignal` + `handle.cancel`) on timeout.
 * - Never calls `closeConnection` while `openConnection`/`run` is still executing.
 * - Persists `unresolved` + `pending_manual_review` immediately if cancellation
 *   cannot be confirmed within `cancelGraceMs`.
 */
export async function executeBoundedWorkerPool<TConn>(
  config: Phase7RunConfig,
  handle: WorkerHandle<TConn>,
  registry?: Phase7RunRegistry,
  options: PoolExecutionOptions | (() => string) = {},
): Promise<Phase7RunState> {
  const normalizedOptions: PoolExecutionOptions =
    typeof options === 'function' ? { now: options } : options
  const now = normalizedOptions.now ?? (() => new Date().toISOString())
  const scheduleTimeout = normalizedOptions.scheduleTimeout ?? defaultScheduleTimeout
  const cancelGraceMs = config.cancelGraceMs ?? DEFAULT_CANCEL_GRACE_MS

  const configCheck = validateRunConfig(config)
  if (!configCheck.ok) {
    throw new Error(`Invalid Phase 7 run configuration: ${configCheck.reasons.join(' ')}`)
  }
  if (registry) {
    const gate = registry.canStartRun(config)
    if (!gate.ok) {
      throw new Error(`Refusing to start Phase 7 run: ${gate.reasons.join(' ')}`)
    }
  }

  const workersMap: Record<string, WorkerExecutionRecord> = {}
  const ambiguousMap: Record<string, AmbiguousCommitRecord> = {}

  for (const w of config.workers) {
    workersMap[w.workerId] = {
      workerId: w.workerId,
      businessId: w.businessId.toLowerCase(),
      idempotencyKey: w.idempotencyKey.toLowerCase(),
      status: 'pending',
      dispatched: false,
      cleanedUp: false,
      reconciledByManualReview: false,
      startedAt: null,
      finishedAt: null,
      lateSettledAt: null,
      detail: null,
    }
  }

  let finishedAt: string | null = null
  const snapshotState = (status: Phase7RunStatus): Phase7RunState => ({
    runId: config.runId,
    track: config.track,
    targetRef: config.targetRef,
    status,
    startedAt,
    finishedAt,
    workers: { ...workersMap },
    ambiguousCommits: { ...ambiguousMap },
  })

  const startedAt = now()
  registry?.writeRunState(snapshotState('running'))

  let nextIndex = 0
  const workerCount = Math.min(config.maxConcurrency, config.workers.length)

  function waitForDelayOrPromise(promise: Promise<void>, delayMs: number): Promise<'settled' | 'timed_out'> {
    return new Promise((resolve) => {
      let done = false
      const cancelTimer = scheduleTimeout(() => {
        if (done) return
        done = true
        resolve('timed_out')
      }, delayMs)

      promise.then(
        () => {
          if (done) return
          done = true
          cancelTimer()
          resolve('settled')
        },
        () => {
          if (done) return
          done = true
          cancelTimer()
          resolve('settled')
        },
      )
    })
  }

  async function closeSafely(conn: TConn | null, connOpened: boolean): Promise<{ ok: boolean; errorNote: string | null }> {
    if (!connOpened || conn === null) {
      return { ok: true, errorNote: null }
    }
    try {
      await handle.closeConnection(conn)
      return { ok: true, errorNote: null }
    } catch (closeErr: unknown) {
      const msg = closeErr instanceof Error ? closeErr.message : String(closeErr)
      return { ok: false, errorNote: redactSensitiveText(`Connection cleanup failed: ${msg}`) }
    }
  }

  async function runOne(spec: Phase7WorkerSpec): Promise<void> {
    const abortController = new AbortController()
    let conn: TConn | null = null
    let connOpened = false
    let dispatched = false
    let operationSettled = false

    const workerStart = now()
    workersMap[spec.workerId] = {
      ...workersMap[spec.workerId],
      status: 'running',
      startedAt: workerStart,
    }
    registry?.writeRunState(snapshotState('running'))

    function recordAmbiguous(rawReason: string): string {
      const safeReason = redactSensitiveText(rawReason)
      const key = spec.idempotencyKey.toLowerCase()
      if (!ambiguousMap[key]) {
        ambiguousMap[key] = {
          idempotencyKey: key,
          businessId: spec.businessId.toLowerCase(),
          workerId: spec.workerId,
          payloadHash: spec.payloadHash,
          recordedAt: now(),
          reason: safeReason,
          resolutionStatus: 'pending_manual_review',
          verifiedSaleId: null,
          reviewerNote: null,
        }
      }
      return safeReason
    }

    type SettledOperation =
      | { readonly ok: true; readonly outcome: WorkerOutcome }
      | { readonly ok: false; readonly error: unknown }

    const operationPromise: Promise<SettledOperation> = (async () => {
      const opened = await handle.openConnection(abortController.signal)
      conn = opened
      connOpened = true
      if (abortController.signal.aborted) {
        return { kind: 'failed', dispatched: false, detail: 'Cancelled after open before dispatch.' } satisfies WorkerOutcome
      }
      return handle.run(
        opened,
        spec,
        () => {
          dispatched = true
        },
        abortController.signal,
      )
    })().then(
      (outcome): SettledOperation => {
        operationSettled = true
        return { ok: true, outcome }
      },
      (error: unknown): SettledOperation => {
        operationSettled = true
        return { ok: false, error }
      },
    )

    const initialRace = await waitForDelayOrPromise(operationPromise.then(() => undefined), config.workerTimeoutMs)

    if (initialRace === 'timed_out' && !operationSettled) {
      abortController.abort(new Error(`Worker ${spec.workerId} timed out after ${config.workerTimeoutMs}ms.`))
      try {
        await handle.cancel?.(connOpened ? conn : null, spec)
      } catch {
        // Best-effort cancellation hook; unresolved handling still protects state.
      }
      if (!operationSettled) {
        await waitForDelayOrPromise(operationPromise.then(() => undefined), cancelGraceMs)
      }
    }

    // Worker failed to terminate within timeout + cancelGraceMs:
    // Do NOT call closeConnection while operation still runs!
    if (!operationSettled) {
      const unresolvedReason = recordAmbiguous(
        `Worker ${spec.workerId} exceeded ${config.workerTimeoutMs}ms timeout and did not confirm termination within ${cancelGraceMs}ms cancel grace; operation remains pending.`,
      )

      workersMap[spec.workerId] = {
        ...workersMap[spec.workerId],
        status: 'unresolved',
        dispatched,
        cleanedUp: false,
        finishedAt: null,
        detail: unresolvedReason,
      }
      registry?.writeRunState(snapshotState(finishedAt === null ? 'running' : 'needs_manual_review'))

      // Clean up connection ONLY once the hanging operation eventually settles,
      // keeping the worker unresolved & pending manual review.
      operationPromise.then(async (lateOp) => {
        const closeResult = await closeSafely(conn, connOpened)
        const lateOutcomeNote = lateOp.ok
          ? `Late completion (${lateOp.outcome.kind})`
          : `Late failure: ${redactSensitiveText(lateOp.error instanceof Error ? lateOp.error.message : String(lateOp.error))}`
        const detailParts = [unresolvedReason, lateOutcomeNote]
        if (closeResult.errorNote) detailParts.push(closeResult.errorNote)

        const currentWorker = workersMap[spec.workerId]
        workersMap[spec.workerId] = {
          ...currentWorker,
          dispatched: dispatched || currentWorker.dispatched,
          cleanedUp: closeResult.ok,
          lateSettledAt: now(),
          detail: detailParts.join(' | '),
        }
        const persistedStatus: Phase7RunStatus =
          finishedAt === null ? 'running' : deriveRunStatusAfterManualAction(workersMap, ambiguousMap)
        const updated = snapshotState(persistedStatus)
        registry?.writeRunState(updated)
        normalizedOptions.onLateSettlement?.(spec.workerId, updated)
      })
      return
    }

    // Termination is confirmed; safe to run connection cleanup without racing.
    const settledOp = await operationPromise
    const closeResult = await closeSafely(conn, connOpened)

    let finalStatus: WorkerLifecycleStatus
    let detail: string | null

    if (!settledOp.ok) {
      const rawMessage = settledOp.error instanceof Error ? settledOp.error.message : String(settledOp.error)
      const safeMessage = redactSensitiveText(rawMessage)
      if (dispatched) {
        finalStatus = 'ambiguous'
        detail = recordAmbiguous(`Failure after dispatch: ${safeMessage}`)
      } else {
        finalStatus = 'failed'
        detail = safeMessage
      }
    } else {
      const outcome = settledOp.outcome
      if (outcome.kind === 'succeeded') {
        finalStatus = 'succeeded'
        detail = redactSensitiveText(outcome.detail)
      } else if (outcome.kind === 'rejected') {
        finalStatus = 'rejected'
        detail = redactSensitiveText(outcome.detail)
      } else if (outcome.kind === 'ambiguous') {
        finalStatus = 'ambiguous'
        dispatched = true
        detail = recordAmbiguous(outcome.reason)
      } else {
        dispatched = dispatched || outcome.dispatched
        if (dispatched) {
          finalStatus = 'ambiguous'
          detail = recordAmbiguous(outcome.detail)
        } else {
          finalStatus = 'failed'
          detail = redactSensitiveText(outcome.detail)
        }
      }
    }

    if (closeResult.errorNote !== null) {
      detail = detail ? `${detail} | ${closeResult.errorNote}` : closeResult.errorNote
    }

    workersMap[spec.workerId] = {
      ...workersMap[spec.workerId],
      status: finalStatus,
      dispatched,
      cleanedUp: closeResult.ok,
      finishedAt: now(),
      detail,
    }
    registry?.writeRunState(snapshotState('running'))
  }

  async function pump(): Promise<void> {
    while (nextIndex < config.workers.length) {
      const current = config.workers[nextIndex]
      nextIndex += 1
      await runOne(current)
    }
  }

  await Promise.all(Array.from({ length: workerCount }, () => pump()))

  finishedAt = now()
  const finalRunStatus = deriveRunStatusAfterManualAction(workersMap, ambiguousMap)
  const finalState = snapshotState(finalRunStatus)
  registry?.writeRunState(finalState)
  return finalState
}
