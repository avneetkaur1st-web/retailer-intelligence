// Stage 9 Phase 7, Checkpoint 3B: Isolated Test Fixture Provisioning.
//
// Safety rules enforced fail-closed:
// - Targets ONLY isolated test project wpqhaudrhvbulfejmvkk
//   (system_identifier = 7719508020808222182).
// - Never reads .env.local, never reads secrets from argv, never logs passwords,
//   JWTs, API keys, or authorization headers.
// - Persists durable per-account provenance state (generated password -> creation
//   attempt marker -> verified user ID) in an external 0700/0600 credential cache.
// - Never reconciles an existing Auth user unless the cache already recorded a
//   prior creation attempt whose password was persisted before that attempt.
// - Drops the service-role JS variable reference in `finally` right after Auth
//   calls finish (note: JS strings are immutable and V8 does not guarantee
//   cryptographic zeroization of heap/TTY buffers prior to GC/page reuse).

import { spawn } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  EXPECTED_POSTGREST_ORIGIN,
  ISOLATED_PROJECT_REF,
  redactSensitiveText,
  validatePostgresConnectionConfig,
  validatePostgrestConfig,
  validateServerIdentity,
  validateTestEntityIdentifier,
  type TimeoutBudgetConfig,
} from './safetyGuards.ts'
import {
  buildTrackASeedSql,
  PHASE7_ACCOUNT_SPECS,
  type Phase7AccountAlias,
  type Phase7AccountSpec,
  type ResolvedPhase7UserIds,
} from './trackAFixtures.ts'

export const DEFAULT_EXTERNAL_CACHE_DIR = join(tmpdir(), 'ri-stage9-phase7-auth')
export const CACHE_FILE_NAME = 'track-b-test-accounts.json'
export const DEFAULT_PSQL_PATH = '/opt/homebrew/opt/libpq@17/bin/psql'
export const AUTH_REQUEST_TIMEOUT_MS = 15_000
export const PROVISIONING_ATTEMPT_METADATA_KEY = 'phase7_provisioning_attempt_id'

export type AccountProvisioningState =
  | 'password_generated'
  | 'create_attempted'
  | 'provisioned_verified'

export interface CachedAccountCredential {
  readonly email: string
  readonly userId: string | null
  readonly password: string
  readonly state: AccountProvisioningState
  readonly createAttemptedAt: string | null
  readonly createAttemptId: string | null
  readonly verifiedAt: string | null
}

export interface Phase7CredentialCache {
  readonly projectRef: typeof ISOLATED_PROJECT_REF
  readonly accounts: Readonly<Record<Phase7AccountAlias, CachedAccountCredential>>
}

export interface AdminUserResponse {
  readonly id: string
  readonly email: string
  readonly emailConfirmedAt: string | null
  readonly roleMetadata: string | null
  readonly provisioningAttemptId: string | null
}

export interface SanitizedAccountVerification {
  readonly alias: Phase7AccountAlias
  readonly email: string
  readonly userId: string
  readonly emailConfirmed: boolean
  readonly authRoleMetadata: string | null
  readonly profileRole: string | null
  readonly profileLinked: boolean
  readonly action: 'created' | 'reconciled_existing'
}

export interface ProvisioningReport {
  readonly ok: true
  readonly projectRef: typeof ISOLATED_PROJECT_REF
  readonly serverIdentityVerified: true
  readonly passwordProvenanceVerified: true
  readonly credentialCachePath: string
  readonly accounts: readonly SanitizedAccountVerification[]
  readonly trackASeed: {
    readonly businesses: 2
    readonly products: 7
    readonly initialImports: 6
    readonly sales: 0
    readonly counters: 0
  }
}

export interface ProvisioningDeps {
  readonly runtimeDir?: string
  readonly postgresEnv?: Readonly<Record<string, string | undefined>>
  readonly psqlPath?: string
  readonly authTimeoutMs?: number
  readonly now?: () => string
  readonly readServiceRoleKey?: () => Promise<string>
  readonly fetchImpl?: (input: string, init: {
    readonly method: string
    readonly headers: Readonly<Record<string, string>>
    readonly body?: string
    readonly redirect: 'error'
    readonly signal: AbortSignal
  }) => Promise<{
    readonly ok: boolean
    readonly status: number
    readonly json: () => Promise<unknown>
    readonly text: () => Promise<string>
  }>
  readonly runPsql?: (sql: string, env: Readonly<Record<string, string>>) => Promise<{
    readonly exitCode: number
    readonly stdout: string
    readonly stderr: string
  }>
}

export const DEFAULT_PG_TIMEOUTS: TimeoutBudgetConfig = {
  connectTimeoutSeconds: 15,
  statementTimeoutMs: 30_000,
  lockTimeoutMs: 5_000,
  idleInTransactionSessionTimeoutMs: 60_000,
}

const ALLOWED_PG_KEYS = new Set([
  'PGHOST',
  'PGPORT',
  'PGUSER',
  'PGDATABASE',
  'PGPASSFILE',
  'PGSSLMODE',
  'PGSSLROOTCERT',
  'PGCONNECT_TIMEOUT',
  'PGAPPNAME',
  'PGCLIENTENCODING',
])

export function generateStrongPassword(): string {
  return randomBytes(24).toString('base64url')
}

export function generateProvisioningAttemptId(): string {
  return randomUUID()
}

function isValidNonEmptyIsoString(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '' && !Number.isNaN(Date.parse(value))
}

function isValidAttemptId(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length >= 16
}

function assertCacheShape(raw: unknown): raw is Phase7CredentialCache {
  if (typeof raw !== 'object' || raw === null) return false
  const obj = raw as Record<string, unknown>
  if (obj.projectRef !== ISOLATED_PROJECT_REF) return false
  if (typeof obj.accounts !== 'object' || obj.accounts === null) return false
  const accounts = obj.accounts as Record<string, unknown>
  for (const spec of PHASE7_ACCOUNT_SPECS) {
    const entry = accounts[spec.alias]
    if (typeof entry !== 'object' || entry === null) return false
    const rec = entry as Record<string, unknown>
    if (rec.email !== spec.email) return false
    if (typeof rec.password !== 'string' || rec.password.length < 24) return false

    const state = rec.state
    if (state !== 'password_generated' && state !== 'create_attempted' && state !== 'provisioned_verified') {
      return false
    }

    if (rec.userId !== null) {
      if (
        typeof rec.userId !== 'string' ||
        !validateTestEntityIdentifier({ id: rec.userId, requirePhase7Prefix: false }).ok
      ) {
        return false
      }
    }

    if (state === 'password_generated') {
      if (
        rec.userId !== null ||
        rec.createAttemptedAt !== null ||
        rec.createAttemptId !== null ||
        rec.verifiedAt !== null
      ) {
        return false
      }
    } else if (state === 'create_attempted') {
      if (!isValidNonEmptyIsoString(rec.createAttemptedAt) || !isValidAttemptId(rec.createAttemptId) || rec.verifiedAt !== null) {
        return false
      }
    } else {
      if (
        rec.userId === null ||
        !isValidNonEmptyIsoString(rec.createAttemptedAt) ||
        !isValidAttemptId(rec.createAttemptId) ||
        !isValidNonEmptyIsoString(rec.verifiedAt)
      ) {
        return false
      }
    }
  }
  return true
}

/**
 * Returns true only when all three accounts in the cache have established
 * password provenance (generated before attempt -> attempted -> verified userId).
 */
export function isCacheReadyForTrackB(cache: Phase7CredentialCache): boolean {
  if (!assertCacheShape(cache)) return false
  return PHASE7_ACCOUNT_SPECS.every((spec) => {
    const acct = cache.accounts[spec.alias]
    return (
      acct.state === 'provisioned_verified' &&
      acct.userId !== null &&
      acct.createAttemptedAt !== null &&
      acct.createAttemptId !== null &&
      acct.verifiedAt !== null
    )
  })
}

export function assertTrackBCacheProvenance(cache: Phase7CredentialCache): void {
  if (!isCacheReadyForTrackB(cache)) {
    throw new Error(
      'Credential cache does not have complete verified password provenance for all three Phase 7 accounts.',
    )
  }
}

function verifyRuntimeDirStat(runtimeDir: string): void {
  const dirStat = lstatSync(runtimeDir)
  if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
    throw new Error('Credential runtime directory must be a regular non-symlink directory.')
  }
  if (typeof process.getuid === 'function' && dirStat.uid !== process.getuid()) {
    throw new Error('Credential runtime directory must be owned by the current user.')
  }
  if ((dirStat.mode & 0o777) !== 0o700) {
    throw new Error(
      `Credential runtime directory must have mode 0700 (found ${(dirStat.mode & 0o777).toString(8).padStart(4, '0')}).`,
    )
  }
}

function ensureRuntimeCacheDirectory(runtimeDir: string): void {
  let exists = false
  try {
    lstatSync(runtimeDir)
    exists = true
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException)?.code
    if (code !== 'ENOENT') {
      throw err instanceof Error ? err : new Error('Failed inspecting credential runtime directory.')
    }
  }

  if (exists) {
    // Inspect and validate pre-existing directory strictly without chmodding it.
    verifyRuntimeDirStat(runtimeDir)
    return
  }

  mkdirSync(runtimeDir, { recursive: true, mode: 0o700 })
  const createdStat = lstatSync(runtimeDir)
  if (createdStat.isSymbolicLink() || !createdStat.isDirectory()) {
    throw new Error('Newly created credential runtime directory failed non-symlink directory check.')
  }
  if ((createdStat.mode & 0o777) !== 0o700) {
    chmodSync(runtimeDir, 0o700)
  }
  verifyRuntimeDirStat(runtimeDir)
}

/**
 * Verifies an existing cache file (if any) or initializes a fresh one in
 * `runtimeDir` (0700 dir, 0600 regular non-symlink JSON) BEFORE making any
 * Auth Admin API request. Never echoes passwords or contents.
 */
export function prepareAndVerifyCredentialCache(runtimeDir: string): {
  readonly cachePath: string
  readonly cache: Phase7CredentialCache
} {
  ensureRuntimeCacheDirectory(runtimeDir)

  const cachePath = join(runtimeDir, CACHE_FILE_NAME)
  let cache: Phase7CredentialCache | null = null

  try {
    const existingStat = lstatSync(cachePath)
    if (existingStat.isSymbolicLink() || !existingStat.isFile()) {
      throw new Error('Existing credential cache path is not a regular non-symlink file.')
    }
    if (typeof process.getuid === 'function' && existingStat.uid !== process.getuid()) {
      throw new Error('Existing credential cache must be owned by the current user.')
    }
    if ((existingStat.mode & 0o777) !== 0o600) {
      throw new Error('Existing credential cache must have mode 0600.')
    }
    const parsed: unknown = JSON.parse(readFileSync(cachePath, 'utf8'))
    if (!assertCacheShape(parsed)) {
      throw new Error('Existing credential cache failed schema, provenance, or target project verification.')
    }
    cache = parsed
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException)?.code
    if (code !== 'ENOENT') {
      throw err instanceof Error ? err : new Error('Failed inspecting existing credential cache.')
    }
  }

  if (cache === null) {
    cache = {
      projectRef: ISOLATED_PROJECT_REF,
      accounts: {
        u7a: {
          email: PHASE7_ACCOUNT_SPECS[0].email,
          userId: null,
          password: generateStrongPassword(),
          state: 'password_generated',
          createAttemptedAt: null,
          createAttemptId: null,
          verifiedAt: null,
        },
        u7b: {
          email: PHASE7_ACCOUNT_SPECS[1].email,
          userId: null,
          password: generateStrongPassword(),
          state: 'password_generated',
          createAttemptedAt: null,
          createAttemptId: null,
          verifiedAt: null,
        },
        u7i: {
          email: PHASE7_ACCOUNT_SPECS[2].email,
          userId: null,
          password: generateStrongPassword(),
          state: 'password_generated',
          createAttemptedAt: null,
          createAttemptId: null,
          verifiedAt: null,
        },
      },
    }
  }

  writeVerifiedCredentialCache(cachePath, cache)
  return { cachePath, cache }
}

function writeVerifiedCredentialCache(cachePath: string, cache: Phase7CredentialCache): void {
  const tmpPath = `${cachePath}.${process.pid}.tmp`
  writeFileSync(tmpPath, `${JSON.stringify(cache, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  chmodSync(tmpPath, 0o600)
  renameSync(tmpPath, cachePath)
  chmodSync(cachePath, 0o600)

  const stat = lstatSync(cachePath)
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new Error('Credential cache verification failed: must be a regular non-symlink file.')
  }
  if ((stat.mode & 0o777) !== 0o600) {
    throw new Error('Credential cache verification failed: permissions must be exact mode 0600.')
  }

  const readBack: unknown = JSON.parse(readFileSync(cachePath, 'utf8'))
  if (!assertCacheShape(readBack)) {
    throw new Error('Credential cache verification failed: unreadable or invalid cache contents.')
  }
}

export interface TtyPromptIo {
  readonly stdin: {
    readonly isTTY?: boolean
    readonly isRaw?: boolean
    readonly resume: () => void
    readonly pause: () => void
    readonly setRawMode: (mode: boolean) => void
    readonly on: (event: 'data', listener: (buf: Buffer) => void) => void
    readonly removeListener: (event: 'data', listener: (buf: Buffer) => void) => void
  }
  readonly stderr: {
    readonly write: (text: string) => unknown
  }
  readonly signals: {
    readonly once: (event: 'SIGINT', listener: () => void) => void
    readonly removeListener: (event: 'SIGINT', listener: () => void) => void
  }
}

/**
 * Interactive non-echoed TTY prompt reading the isolated project's service-role key
 * without accepting argv, env vars, or saving to disk. Restores raw mode and listeners
 * on completion, empty-input rejection, Ctrl+C (\u0003), and SIGINT.
 */
export async function promptServiceRoleKeyNonEchoed(io: Partial<TtyPromptIo> = {}): Promise<string> {
  const stdin = io.stdin ?? process.stdin
  const stderr = io.stderr ?? process.stderr
  const signals = io.signals ?? process

  if (!stdin.isTTY) {
    throw new Error('Interactive TTY is required to supply the isolated test project service-role key safely.')
  }

  stderr.write('Enter isolated test project (wpqhaudrhvbulfejmvkk) service-role key (hidden): ')
  const wasRaw = Boolean(stdin.isRaw)
  stdin.resume()
  stdin.setRawMode(true)

  return new Promise<string>((resolve, reject) => {
    const chunks: string[] = []
    let cleanedUp = false

    const cleanup = () => {
      if (cleanedUp) return
      cleanedUp = true
      stdin.removeListener('data', onData)
      signals.removeListener('SIGINT', onSigint)
      try {
        stdin.setRawMode(wasRaw)
      } catch {
        // ignore if already closed
      }
      stdin.pause()
      stderr.write('\n')
    }

    const onSigint = () => {
      cleanup()
      reject(new Error('Prompt interrupted by SIGINT.'))
    }

    const onData = (buf: Buffer) => {
      const text = buf.toString('utf8')
      for (const ch of text) {
        if (ch === '\u0003') {
          cleanup()
          reject(new Error('Prompt cancelled by user.'))
          return
        }
        if (ch === '\r' || ch === '\n') {
          const secret = chunks.join('').trim()
          cleanup()
          if (secret === '') {
            reject(new Error('Empty service-role key rejected.'))
          } else {
            resolve(secret)
          }
          return
        }
        if (ch === '\u007f' || ch === '\b') {
          chunks.pop()
          continue
        }
        chunks.push(ch)
      }
    }

    signals.once('SIGINT', onSigint)
    stdin.on('data', onData)
  })
}

function parseAdminUser(raw: unknown): AdminUserResponse | null {
  if (typeof raw !== 'object' || raw === null) return null
  const r = raw as Record<string, unknown>
  if (typeof r.id !== 'string' || typeof r.email !== 'string') return null
  if (!validateTestEntityIdentifier({ id: r.id, requirePhase7Prefix: false }).ok) {
    return null
  }
  const meta =
    typeof r.user_metadata === 'object' && r.user_metadata !== null
      ? (r.user_metadata as Record<string, unknown>)
      : typeof r.raw_user_meta_data === 'object' && r.raw_user_meta_data !== null
        ? (r.raw_user_meta_data as Record<string, unknown>)
        : null
  const confirmed =
    typeof r.email_confirmed_at === 'string' && r.email_confirmed_at !== '' ? r.email_confirmed_at : null
  const roleMeta = meta && typeof meta.role === 'string' ? meta.role : null
  const rawAttemptMeta = meta ? meta[PROVISIONING_ATTEMPT_METADATA_KEY] : undefined
  const attemptMeta =
    typeof rawAttemptMeta === 'string' && rawAttemptMeta.trim() !== '' ? rawAttemptMeta.trim() : null
  return {
    id: r.id.toLowerCase(),
    email: r.email.toLowerCase(),
    emailConfirmedAt: confirmed,
    roleMetadata: roleMeta,
    provisioningAttemptId: attemptMeta,
  }
}

async function lookupAdminUserByEmail(
  fetchImpl: NonNullable<ProvisioningDeps['fetchImpl']>,
  serviceRoleKey: string,
  email: string,
  authTimeoutMs: number,
): Promise<AdminUserResponse | null> {
  const target = email.toLowerCase()
  const perPage = 100
  const maxPages = 20
  for (let page = 1; page <= maxPages; page += 1) {
    const endpoint = `${EXPECTED_POSTGREST_ORIGIN}/auth/v1/admin/users?page=${page}&per_page=${perPage}`
    const res = await fetchImpl(endpoint, {
      method: 'GET',
      headers: {
        apikey: serviceRoleKey,
        Authorization: `Bearer ${serviceRoleKey}`,
      },
      redirect: 'error',
      signal: AbortSignal.timeout(authTimeoutMs),
    })
    if (!res.ok) {
      throw new Error(`Auth Admin user lookup failed with status ${res.status}.`)
    }
    const body: unknown = await res.json()
    const rawObj =
      !Array.isArray(body) && typeof body === 'object' && body !== null
        ? (body as { readonly users?: readonly unknown[] })
        : null
    const usersList = Array.isArray(body) ? body : Array.isArray(rawObj?.users) ? rawObj.users : []
    for (const item of usersList) {
      const parsed = parseAdminUser(item)
      if (parsed !== null && parsed.email === target) {
        return parsed
      }
    }
    if (usersList.length < perPage) {
      return null
    }
  }
  throw new Error('Auth Admin user list exceeded 2000-user lookup bound; refusing ambiguous non-match.')
}

function assertAccountMatchesSpec(user: AdminUserResponse, spec: Phase7AccountSpec): void {
  if (user.email !== spec.email.toLowerCase()) {
    throw new Error(`Reconciled user email mismatch for ${spec.alias}.`)
  }
  if (user.emailConfirmedAt === null) {
    throw new Error(`User ${spec.email} is not email-confirmed; manual review required.`)
  }
  if (user.roleMetadata !== spec.role) {
    throw new Error(
      `User ${spec.email} role mismatch: expected "${spec.role}", found "${user.roleMetadata ?? 'null'}".`,
    )
  }
}

function assertRecordedUserIdMatches(cred: CachedAccountCredential, user: AdminUserResponse, spec: Phase7AccountSpec): void {
  if (cred.userId !== null && cred.userId.toLowerCase() !== user.id.toLowerCase()) {
    throw new Error(
      `Recorded user ID mismatch for ${spec.email} (cached=${cred.userId}, auth=${user.id}). Stopping for manual reconciliation.`,
    )
  }
}

function verifyReconcilableUser(
  cred: CachedAccountCredential,
  user: AdminUserResponse,
  spec: Phase7AccountSpec,
): void {
  const hasPriorCreateMarker =
    (cred.state === 'create_attempted' || cred.state === 'provisioned_verified') &&
    cred.createAttemptedAt !== null &&
    cred.createAttemptId !== null
  if (!hasPriorCreateMarker) {
    throw new Error(
      `Existing Auth user ${spec.email} has no matching prior creation-attempt marker in the credential cache. Stopping for manual reconciliation without validating or overwriting its password.`,
    )
  }
  if (user.provisioningAttemptId === null) {
    throw new Error(
      `Existing Auth user ${spec.email} is missing custom metadata marker "${PROVISIONING_ATTEMPT_METADATA_KEY}". Stopping for manual reconciliation without validating or overwriting its password.`,
    )
  }
  if (user.provisioningAttemptId !== cred.createAttemptId) {
    throw new Error(
      `Existing Auth user ${spec.email} metadata attempt ID mismatch (expected=${cred.createAttemptId}, found=${user.provisioningAttemptId}). Stopping for manual reconciliation without validating or overwriting its password.`,
    )
  }
  assertAccountMatchesSpec(user, spec)
  assertRecordedUserIdMatches(cred, user, spec)
}

async function createOrReconcileUser(
  fetchImpl: NonNullable<ProvisioningDeps['fetchImpl']>,
  serviceRoleKey: string,
  spec: Phase7AccountSpec,
  cred: CachedAccountCredential,
  authTimeoutMs: number,
  now: () => string,
  persistAccountState: (entry: CachedAccountCredential) => void,
): Promise<{ readonly user: AdminUserResponse; readonly action: 'created' | 'reconciled_existing' }> {
  const existing = await lookupAdminUserByEmail(fetchImpl, serviceRoleKey, spec.email, authTimeoutMs)
  if (existing !== null) {
    verifyReconcilableUser(cred, existing, spec)
    persistAccountState({
      ...cred,
      userId: existing.id,
      state: 'provisioned_verified',
      verifiedAt: cred.verifiedAt ?? now(),
    })
    return { user: existing, action: 'reconciled_existing' }
  }

  if (cred.state === 'provisioned_verified' || cred.userId !== null) {
    throw new Error(
      `Credential cache inconsistency for ${spec.email}: cache records state=${cred.state} (${cred.userId ?? 'null'}) but Auth Admin lookup found no matching user. Stopping for manual reconciliation.`,
    )
  }

  // Persist explicit creation-attempt timestamp AND unique CSPRNG attempt ID BEFORE sending POST.
  const attemptedEntry: CachedAccountCredential = {
    ...cred,
    state: 'create_attempted',
    createAttemptedAt: cred.createAttemptedAt ?? now(),
    createAttemptId: cred.createAttemptId ?? generateProvisioningAttemptId(),
    verifiedAt: null,
  }
  persistAccountState(attemptedEntry)

  let createFailedOrAmbiguous = false
  let createdParsed: AdminUserResponse | null = null

  try {
    const res = await fetchImpl(`${EXPECTED_POSTGREST_ORIGIN}/auth/v1/admin/users`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: serviceRoleKey,
        Authorization: `Bearer ${serviceRoleKey}`,
      },
      body: JSON.stringify({
        email: spec.email,
        password: attemptedEntry.password,
        email_confirm: true,
        user_metadata: {
          role: spec.role,
          full_name: spec.fullName,
          [PROVISIONING_ATTEMPT_METADATA_KEY]: attemptedEntry.createAttemptId,
        },
      }),
      redirect: 'error',
      signal: AbortSignal.timeout(authTimeoutMs),
    })

    if (res.ok) {
      const payload = (await res.json()) as { readonly user?: unknown }
      createdParsed = parseAdminUser(payload?.user ?? payload)
      if (createdParsed === null) {
        createFailedOrAmbiguous = true
      }
    } else {
      createFailedOrAmbiguous = true
    }
  } catch {
    createFailedOrAmbiguous = true
  }

  if (createFailedOrAmbiguous || createdParsed === null) {
    const reconciled = await lookupAdminUserByEmail(fetchImpl, serviceRoleKey, spec.email, authTimeoutMs)
    if (reconciled !== null) {
      verifyReconcilableUser(attemptedEntry, reconciled, spec)
      persistAccountState({
        ...attemptedEntry,
        userId: reconciled.id,
        state: 'provisioned_verified',
        verifiedAt: now(),
      })
      return { user: reconciled, action: 'reconciled_existing' }
    }
    throw new Error(
      `Failed creating Auth user ${spec.email} and reconciliation found no existing user. Preserving credential cache with creation-attempt marker for safe restart.`,
    )
  }

  verifyReconcilableUser(attemptedEntry, createdParsed, spec)
  persistAccountState({
    ...attemptedEntry,
    userId: createdParsed.id,
    state: 'provisioned_verified',
    verifiedAt: now(),
  })
  return { user: createdParsed, action: 'created' }
}

export function buildScrubbedPgEnv(sourceEnv: Readonly<Record<string, string | undefined>>): Record<string, string> {
  const pgCheck = validatePostgresConnectionConfig({ env: sourceEnv, timeouts: DEFAULT_PG_TIMEOUTS })
  if (!pgCheck.ok) {
    throw new Error(`Invalid isolated PostgreSQL connection configuration: ${pgCheck.reasons.join(' ')}`)
  }
  const clean: Record<string, string> = {
    PGCONNECT_TIMEOUT: '15',
    PGAPPNAME: 'ri-stage9-phase7-provision',
    PGCLIENTENCODING: 'UTF8',
  }
  for (const key of ALLOWED_PG_KEYS) {
    const val = sourceEnv[key]
    if (typeof val === 'string' && val !== '') {
      clean[key] = val
    }
  }
  return clean
}

function defaultRunPsql(
  psqlPath: string,
  sql: string,
  env: Readonly<Record<string, string>>,
): Promise<{ readonly exitCode: number; readonly stdout: string; readonly stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(psqlPath, ['-X', '-q', '-t', '-A', '-v', 'ON_ERROR_STOP=1'], {
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (d: Buffer) => {
      stdout += d.toString('utf8')
    })
    child.stderr.on('data', (d: Buffer) => {
      stderr += d.toString('utf8')
    })
    child.on('error', reject)
    child.on('close', (code) => {
      resolve({ exitCode: code ?? 1, stdout, stderr })
    })
    child.stdin.write(sql)
    child.stdin.end()
  })
}

/**
 * Executes Checkpoint 3B end-to-end on isolated test project wpqhaudrhvbulfejmvkk ONLY:
 * 1) Validates endpoints, PostgreSQL config, and server identity.
 * 2) Creates/verifies 0700/0600 external credential cache BEFORE any Auth API call.
 * 3) Creates or reconciles U7A, U7B, U7I via Auth Admin API and immediately clears the key.
 * 4) Verifies profiles + role linkage via PostgreSQL and seeds Track A fixtures atomically.
 */
export async function runCheckpoint3BProvisioning(deps: ProvisioningDeps = {}): Promise<ProvisioningReport> {
  for (const arg of process.argv.slice(2)) {
    const lower = arg.toLowerCase()
    if (lower.includes('key') || lower.includes('secret') || lower.includes('password') || lower.includes('token')) {
      throw new Error('Refusing secret-bearing CLI arguments; supply secrets only via interactive non-echoed TTY prompt.')
    }
  }

  const restCheck = validatePostgrestConfig({
    url: EXPECTED_POSTGREST_ORIGIN,
    anonKeyPresent: true,
    envFilePath: '.env.stage9.local',
  })
  if (!restCheck.ok) {
    throw new Error(`Invalid isolated Auth API config: ${restCheck.reasons.join(' ')}`)
  }

  const pgEnv = buildScrubbedPgEnv(deps.postgresEnv ?? process.env)
  const psqlPath = deps.psqlPath ?? DEFAULT_PSQL_PATH
  const execPsql = deps.runPsql ?? ((sql, env) => defaultRunPsql(psqlPath, sql, env))

  // Verify server identity via read-only connection before preparing or writing anything.
  const idRes = await execPsql(
    'SET SESSION default_transaction_read_only = on;\nSELECT c.system_identifier::text FROM pg_catalog.pg_control_system() AS c;\n',
    pgEnv,
  )
  if (idRes.exitCode !== 0) {
    throw new Error(`Failed verifying server identity: ${redactSensitiveText(idRes.stderr)}`)
  }
  const sysIdLines = idRes.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '' && line !== 'SET')
  const actualSysId = sysIdLines.length === 1 ? sysIdLines[0] : undefined
  const sysIdCheck = validateServerIdentity(actualSysId)
  if (!sysIdCheck.ok) {
    throw new Error(sysIdCheck.reasons.join(' '))
  }

  // Prepare and verify 0700/0600 credential cache BEFORE touching Supabase Auth.
  const runtimeDir = deps.runtimeDir ?? DEFAULT_EXTERNAL_CACHE_DIR
  const { cachePath, cache } = prepareAndVerifyCredentialCache(runtimeDir)

  const now = deps.now ?? (() => new Date().toISOString())
  const authTimeoutMs = deps.authTimeoutMs ?? AUTH_REQUEST_TIMEOUT_MS
  const fetchImpl =
    deps.fetchImpl ??
    (async (url, init) => {
      const response = await fetch(url, init)
      return {
        ok: response.ok,
        status: response.status,
        json: () => response.json(),
        text: () => response.text(),
      }
    })

  const serviceRoleKeyBox: { current: string } = {
    current: await (deps.readServiceRoleKey ?? (() => promptServiceRoleKeyNonEchoed()))(),
  }
  const actions: Record<Phase7AccountAlias, 'created' | 'reconciled_existing'> = {
    u7a: 'created',
    u7b: 'created',
    u7i: 'created',
  }
  const provisionedUsers: Partial<Record<Phase7AccountAlias, AdminUserResponse>> = {}
  let workingCache: Phase7CredentialCache = cache

  try {
    for (const spec of PHASE7_ACCOUNT_SPECS) {
      const cred = workingCache.accounts[spec.alias]
      const res = await createOrReconcileUser(
        fetchImpl,
        serviceRoleKeyBox.current,
        spec,
        cred,
        authTimeoutMs,
        now,
        (nextEntry) => {
          workingCache = {
            ...workingCache,
            accounts: {
              ...workingCache.accounts,
              [spec.alias]: nextEntry,
            },
          }
          writeVerifiedCredentialCache(cachePath, workingCache)
        },
      )
      provisionedUsers[spec.alias] = res.user
      actions[spec.alias] = res.action
    }
  } finally {
    // Drop the live JS variable reference immediately once Auth API steps finish.
    // Note: JS strings are immutable and V8 does not guarantee immediate cryptographic
    // zeroization of freed heap/TTY buffers prior to GC/OS page reuse.
    serviceRoleKeyBox.current = ''
  }

  assertTrackBCacheProvenance(workingCache)

  const resolvedUserIds: ResolvedPhase7UserIds = {
    u7a: provisionedUsers.u7a!.id,
    u7b: provisionedUsers.u7b!.id,
    u7i: provisionedUsers.u7i!.id,
  }

  // Credential-free verification of auth.users + public.profiles linkage via PostgreSQL.
  const verifySql = `SET SESSION default_transaction_read_only = on;
SELECT pf.id::text || '|' || COALESCE(pf.email, '') || '|' || pf.role || '|' ||
       CASE WHEN u.email_confirmed_at IS NOT NULL THEN 'true' ELSE 'false' END
FROM public.profiles AS pf
JOIN auth.users AS u ON u.id = pf.id
WHERE pf.id IN ('${resolvedUserIds.u7a}', '${resolvedUserIds.u7b}', '${resolvedUserIds.u7i}')
ORDER BY pf.email;
`
  const verifyRes = await execPsql(verifySql, pgEnv)
  if (verifyRes.exitCode !== 0) {
    throw new Error(`Failed verifying linked profiles: ${redactSensitiveText(verifyRes.stderr)}`)
  }

  const profileRows = new Map<string, { email: string; role: string; confirmed: boolean }>()
  for (const rawLine of verifyRes.stdout.split(/\r?\n/)) {
    const trimmed = rawLine.trim()
    if (trimmed === '' || trimmed === 'SET') continue
    const parts = trimmed.split('|')
    if (parts.length !== 4) {
      throw new Error(
        `Unexpected profile verification output format (expected 4 delimited fields, got ${parts.length}).`,
      )
    }
    const [id, email, role, confirmed] = parts
    if (!id || !email || !role || !confirmed) {
      throw new Error('Unexpected empty field in profile verification output.')
    }
    profileRows.set(id.toLowerCase(), {
      email: email.toLowerCase(),
      role,
      confirmed: confirmed === 'true',
    })
  }

  const accounts: SanitizedAccountVerification[] = PHASE7_ACCOUNT_SPECS.map((spec) => {
    const u = provisionedUsers[spec.alias]!
    const pf = profileRows.get(u.id)
    const linked =
      pf !== undefined && pf.email === spec.email.toLowerCase() && pf.role === spec.role && pf.confirmed
    if (!linked) {
      throw new Error(`Profile verification failed for ${spec.alias} (${spec.email}).`)
    }
    return {
      alias: spec.alias,
      email: spec.email,
      userId: u.id,
      emailConfirmed: true,
      authRoleMetadata: u.roleMetadata,
      profileRole: pf.role,
      profileLinked: true,
      action: actions[spec.alias],
    }
  })

  // Seed Track A businesses, products, and 6 initial_import movements.
  const seedSql = buildTrackASeedSql(resolvedUserIds)
  const seedRes = await execPsql(seedSql, pgEnv)
  if (seedRes.exitCode !== 0) {
    throw new Error(`Track A seed failed: ${redactSensitiveText(seedRes.stderr)}`)
  }

  return {
    ok: true,
    projectRef: ISOLATED_PROJECT_REF,
    serverIdentityVerified: true,
    passwordProvenanceVerified: true,
    credentialCachePath: cachePath,
    accounts,
    trackASeed: {
      businesses: 2,
      products: 7,
      initialImports: 6,
      sales: 0,
      counters: 0,
    },
  }
}

const isCliEntry =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href

if (isCliEntry) {
  runCheckpoint3BProvisioning()
    .then((report) => {
      process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
    })
    .catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err)
      process.stderr.write(`STOP: ${redactSensitiveText(msg)}\n`)
      process.exitCode = 1
    })
}
