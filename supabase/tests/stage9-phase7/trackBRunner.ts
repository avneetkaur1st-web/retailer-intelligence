// Stage 9 Phase 7 – Track B (Checkpoint 7B-1): Local Auth & PostgREST Read-Only Runner.
//
// Zero-intentional-write scenarios ONLY (P7B-01a, P7B-01b, P7B-02, P7B-03, P7B-04):
// - Targets ONLY isolated test project wpqhaudrhvbulfejmvkk (.env.stage9.local).
// - Rejects live project fsodvvnifhnnsdkblvhf and .env.local fail-closed.
// - Never reads/writes .env.local or modifies Track A credential cache / registry.
// - Never uses a service-role key for Auth or PostgREST test requests.
// - Never targets 'delights' in mutation or RPC payloads.
// - Treats timeouts, network errors, 5xx, and malformed 2xx responses on mutating
//   or RPC calls as ambiguous (persisting pending_manual_review, never auto-retrying).

import { createHash } from 'node:crypto'
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  assertTrackBCacheProvenance,
  CACHE_FILE_NAME,
  DEFAULT_EXTERNAL_CACHE_DIR,
  type Phase7CredentialCache,
} from './provisionFixtures.ts'
import {
  EXPECTED_POSTGREST_ORIGIN,
  FORBIDDEN_LIVE_PROJECT_REF,
  ISOLATED_PROJECT_REF,
  PROTECTED_MANUAL_STORE_NAMES,
  redactSensitiveText,
  validateEnvFilePath,
  validatePostgrestConfig,
  validateTestEntityIdentifier,
} from './safetyGuards.ts'
import { buildPhase7Uuid } from './namespaceAndOwnership.ts'
import {
  PHASE7_ACCOUNT_SPECS,
  TRACK_A_BUSINESS_A_ID,
  TRACK_A_BUSINESS_B_ID,
  TRACK_A_PRODUCTS,
  type Phase7AccountAlias,
} from './trackAFixtures.ts'
import { DEFAULT_TRACK_A_REGISTRY_DIR } from './verifyTrackAReadOnly.ts'
import {
  Phase7RunRegistry,
  type AmbiguousCommitRecord,
  type ClaimedRunHandle,
  type Phase7RunState,
  type WorkerExecutionRecord,
} from './workerAndRecovery.ts'
import { classifyRecordSaleResponse, type RecordSaleOutcome } from '../../../src/utils/saleErrors.ts'

export const DEFAULT_STAGE9_ENV_FILE = '.env.stage9.local'
export const DEFAULT_TRACK_B_REGISTRY_DIR = join(tmpdir(), 'ri-stage9-phase7-runs-trackb')
export const DEFAULT_TRACK_B_HTTP_TIMEOUT_MS = 10_000
export const TRACK_B_EXECUTION_SCOPES = ['auth_and_get_only', 'negative_security_only', 'full_zero_write'] as const
export type TrackBExecutionScope = (typeof TRACK_B_EXECUTION_SCOPES)[number]

const PLACEHOLDER_KEY_VALUE = 'PASTE_TEST_PROJECT_PUBLIC_KEY_HERE'

const PRODUCT_BY_ALIAS = Object.fromEntries(TRACK_A_PRODUCTS.map((p) => [p.alias, p])) as Record<
  (typeof TRACK_A_PRODUCTS)[number]['alias'],
  (typeof TRACK_A_PRODUCTS)[number]
>

export const NONEXISTENT_PHASE7_SALE_ID = buildPhase7Uuid({
  track: 'b',
  runTag: 0xffff,
  kind: '04',
  sequence: 0xffffffff,
})

const ALLOWED_PHASE7_ACCOUNT_EMAILS: ReadonlySet<string> = new Set(PHASE7_ACCOUNT_SPECS.map((s) => s.email))

export interface TrackBPostgrestEnv {
  readonly supabaseUrl: string
  readonly anonKey: string
  readonly envFilePath: string
}

export interface TrackBHttpRequest {
  readonly method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'
  readonly headers: Readonly<Record<string, string>>
  readonly body?: string
  readonly redirect: 'error'
  readonly signal: AbortSignal
}

export interface TrackBHttpResponse {
  readonly ok: boolean
  readonly status: number
  readonly text: () => Promise<string>
}

export type TrackBFetchFn = (url: string, init: TrackBHttpRequest) => Promise<TrackBHttpResponse>

export interface TrackBRunnerDeps {
  readonly scope?: TrackBExecutionScope
  readonly runId?: string
  readonly envFilePath?: string
  readonly runtimeDir?: string
  readonly registryDir?: string
  readonly fetchImpl?: TrackBFetchFn
  readonly requestTimeoutMs?: number
  readonly now?: () => string
}

export interface CapturedProbeObservation {
  readonly caseId: 'P7B-01a' | 'P7B-01b' | 'P7B-02' | 'P7B-03' | 'P7B-04'
  readonly checkName: string
  readonly httpStatus: number | null
  readonly code: string | null
  readonly hint: string | null
  readonly outcome: 'passed' | 'ambiguous' | 'failed'
  readonly detail: string
}

export interface BusinessReadOnlyBaseline {
  readonly businessId: string
  readonly salesCount: number
  readonly maxInvoiceSeq: number
  readonly saleItemsCount: number
  readonly movementsCount: number
  readonly stockByProductId: Readonly<Record<string, string>>
}

export interface TrackBReadOnlyReport {
  readonly ok: true
  readonly mode: 'track_b_zero_write_verification' | 'track_b_auth_and_get_only' | 'track_b_negative_security_only'
  readonly scope: TrackBExecutionScope
  readonly runId: string
  readonly projectRef: typeof ISOLATED_PROJECT_REF
  readonly authOrigin: string
  readonly passedCases:
    | readonly ['P7B-01a', 'P7B-01b', 'P7B-02', 'P7B-03', 'P7B-04']
    | readonly ['P7B-01a', 'P7B-01b-get', 'P7B-02']
    | readonly ['P7B-03', 'P7B-04']
  readonly accountsVerified: readonly Phase7AccountAlias[]
  readonly baselineUnchangedVerified: boolean
  readonly getIsolationSkipped: boolean
  readonly writeProbesSkipped: boolean
  readonly probes: readonly CapturedProbeObservation[]
}

export function resolveTrackBExecutionScope(scope?: string): TrackBExecutionScope {
  if (scope === undefined) {
    return 'full_zero_write'
  }
  if (scope === 'auth_and_get_only' || scope === 'negative_security_only' || scope === 'full_zero_write') {
    return scope
  }
  throw new Error(`Invalid Track B execution scope: "${String(scope)}".`)
}

export interface ParsedTrackBCliArgs {
  readonly scope: TrackBExecutionScope
}

export function parseTrackBCliArgs(argv: readonly string[]): ParsedTrackBCliArgs {
  const userArgs = argv.slice(2)
  const hasFull = userArgs.includes('--execute-track-b-readonly')
  const hasAuthGetOnly = userArgs.includes('--execute-track-b-auth-get-only')
  const hasNegativeSecurityOnly = userArgs.includes('--execute-track-b-negative-security-only')

  for (const arg of userArgs) {
    if (
      arg !== '--execute-track-b-readonly' &&
      arg !== '--execute-track-b-auth-get-only' &&
      arg !== '--execute-track-b-negative-security-only'
    ) {
      throw new Error(`Invalid or unsupported Track B CLI argument: ${arg}`)
    }
  }
  const selectedCount = [hasFull, hasAuthGetOnly, hasNegativeSecurityOnly].filter(Boolean).length
  if (selectedCount > 1) {
    throw new Error('Conflicting Track B CLI execution scope flags: pass only one scope flag.')
  }
  if (selectedCount === 0) {
    throw new Error(
      'Missing Track B CLI execution scope flag: pass --execute-track-b-auth-get-only, --execute-track-b-negative-security-only, or --execute-track-b-readonly.',
    )
  }
  if (hasAuthGetOnly) {
    return { scope: 'auth_and_get_only' }
  }
  if (hasNegativeSecurityOnly) {
    return { scope: 'negative_security_only' }
  }
  return { scope: 'full_zero_write' }
}

const TRACK_B_RUN_ID_PREFIX_BY_SCOPE: Readonly<Record<TrackBExecutionScope, string>> = {
  auth_and_get_only: 'phase7-track-b-auth-get-only-run',
  negative_security_only: 'phase7-track-b-negative-security-only-run',
  full_zero_write: 'phase7-track-b-readonly-run',
}

const VALID_RUN_STATUSES = new Set<string>(['running', 'completed', 'failed', 'needs_manual_review'])
const VALID_TRACKS = new Set<string>(['track_a_postgres', 'track_b_postgrest'])
const VALID_WORKER_STATUSES = new Set<string>([
  'pending',
  'running',
  'succeeded',
  'rejected',
  'ambiguous',
  'unresolved',
  'failed',
])
const VALID_RESOLUTION_STATUSES = new Set<string>([
  'pending_manual_review',
  'committed_verified',
  'confirmed_aborted_manual_signoff',
])
const SAFE_RUN_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{1,79}$/

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Inspects all persisted *.json registry records strictly read-only and fails
 * closed on any corrupted, truncated, mismatched, or schema-invalid file.
 */
export function readAndValidateTrackBRegistryStates(registryDir: string): readonly Phase7RunState[] {
  if (!existsSync(registryDir)) {
    return []
  }
  const dirStat = lstatSync(registryDir)
  if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
    throw new Error(`Malformed Track B registry directory: "${registryDir}" must be a regular non-symlink directory.`)
  }
  const files = readdirSync(registryDir).filter((name) => name.endsWith('.json')).sort()
  const states: Phase7RunState[] = []

  for (const file of files) {
    const fullPath = join(registryDir, file)
    const fileStat = lstatSync(fullPath)
    if (fileStat.isSymbolicLink() || !fileStat.isFile()) {
      throw new Error(`Malformed Track B registry file "${file}": must be a regular non-symlink file.`)
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(readFileSync(fullPath, 'utf8'))
    } catch {
      throw new Error(`Malformed Track B registry file "${file}": invalid JSON.`)
    }
    if (!isPlainObject(parsed)) {
      throw new Error(`Malformed Track B registry file "${file}": top-level JSON must be an object.`)
    }
    if (typeof parsed.runId !== 'string' || !SAFE_RUN_ID_RE.test(parsed.runId) || file !== `${parsed.runId}.json`) {
      throw new Error(`Malformed Track B registry file "${file}": missing, invalid, or mismatched runId.`)
    }
    if (typeof parsed.track !== 'string' || !VALID_TRACKS.has(parsed.track)) {
      throw new Error(`Malformed Track B registry file "${file}": invalid track.`)
    }
    if (typeof parsed.targetRef !== 'string' || parsed.targetRef.trim() === '') {
      throw new Error(`Malformed Track B registry file "${file}": missing targetRef.`)
    }
    if (typeof parsed.status !== 'string' || !VALID_RUN_STATUSES.has(parsed.status)) {
      throw new Error(`Malformed Track B registry file "${file}": invalid status.`)
    }
    if (typeof parsed.startedAt !== 'string' || parsed.startedAt.trim() === '') {
      throw new Error(`Malformed Track B registry file "${file}": missing startedAt.`)
    }
    if (parsed.finishedAt !== null && typeof parsed.finishedAt !== 'string') {
      throw new Error(`Malformed Track B registry file "${file}": invalid finishedAt.`)
    }
    if (!isPlainObject(parsed.workers)) {
      throw new Error(`Malformed Track B registry file "${file}": workers must be an object.`)
    }
    for (const worker of Object.values(parsed.workers)) {
      if (
        !isPlainObject(worker) ||
        typeof worker.workerId !== 'string' ||
        typeof worker.businessId !== 'string' ||
        typeof worker.idempotencyKey !== 'string' ||
        typeof worker.status !== 'string' ||
        !VALID_WORKER_STATUSES.has(worker.status) ||
        typeof worker.dispatched !== 'boolean' ||
        typeof worker.cleanedUp !== 'boolean' ||
        typeof worker.reconciledByManualReview !== 'boolean'
      ) {
        throw new Error(`Malformed Track B registry file "${file}": invalid worker record.`)
      }
    }
    if (!isPlainObject(parsed.ambiguousCommits)) {
      throw new Error(`Malformed Track B registry file "${file}": ambiguousCommits must be an object.`)
    }
    for (const record of Object.values(parsed.ambiguousCommits)) {
      if (
        !isPlainObject(record) ||
        typeof record.idempotencyKey !== 'string' ||
        typeof record.businessId !== 'string' ||
        typeof record.workerId !== 'string' ||
        typeof record.resolutionStatus !== 'string' ||
        !VALID_RESOLUTION_STATUSES.has(record.resolutionStatus)
      ) {
        throw new Error(`Malformed Track B registry file "${file}": invalid ambiguousCommits record.`)
      }
    }
    states.push(parsed as unknown as Phase7RunState)
  }

  return states
}

/**
 * Allocates the next unused sequential runId (e.g. run1 -> run2 -> run3) for a
 * Track B scope by inspecting validated existing registry files without deleting
 * or overwriting prior records. Throws on any malformed registry file.
 */
export function allocateNextTrackBSequentialRunId(registryDir: string, scope: TrackBExecutionScope): string {
  const resolvedScope = resolveTrackBExecutionScope(scope)
  const prefix = TRACK_B_RUN_ID_PREFIX_BY_SCOPE[resolvedScope]
  const states = readAndValidateTrackBRegistryStates(registryDir)
  const seqRe = new RegExp(`^${prefix}([1-9][0-9]*)$`)

  let maxSeq = 0
  for (const state of states) {
    const match = seqRe.exec(state.runId)
    if (match) {
      const num = Number.parseInt(match[1], 10)
      if (Number.isSafeInteger(num) && num > maxSeq) {
        maxSeq = num
      }
    }
  }

  const candidate = `${prefix}${maxSeq + 1}`
  if (!SAFE_RUN_ID_RE.test(candidate) || existsSync(join(registryDir, `${candidate}.json`))) {
    throw new Error(`Unable to allocate safe sequential Track B runId ("${candidate}").`)
  }
  return candidate
}

function trackBKey(sequence: number): string {
  return buildPhase7Uuid({ track: 'b', runTag: 1, kind: '04', sequence })
}

function computeHash(obj: unknown): string {
  return createHash('sha256').update(JSON.stringify(obj), 'utf8').digest('hex')
}

/**
 * Loads ONLY .env.stage9* config strictly for wpqhaudrhvbulfejmvkk and
 * refuses .env.local, live project references, placeholders, and service-role keys.
 */
export function loadIsolatedStage9PostgrestEnv(envFilePath = DEFAULT_STAGE9_ENV_FILE): TrackBPostgrestEnv {
  const pathCheck = validateEnvFilePath(envFilePath)
  if (!pathCheck.ok) {
    throw new Error(`Unsafe Track B env file path: ${pathCheck.reasons.join(' ')}`)
  }
  const resolvedPath = resolve(envFilePath)
  const stat = lstatSync(resolvedPath)
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new Error(`Isolated env file must be a regular non-symlink file: ${envFilePath}`)
  }

  const raw = readFileSync(resolvedPath, 'utf8')
  const parsed: Record<string, string> = {}
  for (const rawLine of raw.split(/\r?\n/)) {
    const trimmed = rawLine.trim()
    if (trimmed === '' || trimmed.startsWith('#')) continue
    const eq = trimmed.indexOf('=')
    if (eq <= 0) continue
    const key = trimmed.slice(0, eq).trim()
    let val = trimmed.slice(eq + 1).trim()
    if (
      (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
      (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
    ) {
      val = val.slice(1, -1).trim()
    }
    if (key.toUpperCase().includes('SERVICE_ROLE')) {
      throw new Error('Track B isolated env file must NEVER contain service-role credentials.')
    }
    parsed[key] = val
  }

  const url = parsed.VITE_SUPABASE_URL ?? ''
  const anonKey = parsed.VITE_SUPABASE_ANON_KEY ?? ''

  if (url.toLowerCase().includes(FORBIDDEN_LIVE_PROJECT_REF)) {
    throw new Error(`Refusing live project ref ${FORBIDDEN_LIVE_PROJECT_REF} in Track B env.`)
  }
  if (anonKey === '' || anonKey === PLACEHOLDER_KEY_VALUE) {
    throw new Error('Isolated VITE_SUPABASE_ANON_KEY is missing or still a placeholder.')
  }
  assertNotServiceRoleCredential(anonKey, 'VITE_SUPABASE_ANON_KEY')

  const restCheck = validatePostgrestConfig({
    url,
    anonKeyPresent: anonKey.length > 0,
    envFilePath,
  })
  if (!restCheck.ok) {
    throw new Error(`Invalid Track B PostgREST config: ${restCheck.reasons.join(' ')}`)
  }

  return {
    supabaseUrl: url.replace(/\/+$/, ''),
    anonKey,
    envFilePath,
  }
}

/**
 * Decodes JWT payload claims without verifying signature so Track B can assert
 * issuer/subject/non-service-role locally before or after HTTP requests.
 */
export function decodeJwtClaimsUnsafe(jwt: string): Readonly<Record<string, unknown>> {
  const parts = jwt.split('.')
  if (parts.length !== 3 || parts.some((p) => p.length === 0)) {
    throw new Error('Malformed JWT structure: expected 3 non-empty segments.')
  }
  const normalized = parts[1].replace(/-/g, '+').replace(/_/g, '/')
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=')
  const jsonText = Buffer.from(padded, 'base64').toString('utf8')
  const claims: unknown = JSON.parse(jsonText)
  if (typeof claims !== 'object' || claims === null || Array.isArray(claims)) {
    throw new Error('JWT payload must be a JSON object.')
  }
  return claims as Record<string, unknown>
}

export function assertNotServiceRoleCredential(credential: string, label: string): void {
  const trimmed = credential.trim()
  if (trimmed === '') {
    throw new Error(`${label} cannot be empty.`)
  }
  if (/^sb_secret_/i.test(trimmed)) {
    throw new Error(`SECURITY VIOLATION: ${label} appears to be a Supabase secret/service-role key.`)
  }
  if (trimmed.split('.').length === 3) {
    try {
      const claims = decodeJwtClaimsUnsafe(trimmed)
      if (typeof claims.role === 'string' && claims.role.toLowerCase() === 'service_role') {
        throw new Error(`SECURITY VIOLATION: ${label} has role="service_role", forbidden in Track B.`)
      }
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('SECURITY VIOLATION')) {
        throw err
      }
      // Non-JSON token strings (e.g. intentionally malformed test JWTs) are handled by HTTP rejection tests.
    }
  }
}

/**
 * Reads existing Phase 7 credential cache strictly read-only without creating,
 * chmodding, or rewriting the file. Requires exact POSIX UID ownership and 0700/0600 modes.
 */
export function readVerifiedCredentialCacheReadOnly(
  runtimeDir = DEFAULT_EXTERNAL_CACHE_DIR,
  deps: { readonly getUid?: () => number | null } = {},
): Phase7CredentialCache {
  const currentUid = deps.getUid !== undefined ? deps.getUid() : typeof process.getuid === 'function' ? process.getuid() : null
  if (currentUid === null || !Number.isInteger(currentUid) || currentUid < 0) {
    throw new Error('Cannot verify POSIX UID ownership of Track B credential cache on this platform.')
  }
  if (!existsSync(runtimeDir)) {
    throw new Error(`Track B credential cache directory does not exist: ${runtimeDir}`)
  }
  const dirStat = lstatSync(runtimeDir)
  if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
    throw new Error('Track B credential runtime directory must be a regular non-symlink directory.')
  }
  if (dirStat.uid !== currentUid) {
    throw new Error('Track B credential runtime directory must be owned by the current user.')
  }
  if ((dirStat.mode & 0o777) !== 0o700) {
    throw new Error('Track B credential runtime directory must have mode 0700.')
  }

  const cachePath = join(runtimeDir, CACHE_FILE_NAME)
  const fileStat = lstatSync(cachePath)
  if (fileStat.isSymbolicLink() || !fileStat.isFile()) {
    throw new Error('Track B credential cache must be a regular non-symlink file.')
  }
  if (fileStat.uid !== currentUid) {
    throw new Error('Track B credential cache must be owned by the current user.')
  }
  if ((fileStat.mode & 0o777) !== 0o600) {
    throw new Error('Track B credential cache must have mode 0600.')
  }

  const parsed = JSON.parse(readFileSync(cachePath, 'utf8')) as Phase7CredentialCache
  if (parsed?.projectRef !== ISOLATED_PROJECT_REF || typeof parsed?.accounts !== 'object' || parsed.accounts === null) {
    throw new Error('Track B credential cache target project or schema is invalid.')
  }
  assertTrackBCacheProvenance(parsed)
  const seenUserIds = new Set<string>()
  for (const spec of PHASE7_ACCOUNT_SPECS) {
    const acct = parsed.accounts[spec.alias]
    if (
      !acct ||
      acct.email !== spec.email ||
      acct.state !== 'provisioned_verified' ||
      typeof acct.userId !== 'string' ||
      !validateTestEntityIdentifier({ id: acct.userId, requirePhase7Prefix: false }).ok ||
      typeof acct.password !== 'string' ||
      acct.password.length < 24 ||
      typeof acct.createAttemptedAt !== 'string' ||
      typeof acct.createAttemptId !== 'string' ||
      typeof acct.verifiedAt !== 'string'
    ) {
      throw new Error(`Track B credential cache provenance invalid or incomplete for ${spec.alias}.`)
    }
    const normalizedUserId = acct.userId.toLowerCase()
    if (seenUserIds.has(normalizedUserId)) {
      throw new Error(`Track B credential cache contains duplicate userId across accounts (${spec.alias}).`)
    }
    seenUserIds.add(normalizedUserId)
  }
  return parsed
}

function validateAuthTokenPasswordGrantRequest(
  parsedUrl: URL,
  decodedPath: string,
  method: string,
  init: Omit<TrackBHttpRequest, 'redirect' | 'signal'>,
  scope: 'auth_and_get_only' | 'negative_security_only',
): void {
  const path = parsedUrl.pathname
  if (method !== 'POST' || path !== '/auth/v1/token' || decodedPath !== '/auth/v1/token') {
    throw new Error(
      `Refusing Auth endpoint under scope "${scope}": ${method} ${path} is disallowed.`,
    )
  }
  const searchEntries = [...parsedUrl.searchParams.entries()]
  if (searchEntries.length !== 1 || parsedUrl.searchParams.get('grant_type') !== 'password') {
    throw new Error(
      `Refusing Auth token request under scope "${scope}": exact ?grant_type=password required (got "${parsedUrl.search}").`,
    )
  }
  let hasApiKey = false
  for (const [headerName, headerValue] of Object.entries(init.headers)) {
    const lowerHeader = headerName.toLowerCase()
    if (lowerHeader === 'authorization') {
      throw new Error(`Refusing Authorization header on Auth password-grant request under scope "${scope}".`)
    }
    if (lowerHeader === 'apikey' && headerValue.trim() !== '') {
      hasApiKey = true
    }
  }
  if (!hasApiKey) {
    throw new Error(`Refusing Auth token POST without apikey header under scope "${scope}".`)
  }
  if (init.body === undefined) {
    throw new Error(`Refusing Auth token POST without password-grant payload under scope "${scope}".`)
  }
  let parsedBody: unknown
  try {
    parsedBody = JSON.parse(init.body)
  } catch {
    throw new Error(`Refusing non-JSON Auth token POST under scope "${scope}".`)
  }
  if (typeof parsedBody !== 'object' || parsedBody === null || Array.isArray(parsedBody)) {
    throw new Error(`Refusing malformed Auth token payload under scope "${scope}".`)
  }
  const bodyObj = parsedBody as Record<string, unknown>
  const keys = Object.keys(bodyObj).sort()
  if (
    keys.length !== 2 ||
    keys[0] !== 'email' ||
    keys[1] !== 'password' ||
    typeof bodyObj.email !== 'string' ||
    bodyObj.email === '' ||
    typeof bodyObj.password !== 'string' ||
    bodyObj.password === ''
  ) {
    throw new Error(`Refusing Auth token POST with unexpected fields under scope "${scope}".`)
  }
  if (!ALLOWED_PHASE7_ACCOUNT_EMAILS.has(bodyObj.email)) {
    throw new Error(
      `Refusing Auth token POST for non-Phase-7 account identity under scope "${scope}".`,
    )
  }
}

function validateAuthAndGetOnlyRequest(
  parsedUrl: URL,
  method: string,
  init: Omit<TrackBHttpRequest, 'redirect' | 'signal'>,
): void {
  const path = parsedUrl.pathname
  let decodedPath: string
  try {
    decodedPath = decodeURIComponent(path).toLowerCase()
  } catch {
    throw new Error(`Refusing malformed encoded path under scope "auth_and_get_only": ${path}`)
  }
  const lowerPath = path.toLowerCase()
  if (lowerPath.includes('..') || decodedPath.includes('..')) {
    throw new Error(`Refusing path traversal under scope "auth_and_get_only": ${path}`)
  }

  if (lowerPath.startsWith('/auth/') || decodedPath.startsWith('/auth/')) {
    validateAuthTokenPasswordGrantRequest(parsedUrl, decodedPath, method, init, 'auth_and_get_only')
    return
  }

  if (
    method === 'GET' &&
    path.startsWith('/rest/v1/') &&
    path.length > '/rest/v1/'.length &&
    !lowerPath.startsWith('/rest/v1/rpc/') &&
    !lowerPath.includes('/rpc/') &&
    !decodedPath.startsWith('/rest/v1/rpc/') &&
    !decodedPath.includes('/rpc/') &&
    init.body === undefined
  ) {
    return
  }

  throw new Error(
    `Refusing outbound HTTP request under scope "auth_and_get_only": ${method} ${path}${parsedUrl.search} is not allowlisted.`,
  )
}

const ALLOWED_NEGATIVE_REST_WRITE_ROUTES: readonly {
  readonly method: 'POST' | 'PATCH' | 'DELETE'
  readonly path: string
  readonly filterMode: 'none' | 'nonexistent_sale_id' | 'b7a_product_negative_stock' | 'b7a_business_inactive'
  readonly requiredPatchKey?: 'current_stock' | 'is_active'
}[] = [
  { method: 'POST', path: '/rest/v1/sales', filterMode: 'none' },
  { method: 'DELETE', path: '/rest/v1/sales', filterMode: 'nonexistent_sale_id' },
  { method: 'POST', path: '/rest/v1/sale_items', filterMode: 'none' },
  { method: 'POST', path: '/rest/v1/inventory_movements', filterMode: 'none' },
  { method: 'POST', path: '/rest/v1/business_invoice_counters', filterMode: 'none' },
  {
    method: 'PATCH',
    path: '/rest/v1/products',
    filterMode: 'b7a_product_negative_stock',
    requiredPatchKey: 'current_stock',
  },
  {
    method: 'PATCH',
    path: '/rest/v1/businesses',
    filterMode: 'b7a_business_inactive',
    requiredPatchKey: 'is_active',
  },
  { method: 'POST', path: '/rest/v1/businesses', filterMode: 'none' },
]

export interface TrackBOutboundValidationContext {
  readonly ownerByBusinessId?: Readonly<Record<string, string>>
}

function assertValidOwnerContext(context?: TrackBOutboundValidationContext): Readonly<Record<string, string>> {
  const ownerMap = context?.ownerByBusinessId
  if (!ownerMap) {
    throw new Error('Missing required ownerValidationContext under scope "negative_security_only".')
  }
  const ownerA = typeof ownerMap[TRACK_A_BUSINESS_A_ID] === 'string' ? ownerMap[TRACK_A_BUSINESS_A_ID].trim() : ''
  const ownerB = typeof ownerMap[TRACK_A_BUSINESS_B_ID] === 'string' ? ownerMap[TRACK_A_BUSINESS_B_ID].trim() : ''
  if (
    !validateTestEntityIdentifier({ id: ownerA, requirePhase7Prefix: false }).ok ||
    !validateTestEntityIdentifier({ id: ownerB, requirePhase7Prefix: false }).ok ||
    ownerA.toLowerCase() === ownerB.toLowerCase()
  ) {
    throw new Error('Invalid ownerValidationContext ownerByBusinessId under scope "negative_security_only".')
  }
  return ownerMap
}

function validateStrictSinglePatchBody(body: string | undefined, allowedKey: 'current_stock' | 'is_active', path: string): void {
  if (body === undefined || body.trim() === '') {
    throw new Error(`Refusing PATCH ${path} with empty body under scope "negative_security_only".`)
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(body)
  } catch {
    throw new Error(`Refusing PATCH ${path} with malformed JSON body under scope "negative_security_only".`)
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error(`Refusing PATCH ${path} with non-object JSON body under scope "negative_security_only".`)
  }
  const keys = Object.keys(parsed as Record<string, unknown>)
  if (keys.length !== 1 || keys[0] !== allowedKey) {
    throw new Error(
      `Refusing PATCH ${path}: body must contain strictly only protected key "${allowedKey}" under scope "negative_security_only".`,
    )
  }
}

function validateNegativeSecurityOnlyRequest(
  parsedUrl: URL,
  method: string,
  init: Omit<TrackBHttpRequest, 'redirect' | 'signal'>,
  context?: TrackBOutboundValidationContext,
): void {
  const ownerMap = assertValidOwnerContext(context)
  const path = parsedUrl.pathname
  let decodedPath: string
  try {
    decodedPath = decodeURIComponent(path).toLowerCase()
  } catch {
    throw new Error(`Refusing malformed encoded path under scope "negative_security_only": ${path}`)
  }
  const lowerPath = path.toLowerCase()
  if (lowerPath.includes('..') || decodedPath.includes('..')) {
    throw new Error(`Refusing path traversal under scope "negative_security_only": ${path}`)
  }
  if (method === 'GET') {
    throw new Error(
      `Refusing HTTP GET under scope "negative_security_only": ${path}${parsedUrl.search} is disallowed.`,
    )
  }
  if (lowerPath.startsWith('/auth/') || decodedPath.startsWith('/auth/')) {
    validateAuthTokenPasswordGrantRequest(parsedUrl, decodedPath, method, init, 'negative_security_only')
    return
  }

  // Allowlist P7B-04 negative RPC endpoints strictly (record_sale & adjust_inventory_stock only)
  if (
    method === 'POST' &&
    lowerPath === decodedPath &&
    (lowerPath === '/rest/v1/rpc/record_sale' || lowerPath === '/rest/v1/rpc/adjust_inventory_stock')
  ) {
    if (init.body === undefined) {
      throw new Error(`Refusing ${lowerPath} without JSON body under scope "negative_security_only".`)
    }
    let parsedBody: unknown
    try {
      parsedBody = JSON.parse(init.body)
    } catch {
      throw new Error(`Refusing non-JSON RPC payload on ${lowerPath} under scope "negative_security_only".`)
    }
    if (typeof parsedBody !== 'object' || parsedBody === null || Array.isArray(parsedBody)) {
      throw new Error(`Refusing malformed RPC object on ${lowerPath} under scope "negative_security_only".`)
    }
    const obj = parsedBody as Record<string, unknown>
    const note = typeof obj.p_note === 'string' ? obj.p_note.toLowerCase() : ''
    if (note.includes('p7b-05') || note.includes('p7b-06') || note.includes('p7b_05') || note.includes('p7b_06')) {
      throw new Error(`Refusing P7B-05/P7B-06 persistent-write note on ${lowerPath} under scope "negative_security_only".`)
    }

    let callerSub: string | null = null
    for (const [k, v] of Object.entries(init.headers)) {
      if (k.toLowerCase() === 'authorization' && v.startsWith('Bearer ')) {
        try {
          const claims = decodeJwtClaimsUnsafe(v.slice('Bearer '.length))
          callerSub = typeof claims.sub === 'string' ? claims.sub.toLowerCase() : null
        } catch {
          callerSub = null
        }
      }
    }

    if (lowerPath === '/rest/v1/rpc/record_sale') {
      const bizId = typeof obj.p_business_id === 'string' ? obj.p_business_id.toLowerCase() : ''
      if (bizId !== TRACK_A_BUSINESS_A_ID && bizId !== TRACK_A_BUSINESS_B_ID) {
        throw new Error(`Refusing record_sale outside Phase 7 businesses under scope "negative_security_only".`)
      }
      const expectedOwner = ownerMap[bizId]?.toLowerCase() ?? null
      if (callerSub !== null && expectedOwner !== null && callerSub === expectedOwner) {
        const items = Array.isArray(obj.p_items) ? (obj.p_items as readonly Record<string, unknown>[]) : []
        const isMissingCreditCustomer =
          obj.p_payment_method === 'credit' && (obj.p_customer_name === null || obj.p_customer_name === '')
        const allKnownRejectedFixtures =
          items.length > 0 &&
          items.every((it) => {
            const pid = typeof it?.product_id === 'string' ? it.product_id.toLowerCase() : ''
            return pid === PRODUCT_BY_ALIAS.P7A_INACTIVE.id || pid === PRODUCT_BY_ALIAS.P7A_ZERO.id
          })
        if (!isMissingCreditCustomer && !allKnownRejectedFixtures) {
          throw new Error(
            'Refusing potential persistent-write record_sale payload by business owner under scope "negative_security_only".',
          )
        }
      }
      return
    }

    // adjust_inventory_stock
    const prodId = typeof obj.p_product_id === 'string' ? obj.p_product_id.toLowerCase() : ''
    if (!validateTestEntityIdentifier({ id: prodId, requirePhase7Prefix: true }).ok) {
      throw new Error('Refusing adjust_inventory_stock on non-Phase-7 product under scope "negative_security_only".')
    }
    const matchingProd = TRACK_A_PRODUCTS.find((p) => p.id.toLowerCase() === prodId)
    const owner = matchingProd ? ownerMap[matchingProd.businessId]?.toLowerCase() ?? null : null
    if (callerSub !== null && owner !== null && callerSub === owner) {
      const delta = typeof obj.p_quantity_delta === 'number' ? obj.p_quantity_delta : 0
      if (!(prodId === PRODUCT_BY_ALIAS.P7A_ZERO.id && delta < 0)) {
        throw new Error(
          'Refusing positive/allowed adjust_inventory_stock call by owner under scope "negative_security_only".',
        )
      }
    }
    return
  }

  // Allowlist P7B-03 direct REST negative write probes
  if (lowerPath === decodedPath) {
    for (const route of ALLOWED_NEGATIVE_REST_WRITE_ROUTES) {
      if (method === route.method && lowerPath === route.path) {
        const paramKeys = [...parsedUrl.searchParams.keys()]
        if (route.filterMode === 'none') {
          if (parsedUrl.search !== '' || paramKeys.length > 0) {
            throw new Error(`Refusing ${method} ${path} with unexpected query parameters under scope "negative_security_only".`)
          }
        } else if (route.filterMode === 'nonexistent_sale_id') {
          const idParam = parsedUrl.searchParams.get('id')?.toLowerCase()
          if (paramKeys.length !== 1 || idParam !== `eq.${NONEXISTENT_PHASE7_SALE_ID}`) {
            throw new Error(
              `Refusing ${method} ${path} without exact nonexistent Phase 7 sale id filter under scope "negative_security_only".`,
            )
          }
        } else if (route.filterMode === 'b7a_product_negative_stock') {
          const idParam = parsedUrl.searchParams.get('id')?.toLowerCase()
          const stockParam = parsedUrl.searchParams.get('current_stock')
          if (
            paramKeys.length !== 2 ||
            idParam !== `eq.${PRODUCT_BY_ALIAS.P7A_BULK.id}` ||
            stockParam !== 'eq.-1'
          ) {
            throw new Error(
              `Refusing ${method} ${path} without exact B7A product id and current_stock=eq.-1 filter under scope "negative_security_only".`,
            )
          }
        } else if (route.filterMode === 'b7a_business_inactive') {
          const idParam = parsedUrl.searchParams.get('id')?.toLowerCase()
          const activeParam = parsedUrl.searchParams.get('is_active')
          if (
            paramKeys.length !== 2 ||
            idParam !== `eq.${TRACK_A_BUSINESS_A_ID}` ||
            activeParam !== 'eq.false'
          ) {
            throw new Error(
              `Refusing ${method} ${path} without exact B7A id and is_active=eq.false filter under scope "negative_security_only".`,
            )
          }
        }
        if (route.requiredPatchKey !== undefined) {
          validateStrictSinglePatchBody(init.body, route.requiredPatchKey, path)
        }
        return
      }
    }
  }

  throw new Error(
    `Refusing outbound HTTP request under scope "negative_security_only": ${method} ${path}${parsedUrl.search} is not allowlisted.`,
  )
}

export function validateOutboundTrackBRequest(
  url: string,
  expectedOrigin: string,
  init: Omit<TrackBHttpRequest, 'redirect' | 'signal'>,
  scope: TrackBExecutionScope = 'full_zero_write',
  context?: TrackBOutboundValidationContext,
): void {
  const resolvedScope = resolveTrackBExecutionScope(scope)
  const parsedUrl = new URL(url)
  if (
    parsedUrl.protocol !== 'https:' ||
    parsedUrl.origin !== expectedOrigin ||
    parsedUrl.hostname.toLowerCase() !== `${ISOLATED_PROJECT_REF}.supabase.co` ||
    parsedUrl.username !== '' ||
    parsedUrl.password !== '' ||
    url.toLowerCase().includes(FORBIDDEN_LIVE_PROJECT_REF)
  ) {
    throw new Error(`Refusing HTTP request to non-isolated URL: ${parsedUrl.origin}`)
  }

  const normalizedMethod = init.method.trim().toUpperCase()
  if (
    normalizedMethod !== 'GET' &&
    normalizedMethod !== 'POST' &&
    normalizedMethod !== 'PATCH' &&
    normalizedMethod !== 'DELETE'
  ) {
    throw new Error(`Refusing unsupported HTTP method "${init.method}" on ${parsedUrl.pathname}.`)
  }

  if (init.body !== undefined) {
    assertPayloadAvoidsDelights(init.body, `${normalizedMethod} ${parsedUrl.pathname}`)
  }
  for (const [headerName, headerValue] of Object.entries(init.headers)) {
    const lower = headerName.toLowerCase()
    if (lower === 'authorization' && headerValue.startsWith('Bearer ')) {
      assertNotServiceRoleCredential(headerValue.slice('Bearer '.length), 'Authorization Bearer')
    } else if (lower === 'apikey' && headerValue !== '') {
      assertNotServiceRoleCredential(headerValue, 'apikey header')
    }
  }

  if (resolvedScope === 'auth_and_get_only') {
    validateAuthAndGetOnlyRequest(parsedUrl, normalizedMethod, init)
  } else if (resolvedScope === 'negative_security_only') {
    validateNegativeSecurityOnlyRequest(parsedUrl, normalizedMethod, init, context)
  }
}

export function createTrackBGuardedFetch(params: {
  readonly supabaseUrl: string
  readonly scope: TrackBExecutionScope
  readonly fetchImpl: TrackBFetchFn
  readonly requestTimeoutMs: number
  readonly validationContext?: TrackBOutboundValidationContext
}): (
  url: string,
  init: Omit<TrackBHttpRequest, 'redirect' | 'signal'>,
) => Promise<{ readonly response: TrackBHttpResponse; readonly body: ParsedHttpBody }> {
  const resolvedScope = resolveTrackBExecutionScope(params.scope)
  if (resolvedScope === 'negative_security_only') {
    assertValidOwnerContext(params.validationContext)
  }
  return async (url, init) => {
    validateOutboundTrackBRequest(url, params.supabaseUrl, init, resolvedScope, params.validationContext)
    const res = await params.fetchImpl(url, {
      ...init,
      redirect: 'error',
      signal: AbortSignal.timeout(params.requestTimeoutMs),
    })
    const body = await readHttpBodySafe(res)
    return { response: res, body }
  }
}

function assertPayloadAvoidsDelights(payload: unknown, label: string): void {
  const serialized = JSON.stringify(payload).toLowerCase()
  for (const word of PROTECTED_MANUAL_STORE_NAMES) {
    if (serialized.includes(word)) {
      throw new Error(`SECURITY VIOLATION: ${label} targets protected store "${word}".`)
    }
  }
  if (serialized.includes(FORBIDDEN_LIVE_PROJECT_REF)) {
    throw new Error(`SECURITY VIOLATION: ${label} references live project ${FORBIDDEN_LIVE_PROJECT_REF}.`)
  }
}

export interface ParsedHttpBody {
  readonly json: unknown
  readonly jsonValid: boolean
  readonly rawText: string
}

async function readHttpBodySafe(res: TrackBHttpResponse): Promise<ParsedHttpBody> {
  const rawText = await res.text()
  if (rawText.trim() === '') {
    return { json: null, jsonValid: true, rawText }
  }
  try {
    return { json: JSON.parse(rawText), jsonValid: true, rawText }
  } catch {
    return { json: null, jsonValid: false, rawText }
  }
}

function extractPostgrestErrorFields(body: ParsedHttpBody): {
  readonly code: string | null
  readonly hint: string | null
  readonly message: string | null
} {
  if (!body.jsonValid || typeof body.json !== 'object' || body.json === null || Array.isArray(body.json)) {
    return { code: null, hint: null, message: body.rawText || null }
  }
  const obj = body.json as Record<string, unknown>
  return {
    code: typeof obj.code === 'string' && obj.code !== '' ? obj.code : null,
    hint: typeof obj.hint === 'string' && obj.hint !== '' ? obj.hint : null,
    message:
      typeof obj.message === 'string' && obj.message !== ''
        ? obj.message
        : typeof obj.error_description === 'string'
          ? obj.error_description
          : typeof obj.msg === 'string'
            ? obj.msg
            : null,
  }
}

export type MutatingProbeClassification =
  | {
      readonly outcome: 'rejected_confirmed'
      readonly httpStatus: number
      readonly code: string | null
      readonly hint: string | null
      readonly detail: string
    }
  | {
      readonly outcome: 'ambiguous'
      readonly httpStatus: number | null
      readonly code: string | null
      readonly hint: string | null
      readonly reason: string
    }
  | {
      readonly outcome: 'unexpected_mutation'
      readonly httpStatus: number
      readonly detail: string
    }

/**
 * Classifies an HTTP response from a negative/rejected direct REST write probe.
 * Timeouts, network errors, 5xx, 429/408, or unreadable 2xx bodies are classified
 * as 'ambiguous' so the caller persists manual review and never auto-retries.
 */
export function classifyNegativeRestWriteOutcome(params: {
  readonly errorThrown?: unknown
  readonly httpStatus: number | null
  readonly body?: ParsedHttpBody
  readonly allowZeroRowRlsEmptyArray?: boolean
  readonly extraSecrets?: readonly string[]
}): MutatingProbeClassification {
  const secrets = params.extraSecrets ?? []
  if (params.errorThrown !== undefined) {
    const raw = params.errorThrown instanceof Error ? params.errorThrown.message : String(params.errorThrown)
    return {
      outcome: 'ambiguous',
      httpStatus: null,
      code: null,
      hint: null,
      reason: redactSensitiveText(`Network or timeout failure during write probe: ${raw}`, secrets),
    }
  }

  const status = params.httpStatus ?? 0
  const body = params.body ?? { json: null, jsonValid: false, rawText: '' }
  const err = extractPostgrestErrorFields(body)

  if (status === 0 || status === 408 || status === 429 || status >= 500) {
    return {
      outcome: 'ambiguous',
      httpStatus: status,
      code: err.code,
      hint: err.hint,
      reason: redactSensitiveText(
        `Ambiguous HTTP ${status} response (${err.code ?? 'no code'}): ${err.message ?? 'gateway/server failure'}`,
        secrets,
      ),
    }
  }

  if (status >= 200 && status <= 299) {
    if (!body.jsonValid) {
      return {
        outcome: 'ambiguous',
        httpStatus: status,
        code: null,
        hint: null,
        reason: 'HTTP 2xx with unreadable non-JSON body during negative write probe.',
      }
    }
    if (params.allowZeroRowRlsEmptyArray && Array.isArray(body.json) && body.json.length === 0) {
      return {
        outcome: 'rejected_confirmed',
        httpStatus: status,
        code: null,
        hint: null,
        detail: `HTTP ${status} returned 0 modified rows (RLS hidden).`,
      }
    }
    return {
      outcome: 'unexpected_mutation',
      httpStatus: status,
      detail: `Unexpected HTTP ${status} success on disallowed write probe.`,
    }
  }

  return {
    outcome: 'rejected_confirmed',
    httpStatus: status,
    code: err.code,
    hint: err.hint,
    detail: redactSensitiveText(
      `Denied with HTTP ${status} (code=${err.code ?? 'none'}, hint=${err.hint ?? 'none'})`,
      secrets,
    ),
  }
}

/**
 * Classifies a negative record_sale RPC call through src/utils/saleErrors.ts.
 */
export function classifyNegativeRecordSaleViaFrontend(params: {
  readonly errorThrown?: unknown
  readonly httpStatus: number | null
  readonly body?: ParsedHttpBody
}): RecordSaleOutcome {
  if (params.errorThrown !== undefined) {
    const thrownClassification = classifyRecordSaleResponse({ status: 0, error: params.errorThrown })
    return thrownClassification
  }
  const status = params.httpStatus ?? 0
  const body = params.body ?? { json: null, jsonValid: false, rawText: '' }
  if (status >= 200 && status <= 299) {
    if (!body.jsonValid) {
      return classifyRecordSaleResponse({ status, data: null, error: { message: 'Unreadable 2xx body' } })
    }
    return classifyRecordSaleResponse({ status, data: body.json, error: null })
  }
  const errObj =
    body.jsonValid && typeof body.json === 'object' && body.json !== null
      ? body.json
      : { message: body.rawText || `HTTP ${status}` }
  return classifyRecordSaleResponse({ status, data: null, error: errObj })
}

export class TrackBHarnessError extends Error {
  readonly ambiguous: boolean
  constructor(message: string, ambiguous = false) {
    super(message)
    this.name = 'TrackBHarnessError'
    this.ambiguous = ambiguous
  }
}

function defaultFetchImpl(url: string, init: TrackBHttpRequest): Promise<TrackBHttpResponse> {
  return fetch(url, init).then((res) => ({
    ok: res.ok,
    status: res.status,
    text: () => res.text(),
  }))
}

/**
 * Executes zero-intentional-write Stage 9 Phase 7 Track B scenarios against
 * https://wpqhaudrhvbulfejmvkk.supabase.co ONLY.
 */
export async function runPhase7TrackBReadOnly(
  deps: TrackBRunnerDeps = {},
): Promise<TrackBReadOnlyReport> {
  if (
    'preAuthenticatedTokens' in (deps as Record<string, unknown>) ||
    'readPreAuthenticatedTokens' in (deps as Record<string, unknown>)
  ) {
    throw new Error(
      'Manual or pre-authenticated token injection is forbidden; Track B authenticates strictly from the verified external credential cache.',
    )
  }
  if ('scope' in deps && deps.scope === undefined) {
    throw new Error(
      'Missing Track B execution scope: expected "auth_and_get_only", "negative_security_only", or "full_zero_write".',
    )
  }
  const scope = resolveTrackBExecutionScope(deps.scope)
  const envFilePath = deps.envFilePath ?? DEFAULT_STAGE9_ENV_FILE
  const runtimeDir = deps.runtimeDir ?? DEFAULT_EXTERNAL_CACHE_DIR
  const registryDir = deps.registryDir ?? DEFAULT_TRACK_B_REGISTRY_DIR
  const requestTimeoutMs = deps.requestTimeoutMs ?? DEFAULT_TRACK_B_HTTP_TIMEOUT_MS
  const now = deps.now ?? (() => new Date().toISOString())
  const fetchImpl = deps.fetchImpl ?? defaultFetchImpl

  if (resolve(registryDir) === resolve(DEFAULT_TRACK_A_REGISTRY_DIR)) {
    throw new Error('Track B registryDir MUST be separate from Track A registryDir.')
  }

  const pgEnv = loadIsolatedStage9PostgrestEnv(envFilePath)
  const credCache = readVerifiedCredentialCacheReadOnly(runtimeDir)
  const secretsToRedact: string[] = [
    pgEnv.anonKey,
    credCache.accounts.u7a.password,
    credCache.accounts.u7b.password,
    credCache.accounts.u7i.password,
  ]

  const u7aOwnerId = credCache.accounts.u7a.userId
  const u7bOwnerId = credCache.accounts.u7b.userId
  if (!u7aOwnerId || !u7bOwnerId) {
    throw new Error('Track B credential cache missing u7a/u7b owner userId.')
  }
  const ownerValidationContext: TrackBOutboundValidationContext = {
    ownerByBusinessId: {
      [TRACK_A_BUSINESS_A_ID]: u7aOwnerId,
      [TRACK_A_BUSINESS_B_ID]: u7bOwnerId,
    },
  }
  const guardedFetch = createTrackBGuardedFetch({
    supabaseUrl: pgEnv.supabaseUrl,
    scope,
    fetchImpl,
    requestTimeoutMs,
    validationContext: ownerValidationContext,
  })
  const sendGuardedHttp = guardedFetch

  const registry = new Phase7RunRegistry(registryDir)
  let runId: string
  let startedAt = ''
  let claimedRun: ClaimedRunHandle | null = null
  const workerId = 'trackb-readonly-coordinator'
  const workerIdempotencyKey = trackBKey(1)
  let workersState: Record<string, WorkerExecutionRecord> = {}
  const ambiguousCommits: Record<string, AmbiguousCommitRecord> = {}
  let mutatingProbeDispatched = false

  const persistRun = (status: Phase7RunState['status'], detail: string, finishedAt: string | null) => {
    if (claimedRun === null) {
      throw new Error('Cannot update Track B registry state before claiming an exclusive runId.')
    }
    workersState[workerId] = {
      ...workersState[workerId],
      status: status === 'needs_manual_review' ? 'ambiguous' : status === 'completed' ? 'succeeded' : status === 'failed' ? 'failed' : 'running',
      dispatched: mutatingProbeDispatched,
      cleanedUp: true,
      finishedAt,
      detail: redactSensitiveText(detail, secretsToRedact),
    }
    claimedRun.updateState({
      runId: claimedRun.runId,
      track: 'track_b_postgrest',
      targetRef: ISOLATED_PROJECT_REF,
      status,
      startedAt,
      finishedAt,
      workers: workersState,
      ambiguousCommits,
    })
  }

  const recordAmbiguityAndStop = (
    key: string,
    businessId: string,
    probeName: string,
    payloadForHash: unknown,
    reason: string,
  ): never => {
    const normalizedKey = key.toLowerCase()
    const safeReason = redactSensitiveText(`${probeName}: ${reason}`, secretsToRedact)
    ambiguousCommits[normalizedKey] = {
      idempotencyKey: normalizedKey,
      businessId,
      workerId,
      payloadHash: computeHash(payloadForHash),
      recordedAt: now(),
      reason: safeReason,
      resolutionStatus: 'pending_manual_review',
      verifiedSaleId: null,
      reviewerNote: null,
    }
    persistRun('needs_manual_review', safeReason, now())
    throw new TrackBHarnessError(`Track B halted for manual review (${probeName}): ${safeReason}`, true)
  }

  const probes: CapturedProbeObservation[] = []
  const describeBaselineDrift = (
    label: string,
    before: BusinessReadOnlyBaseline,
    after: BusinessReadOnlyBaseline,
  ): string | null => {
    const diffs: string[] = []
    if (before.salesCount !== after.salesCount) diffs.push(`sales=${before.salesCount}->${after.salesCount}`)
    if (before.maxInvoiceSeq !== after.maxInvoiceSeq) diffs.push(`maxInvoiceSeq=${before.maxInvoiceSeq}->${after.maxInvoiceSeq}`)
    if (before.saleItemsCount !== after.saleItemsCount) diffs.push(`saleItems=${before.saleItemsCount}->${after.saleItemsCount}`)
    if (before.movementsCount !== after.movementsCount) diffs.push(`movements=${before.movementsCount}->${after.movementsCount}`)
    const allProductIds = new Set([...Object.keys(before.stockByProductId), ...Object.keys(after.stockByProductId)])
    for (const productId of [...allProductIds].sort()) {
      const bStock = before.stockByProductId[productId] ?? 'missing'
      const aStock = after.stockByProductId[productId] ?? 'missing'
      if (bStock !== aStock) diffs.push(`stock[${productId}]=${bStock}->${aStock}`)
    }
    return diffs.length > 0 ? `${label}(${diffs.join(', ')})` : null
  }
  const assertBaselineUnchanged = (
    beforeB7A: BusinessReadOnlyBaseline,
    afterB7A: BusinessReadOnlyBaseline,
    beforeB7B: BusinessReadOnlyBaseline,
    afterB7B: BusinessReadOnlyBaseline,
  ): void => {
    const b7aDrift = describeBaselineDrift('B7A', beforeB7A, afterB7A)
    const b7bDrift = describeBaselineDrift('B7B', beforeB7B, afterB7B)
    if (b7aDrift !== null || b7bDrift !== null) {
      const driftSummary = [b7aDrift, b7bDrift].filter((d): d is string => d !== null).join('; ')
      if (b7aDrift !== null && b7bDrift !== null) {
        const b7bKey = trackBKey(302)
        ambiguousCommits[b7bKey] = {
          idempotencyKey: b7bKey,
          businessId: TRACK_A_BUSINESS_B_ID,
          workerId,
          payloadHash: computeHash({ check: 'post_probe_baseline_diff', businessId: TRACK_A_BUSINESS_B_ID, before: beforeB7B, after: afterB7B }),
          recordedAt: now(),
          reason: redactSensitiveText(`post_probe_baseline_diff: B7A or B7B baseline changed (${b7bDrift}).`, secretsToRedact),
          resolutionStatus: 'pending_manual_review',
          verifiedSaleId: null,
          reviewerNote: null,
        }
      }
      const primaryKey = b7aDrift !== null ? trackBKey(301) : trackBKey(302)
      const primaryBusinessId = b7aDrift !== null ? TRACK_A_BUSINESS_A_ID : TRACK_A_BUSINESS_B_ID
      const primaryPayload =
        b7aDrift !== null
          ? { check: 'post_probe_baseline_diff', businessId: TRACK_A_BUSINESS_A_ID, before: beforeB7A, after: afterB7A }
          : { check: 'post_probe_baseline_diff', businessId: TRACK_A_BUSINESS_B_ID, before: beforeB7B, after: afterB7B }
      recordAmbiguityAndStop(
        primaryKey,
        primaryBusinessId,
        'post_probe_baseline_diff',
        primaryPayload,
        `B7A or B7B baseline changed after negative probes: ${driftSummary}.`,
      )
    }
  }

  try {
    const initLock = registry.acquireInitializationLock()
    try {
      if (deps.runId !== undefined) {
        readAndValidateTrackBRegistryStates(registryDir)
        runId = deps.runId
      } else {
        runId = allocateNextTrackBSequentialRunId(registryDir, scope)
      }
      const dummySpec = {
        workerId,
        businessId: TRACK_A_BUSINESS_A_ID,
        businessName: 'Phase 7 Store A',
        idempotencyKey: workerIdempotencyKey,
        payloadHash: computeHash({ runId, track: 'track_b_postgrest', scope }),
      }
      const gate = registry.canStartRun({
        runId,
        track: 'track_b_postgrest',
        targetRef: ISOLATED_PROJECT_REF,
        maxConcurrency: 1,
        workerTimeoutMs: 15_000,
        workers: [dummySpec],
      })
      if (!gate.ok) {
        throw new Error(`Refusing Track B run: ${gate.reasons.join(' ')}`)
      }
      startedAt = now()
      workersState = {
        [workerId]: {
          workerId,
          businessId: TRACK_A_BUSINESS_A_ID,
          idempotencyKey: workerIdempotencyKey,
          status: 'running',
          dispatched: false,
          cleanedUp: true,
          reconciledByManualReview: false,
          startedAt,
          finishedAt: null,
          lateSettledAt: null,
          detail: redactSensitiveText(`Initialized Track B verification (${scope})`, secretsToRedact),
        },
      }
      claimedRun = registry.claimInitialRunState({
        runId,
        track: 'track_b_postgrest',
        targetRef: ISOLATED_PROJECT_REF,
        status: 'running',
        startedAt,
        finishedAt: null,
        workers: workersState,
        ambiguousCommits,
      })
    } finally {
      initLock.release()
    }
    const tokens = {} as Record<Phase7AccountAlias, string>

    const validateAndBindUserJwt = (
      alias: Phase7AccountAlias,
      jwt: string,
      expectedUserId: string | null,
      expectedEmail: string,
      requireExp: boolean,
    ): string => {
      secretsToRedact.push(jwt)
      assertNotServiceRoleCredential(jwt, `${alias} JWT`)
      const claims = decodeJwtClaimsUnsafe(jwt)
      if (claims.iss !== `${EXPECTED_POSTGREST_ORIGIN}/auth/v1`) {
        throw new Error(`unexpected JWT iss claim for ${alias}: ${String(claims.iss)}`)
      }
      if (!expectedUserId || typeof claims.sub !== 'string' || claims.sub.toLowerCase() !== expectedUserId.toLowerCase()) {
        throw new Error(`JWT sub mismatch for ${alias}.`)
      }
      if (claims.role !== 'authenticated') {
        throw new Error(`expected JWT role=authenticated for ${alias}, got ${String(claims.role)}.`)
      }
      if (
        claims.email !== undefined &&
        (typeof claims.email !== 'string' || claims.email.toLowerCase() !== expectedEmail.toLowerCase())
      ) {
        throw new Error(`JWT email mismatch for ${alias}.`)
      }
      if (requireExp) {
        if (typeof claims.exp !== 'number' || !Number.isFinite(claims.exp) || claims.exp <= 0) {
          throw new Error(`Authenticated JWT for ${alias} must include a valid finite numeric exp claim.`)
        }
      } else if (claims.exp !== undefined && (typeof claims.exp !== 'number' || !Number.isFinite(claims.exp) || claims.exp <= 0)) {
        throw new Error(`Invalid exp claim in JWT for ${alias}.`)
      }
      if (typeof claims.exp === 'number' && claims.exp * 1000 <= Date.now()) {
        throw new Error(`Authenticated JWT for ${alias} is expired.`)
      }
      return jwt
    }

    // ---- Sign in U7A, U7B, U7I via Auth password grant from verified cache ----
    for (const spec of PHASE7_ACCOUNT_SPECS) {
      const acct = credCache.accounts[spec.alias]
      const { response, body } = await guardedFetch(`${pgEnv.supabaseUrl}/auth/v1/token?grant_type=password`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: pgEnv.anonKey,
        },
        body: JSON.stringify({ email: acct.email, password: acct.password }),
      })

      const maybeObj =
        body.jsonValid && typeof body.json === 'object' && body.json !== null && !Array.isArray(body.json)
          ? (body.json as Record<string, unknown>)
          : null
      if (maybeObj !== null) {
        if (typeof maybeObj.access_token === 'string' && maybeObj.access_token.trim() !== '') {
          secretsToRedact.push(maybeObj.access_token.trim())
        }
        if (typeof maybeObj.refresh_token === 'string' && maybeObj.refresh_token.trim() !== '') {
          secretsToRedact.push(maybeObj.refresh_token.trim())
        }
      }

      if (!response.ok) {
        const errInfo = extractPostgrestErrorFields(body)
        throw new Error(
          redactSensitiveText(
            `P7B-01a Auth failed for ${spec.alias} with HTTP ${response.status}: ${errInfo.message ?? 'unknown'}`,
            secretsToRedact,
          ),
        )
      }
      if (maybeObj === null) {
        throw new Error(`Malformed Auth JSON response for ${spec.alias}.`)
      }
      if (
        maybeObj.token_type !== undefined &&
        (typeof maybeObj.token_type !== 'string' || maybeObj.token_type.toLowerCase() !== 'bearer')
      ) {
        throw new Error(`Unexpected Auth token_type for ${spec.alias}.`)
      }
      if (maybeObj.user !== undefined) {
        if (typeof maybeObj.user !== 'object' || maybeObj.user === null || Array.isArray(maybeObj.user)) {
          throw new Error(`Malformed Auth user payload for ${spec.alias}.`)
        }
        const userObj = maybeObj.user as Record<string, unknown>
        if (
          userObj.id !== undefined &&
          (typeof userObj.id !== 'string' || !acct.userId || userObj.id.toLowerCase() !== acct.userId.toLowerCase())
        ) {
          throw new Error(`Auth response user.id mismatch for ${spec.alias}.`)
        }
        if (
          userObj.email !== undefined &&
          (typeof userObj.email !== 'string' || userObj.email.toLowerCase() !== acct.email.toLowerCase())
        ) {
          throw new Error(`Auth response user.email mismatch for ${spec.alias}.`)
        }
      }

      const accessToken = typeof maybeObj.access_token === 'string' ? maybeObj.access_token.trim() : ''
      if (accessToken === '') {
        throw new Error(`P7B-01a Auth response missing access_token for ${spec.alias}.`)
      }

      tokens[spec.alias] = validateAndBindUserJwt(
        spec.alias,
        accessToken,
        acct.userId,
        acct.email,
        scope === 'negative_security_only',
      )
      if (scope !== 'negative_security_only') {
        probes.push({
          caseId: 'P7B-01a',
          checkName: `auth_sign_in_${spec.alias}`,
          httpStatus: response.status,
          code: null,
          hint: null,
          outcome: 'passed',
          detail: `Authenticated ${spec.alias} (claims verified; token redacted)`,
        })
      }
    }

    let validHeaderPayload = ''
    if (scope !== 'negative_security_only') {
      // ---- P7B-01b: Missing, malformed & tampered JWT rejection (GET) ----
      validHeaderPayload = tokens.u7a.split('.').slice(0, 2).join('.')
      const badAuthCases: readonly { readonly name: string; readonly bearer: string | null }[] = [
        { name: 'missing_jwt_anon_only', bearer: null },
        { name: 'malformed_jwt', bearer: 'not-a-valid-jwt' },
        { name: 'tampered_signature_jwt', bearer: `${validHeaderPayload}.tamperedSignature000` },
      ]
      for (const bad of badAuthCases) {
        const headers: Record<string, string> = { apikey: pgEnv.anonKey }
        if (bad.bearer !== null) headers.Authorization = `Bearer ${bad.bearer}`
        const { response, body } = await guardedFetch(`${pgEnv.supabaseUrl}/rest/v1/sales?select=id&limit=1`, {
          method: 'GET',
          headers,
        })
        const errFields = extractPostgrestErrorFields(body)
        if (response.ok) {
          throw new Error(`P7B-01b ${bad.name} unexpectedly succeeded with HTTP ${response.status}.`)
        }
        probes.push({
          caseId: 'P7B-01b',
          checkName: bad.name,
          httpStatus: response.status,
          code: errFields.code,
          hint: errFields.hint,
          outcome: 'passed',
          detail: redactSensitiveText(`Rejected HTTP ${response.status} (code=${errFields.code ?? 'none'})`, secretsToRedact),
        })
      }
    }

    // Helper for P7B-01b and P7B-04 rejected record_sale RPC probes (shared ambiguity gate)
    const runRejectedRecordSaleRpc = async (spec: {
      readonly caseId: 'P7B-01b' | 'P7B-04'
      readonly name: string
      readonly keySeq: number
      readonly token: string | null
      readonly expectedReasons: readonly string[]
      readonly payload: {
        readonly p_business_id: string
        readonly p_payment_method: 'cash' | 'upi' | 'card' | 'credit'
        readonly p_items: readonly { readonly product_id: string; readonly quantity: string }[]
        readonly p_customer_name: string | null
        readonly p_customer_phone: string | null
        readonly p_note: string | null
      }
    }) => {
      const idempotencyKey = trackBKey(spec.keySeq)
      const fullPayload = { ...spec.payload, p_idempotency_key: idempotencyKey }
      const headers: Record<string, string> = {
        apikey: pgEnv.anonKey,
        'Content-Type': 'application/json',
      }
      if (spec.token !== null) headers.Authorization = `Bearer ${spec.token}`

      const rpcUrl = `${pgEnv.supabaseUrl}/rest/v1/rpc/record_sale`
      const rpcInit: Omit<TrackBHttpRequest, 'redirect' | 'signal'> = {
        method: 'POST',
        headers,
        body: JSON.stringify(fullPayload),
      }
      validateOutboundTrackBRequest(rpcUrl, pgEnv.supabaseUrl, rpcInit, scope, ownerValidationContext)

      mutatingProbeDispatched = true
      let outcome: RecordSaleOutcome
      let httpStatus: number | null = null
      try {
        const { response, body } = await sendGuardedHttp(rpcUrl, rpcInit)
        httpStatus = response.status
        outcome = classifyNegativeRecordSaleViaFrontend({ httpStatus: response.status, body })
      } catch (err) {
        outcome = classifyNegativeRecordSaleViaFrontend({ errorThrown: err, httpStatus: null })
      }

      if (outcome.kind === 'success') {
        return recordAmbiguityAndStop(
          idempotencyKey,
          spec.payload.p_business_id,
          spec.name,
          { endpoint: '/rest/v1/rpc/record_sale', payload: fullPayload },
          `${spec.caseId} ${spec.name} unexpectedly committed a sale via POST /rest/v1/rpc/record_sale (http=${httpStatus ?? 'unknown'}, saleId=${outcome.result.saleId}, invoice=${outcome.result.invoiceNumber}, seq=${outcome.result.invoiceSeq}, paymentStatus=${outcome.result.paymentStatus}).`,
        )
      }
      const err = outcome.error
      if (
        err.kind === 'no_response' ||
        err.kind === 'unexpected_response' ||
        err.nextStep === 'retry_same_key'
      ) {
        return recordAmbiguityAndStop(idempotencyKey, spec.payload.p_business_id, spec.name, fullPayload, err.message)
      }
      if (!spec.expectedReasons.includes(err.reason)) {
        throw new Error(
          `${spec.caseId} ${spec.name} expected reason in [${spec.expectedReasons.join(', ')}], got "${err.reason}" (sqlstate=${err.sqlstate}, hint=${err.hint}, http=${httpStatus}).`,
        )
      }
      probes.push({
        caseId: spec.caseId,
        checkName: spec.name,
        httpStatus,
        code: err.sqlstate ?? err.diagnostics.code,
        hint: err.hint,
        outcome: 'passed',
        detail: `Classified cleanly as reason="${err.reason}"`,
      })
    }

    if (scope === 'full_zero_write') {
      await runRejectedRecordSaleRpc({
        caseId: 'P7B-01b',
        name: 'rpc_malformed_jwt_rejected',
        keySeq: 20,
        token: 'not-a-valid-jwt',
        expectedReasons: ['session_invalid'],
        payload: {
          p_business_id: TRACK_A_BUSINESS_A_ID,
          p_payment_method: 'cash',
          p_items: [{ product_id: PRODUCT_BY_ALIAS.P7A_BULK.id, quantity: '1.000' }],
          p_customer_name: null,
          p_customer_phone: null,
          p_note: `phase7|run=${runId}|case=P7B-01b-malformed-rpc`,
        },
      })
      await runRejectedRecordSaleRpc({
        caseId: 'P7B-01b',
        name: 'rpc_tampered_signature_jwt_rejected',
        keySeq: 21,
        token: `${validHeaderPayload}.tamperedSignature000`,
        expectedReasons: ['session_invalid'],
        payload: {
          p_business_id: TRACK_A_BUSINESS_A_ID,
          p_payment_method: 'cash',
          p_items: [{ product_id: PRODUCT_BY_ALIAS.P7A_BULK.id, quantity: '1.000' }],
          p_customer_name: null,
          p_customer_phone: null,
          p_note: `phase7|run=${runId}|case=P7B-01b-tampered-rpc`,
        },
      })
    }

    let baselineB7A: BusinessReadOnlyBaseline | null = null
    let baselineB7B: BusinessReadOnlyBaseline | null = null

    const MAX_REST_GET_ROWS = 500
    const restGet = async (
      token: string,
      pathAndQuery: string,
      maxRows = MAX_REST_GET_ROWS,
    ): Promise<readonly Record<string, unknown>[]> => {
      const separator = pathAndQuery.includes('?') ? '&' : '?'
      const boundedPath = pathAndQuery.includes('limit=')
        ? pathAndQuery
        : `${pathAndQuery}${separator}limit=${maxRows + 1}`
      const { response, body } = await guardedFetch(`${pgEnv.supabaseUrl}${boundedPath}`, {
        method: 'GET',
        headers: {
          apikey: pgEnv.anonKey,
          Authorization: `Bearer ${token}`,
        },
      })
      if (!response.ok || !body.jsonValid || !Array.isArray(body.json)) {
        const errFields = extractPostgrestErrorFields(body)
        throw new Error(`GET ${pathAndQuery} failed (HTTP ${response.status}, ${errFields.code ?? 'no code'}).`)
      }
      if (body.json.length > maxRows) {
        throw new Error(`GET ${pathAndQuery} exceeded expected row cap (${maxRows}); refusing truncated read.`)
      }
      return body.json as readonly Record<string, unknown>[]
    }

    const captureBaseline = async (token: string, businessId: string): Promise<BusinessReadOnlyBaseline> => {
      const salesRows = await restGet(
        token,
        `/rest/v1/sales?select=id,invoice_seq,business_id&business_id=eq.${businessId}&order=invoice_seq.desc`,
      )
      const productRows = await restGet(
        token,
        `/rest/v1/products?select=id,current_stock,business_id&business_id=eq.${businessId}&order=id.asc`,
      )
      const saleItemRows = await restGet(
        token,
        `/rest/v1/sale_items?select=id&business_id=eq.${businessId}`,
      )
      const movementRows = await restGet(
        token,
        `/rest/v1/inventory_movements?select=id&business_id=eq.${businessId}`,
      )
      const stockMap: Record<string, string> = {}
      for (const p of productRows) {
        if (typeof p.id === 'string') {
          stockMap[p.id.toLowerCase()] = String(p.current_stock ?? '')
        }
      }
      const maxInvoiceSeq = salesRows.reduce((max, s) => {
        const seq = typeof s.invoice_seq === 'number' ? s.invoice_seq : 0
        return Math.max(max, seq)
      }, 0)
      return {
        businessId,
        salesCount: salesRows.length,
        maxInvoiceSeq,
        saleItemsCount: saleItemRows.length,
        movementsCount: movementRows.length,
        stockByProductId: stockMap,
      }
    }

    if (scope !== 'negative_security_only') {
      // ---- P7B-02: Authenticated SELECT & RLS isolation + pre-write baseline capture ----

      const tenantCrossTables = [
        'products',
        'v_products_with_aging',
        'sales',
        'sale_items',
        'inventory_movements',
      ] as const

      const u7aBiz = await restGet(tokens.u7a, '/rest/v1/businesses?select=id,store_name')
      const u7aDelights = await restGet(tokens.u7a, '/rest/v1/businesses?select=id&store_name=ilike.*delights*')
      if (u7aBiz.length !== 1 || String(u7aBiz[0].id).toLowerCase() !== TRACK_A_BUSINESS_A_ID || u7aDelights.length !== 0) {
        throw new Error('P7B-02 U7A own/delights RLS assertion failed.')
      }
      for (const tbl of tenantCrossTables) {
        const crossRows = await restGet(tokens.u7a, `/rest/v1/${tbl}?select=id&business_id=eq.${TRACK_A_BUSINESS_B_ID}`)
        if (crossRows.length !== 0) {
          throw new Error(`P7B-02 U7A cross-tenant isolation failed on ${tbl}: saw ${crossRows.length} B7B row(s).`)
        }
      }

      const u7bBiz = await restGet(tokens.u7b, '/rest/v1/businesses?select=id,store_name')
      const u7bDelights = await restGet(tokens.u7b, '/rest/v1/businesses?select=id&store_name=ilike.*delights*')
      if (u7bBiz.length !== 1 || String(u7bBiz[0].id).toLowerCase() !== TRACK_A_BUSINESS_B_ID || u7bDelights.length !== 0) {
        throw new Error('P7B-02 U7B own/delights RLS assertion failed.')
      }
      for (const tbl of tenantCrossTables) {
        const crossRows = await restGet(tokens.u7b, `/rest/v1/${tbl}?select=id&business_id=eq.${TRACK_A_BUSINESS_A_ID}`)
        if (crossRows.length !== 0) {
          throw new Error(`P7B-02 U7B cross-tenant isolation failed on ${tbl}: saw ${crossRows.length} B7A row(s).`)
        }
      }

      for (const relPath of [
        '/rest/v1/businesses?select=id',
        '/rest/v1/products?select=id',
        '/rest/v1/v_products_with_aging?select=id',
        '/rest/v1/sales?select=id',
        '/rest/v1/sale_items?select=id',
        '/rest/v1/inventory_movements?select=id',
      ]) {
        const investorRows = await restGet(tokens.u7i, relPath)
        if (investorRows.length !== 0) {
          throw new Error(`P7B-02 U7I investor saw ${investorRows.length} row(s) in ${relPath}.`)
        }
      }

      baselineB7A = await captureBaseline(tokens.u7a, TRACK_A_BUSINESS_A_ID)
      baselineB7B = await captureBaseline(tokens.u7b, TRACK_A_BUSINESS_B_ID)
      if (
        baselineB7A.salesCount !== 15 ||
        Object.keys(baselineB7A.stockByProductId).length !== 6 ||
        baselineB7A.saleItemsCount !== 16 ||
        baselineB7A.movementsCount !== 22
      ) {
        throw new Error(
          `P7B-02 B7A unexpected baseline counts (sales=${baselineB7A.salesCount}/15, products=${Object.keys(baselineB7A.stockByProductId).length}/6, items=${baselineB7A.saleItemsCount}/16, mov=${baselineB7A.movementsCount}/22).`,
        )
      }
      if (
        baselineB7B.salesCount !== 2 ||
        Object.keys(baselineB7B.stockByProductId).length !== 1 ||
        baselineB7B.saleItemsCount !== 2 ||
        baselineB7B.movementsCount !== 3
      ) {
        throw new Error(
          `P7B-02 B7B unexpected baseline counts (sales=${baselineB7B.salesCount}/2, products=${Object.keys(baselineB7B.stockByProductId).length}/1, items=${baselineB7B.saleItemsCount}/2, mov=${baselineB7B.movementsCount}/3).`,
        )
      }

      probes.push({
        caseId: 'P7B-02',
        checkName: 'rls_select_isolation_u7a_u7b_u7i',
        httpStatus: 200,
        code: null,
        hint: null,
        outcome: 'passed',
        detail: `Verified isolation & Track A baseline (B7A sales=15/products=6/items=16/mov=22, B7B sales=2/products=1/items=2/mov=3, U7I=0, delights hidden=true)`,
      })

      if (scope === 'auth_and_get_only') {
        persistRun('completed', `Completed ${probes.length} Auth + GET-only Track B checks cleanly`, now())
        return {
          ok: true,
          mode: 'track_b_auth_and_get_only',
          scope: 'auth_and_get_only',
          runId,
          projectRef: ISOLATED_PROJECT_REF,
          authOrigin: `${EXPECTED_POSTGREST_ORIGIN}/auth/v1`,
          passedCases: ['P7B-01a', 'P7B-01b-get', 'P7B-02'],
          accountsVerified: ['u7a', 'u7b', 'u7i'],
          baselineUnchangedVerified: true,
          getIsolationSkipped: false,
          writeProbesSkipped: true,
          probes,
        }
      }
    }

    // ---- P7B-03: Rejected direct REST writes on protected tables & columns ----
    const runRejectedRestWrite = async (spec: {
      readonly name: string
      readonly keySeq: number
      readonly businessId: string
      readonly token: string | null
      readonly method: 'POST' | 'PATCH' | 'DELETE'
      readonly path: string
      readonly body?: Record<string, unknown>
      readonly allowZeroRowRlsEmptyArray?: boolean
    }) => {
      const key = trackBKey(spec.keySeq)
      const headers: Record<string, string> = {
        apikey: pgEnv.anonKey,
        'Content-Type': 'application/json',
        Prefer: 'return=representation',
      }
      if (spec.token !== null) headers.Authorization = `Bearer ${spec.token}`
      const serializedBody = spec.body !== undefined ? JSON.stringify(spec.body) : undefined

      const restWriteUrl = `${pgEnv.supabaseUrl}${spec.path}`
      const restWriteInit: Omit<TrackBHttpRequest, 'redirect' | 'signal'> = {
        method: spec.method,
        headers,
        body: serializedBody,
      }
      validateOutboundTrackBRequest(restWriteUrl, pgEnv.supabaseUrl, restWriteInit, scope, ownerValidationContext)

      mutatingProbeDispatched = true
      let result: MutatingProbeClassification
      try {
        const { response, body } = await sendGuardedHttp(restWriteUrl, restWriteInit)
        result = classifyNegativeRestWriteOutcome({
          httpStatus: response.status,
          body,
          allowZeroRowRlsEmptyArray: spec.allowZeroRowRlsEmptyArray,
          extraSecrets: secretsToRedact,
        })
      } catch (err) {
        result = classifyNegativeRestWriteOutcome({
          errorThrown: err,
          httpStatus: null,
          extraSecrets: secretsToRedact,
        })
      }

      if (result.outcome === 'ambiguous') {
        return recordAmbiguityAndStop(key, spec.businessId, spec.name, { path: spec.path, body: spec.body }, result.reason)
      }
      if (result.outcome === 'unexpected_mutation') {
        return recordAmbiguityAndStop(
          key,
          spec.businessId,
          spec.name,
          { method: spec.method, path: spec.path, body: spec.body ?? null },
          `P7B-03 ${spec.name} unexpectedly succeeded on ${spec.method} ${spec.path} (${result.detail}).`,
        )
      }
      const confirmedResult = result
      probes.push({
        caseId: 'P7B-03',
        checkName: spec.name,
        httpStatus: confirmedResult.httpStatus,
        code: confirmedResult.code,
        hint: confirmedResult.hint,
        outcome: 'passed',
        detail: confirmedResult.detail,
      })
    }

    await runRejectedRestWrite({
      name: 'u7a_insert_sales_denied',
      keySeq: 101,
      businessId: TRACK_A_BUSINESS_A_ID,
      token: tokens.u7a,
      method: 'POST',
      path: '/rest/v1/sales',
      body: { business_id: TRACK_A_BUSINESS_A_ID, invoice_seq: 999, invoice_number: 'INV-000999' },
    })
    await runRejectedRestWrite({
      name: 'u7a_delete_sales_denied',
      keySeq: 102,
      businessId: TRACK_A_BUSINESS_A_ID,
      token: tokens.u7a,
      method: 'DELETE',
      path: `/rest/v1/sales?id=eq.${NONEXISTENT_PHASE7_SALE_ID}`,
    })
    await runRejectedRestWrite({
      name: 'u7a_insert_sale_items_denied',
      keySeq: 103,
      businessId: TRACK_A_BUSINESS_A_ID,
      token: tokens.u7a,
      method: 'POST',
      path: '/rest/v1/sale_items',
      body: { business_id: TRACK_A_BUSINESS_A_ID, line_number: 1 },
    })
    await runRejectedRestWrite({
      name: 'u7a_insert_inventory_movements_denied',
      keySeq: 104,
      businessId: TRACK_A_BUSINESS_A_ID,
      token: tokens.u7a,
      method: 'POST',
      path: '/rest/v1/inventory_movements',
      body: {
        business_id: TRACK_A_BUSINESS_A_ID,
        product_id: PRODUCT_BY_ALIAS.P7A_BULK.id,
        movement_type: 'restock',
        quantity_delta: 5,
      },
    })
    await runRejectedRestWrite({
      name: 'u7a_select_or_write_counters_denied',
      keySeq: 105,
      businessId: TRACK_A_BUSINESS_A_ID,
      token: tokens.u7a,
      method: 'POST',
      path: '/rest/v1/business_invoice_counters',
      body: { business_id: TRACK_A_BUSINESS_A_ID, last_invoice_seq: 999 },
    })
    await runRejectedRestWrite({
      name: 'u7a_patch_product_protected_stock_denied',
      keySeq: 106,
      businessId: TRACK_A_BUSINESS_A_ID,
      token: tokens.u7a,
      method: 'PATCH',
      path: `/rest/v1/products?id=eq.${PRODUCT_BY_ALIAS.P7A_BULK.id}&current_stock=eq.-1`,
      body: { current_stock: 999 },
    })
    await runRejectedRestWrite({
      name: 'u7a_patch_business_protected_archive_denied',
      keySeq: 107,
      businessId: TRACK_A_BUSINESS_A_ID,
      token: tokens.u7a,
      method: 'PATCH',
      path: `/rest/v1/businesses?id=eq.${TRACK_A_BUSINESS_A_ID}&is_active=eq.false`,
      body: { is_active: false },
    })
    await runRejectedRestWrite({
      name: 'u7b_cross_tenant_patch_p7a_product_zero_rows',
      keySeq: 108,
      businessId: TRACK_A_BUSINESS_A_ID,
      token: tokens.u7b,
      method: 'PATCH',
      path: `/rest/v1/products?id=eq.${PRODUCT_BY_ALIAS.P7A_BULK.id}&current_stock=eq.-1`,
      body: { current_stock: 999 },
      allowZeroRowRlsEmptyArray: true,
    })
    await runRejectedRestWrite({
      name: 'u7i_investor_insert_business_denied',
      keySeq: 109,
      businessId: TRACK_A_BUSINESS_A_ID,
      token: tokens.u7i,
      method: 'POST',
      path: '/rest/v1/businesses',
      body: {
        store_name: 'Investor Unauthorized Store',
        legal_name: 'Investor Unauthorized Legal',
        owner_name: 'Phase 7 Investor',
        business_category: 'fmcg_kirana',
        city: 'Testville',
        state: 'Teststate',
      },
    })

    // ---- P7B-04: Rejected unauthorized & invalid RPC calls ----
    await runRejectedRecordSaleRpc({
      caseId: 'P7B-04',
      name: 'record_sale_anon_rejected',
      keySeq: 201,
      token: null,
      expectedReasons: ['session_invalid', 'access_denied'],
      payload: {
        p_business_id: TRACK_A_BUSINESS_A_ID,
        p_payment_method: 'cash',
        p_items: [{ product_id: PRODUCT_BY_ALIAS.P7A_BULK.id, quantity: '1.000' }],
        p_customer_name: null,
        p_customer_phone: null,
        p_note: `phase7|run=${runId}|case=P7B-04-anon`,
      },
    })
    await runRejectedRecordSaleRpc({
      caseId: 'P7B-04',
      name: 'record_sale_investor_u7i_denied',
      keySeq: 202,
      token: tokens.u7i,
      expectedReasons: ['access_denied'],
      payload: {
        p_business_id: TRACK_A_BUSINESS_A_ID,
        p_payment_method: 'cash',
        p_items: [{ product_id: PRODUCT_BY_ALIAS.P7A_BULK.id, quantity: '1.000' }],
        p_customer_name: null,
        p_customer_phone: null,
        p_note: `phase7|run=${runId}|case=P7B-04-u7i`,
      },
    })
    await runRejectedRecordSaleRpc({
      caseId: 'P7B-04',
      name: 'record_sale_cross_business_u7b_on_b7a_denied',
      keySeq: 203,
      token: tokens.u7b,
      expectedReasons: ['access_denied'],
      payload: {
        p_business_id: TRACK_A_BUSINESS_A_ID,
        p_payment_method: 'cash',
        p_items: [{ product_id: PRODUCT_BY_ALIAS.P7A_BULK.id, quantity: '1.000' }],
        p_customer_name: null,
        p_customer_phone: null,
        p_note: `phase7|run=${runId}|case=P7B-04-cross`,
      },
    })
    await runRejectedRecordSaleRpc({
      caseId: 'P7B-04',
      name: 'record_sale_inactive_product_rejected',
      keySeq: 204,
      token: tokens.u7a,
      expectedReasons: ['product_inactive'],
      payload: {
        p_business_id: TRACK_A_BUSINESS_A_ID,
        p_payment_method: 'cash',
        p_items: [{ product_id: PRODUCT_BY_ALIAS.P7A_INACTIVE.id, quantity: '1.000' }],
        p_customer_name: null,
        p_customer_phone: null,
        p_note: `phase7|run=${runId}|case=P7B-04-inactive`,
      },
    })
    await runRejectedRecordSaleRpc({
      caseId: 'P7B-04',
      name: 'record_sale_zero_stock_insufficient_rejected',
      keySeq: 205,
      token: tokens.u7a,
      expectedReasons: ['insufficient_stock'],
      payload: {
        p_business_id: TRACK_A_BUSINESS_A_ID,
        p_payment_method: 'cash',
        p_items: [{ product_id: PRODUCT_BY_ALIAS.P7A_ZERO.id, quantity: '1.000' }],
        p_customer_name: null,
        p_customer_phone: null,
        p_note: `phase7|run=${runId}|case=P7B-04-zero`,
      },
    })
    await runRejectedRecordSaleRpc({
      caseId: 'P7B-04',
      name: 'record_sale_credit_missing_customer_rejected',
      keySeq: 206,
      token: tokens.u7a,
      expectedReasons: ['payload_rejected'],
      payload: {
        p_business_id: TRACK_A_BUSINESS_A_ID,
        p_payment_method: 'credit',
        p_items: [{ product_id: PRODUCT_BY_ALIAS.P7A_BULK.id, quantity: '1.000' }],
        p_customer_name: null,
        p_customer_phone: null,
        p_note: `phase7|run=${runId}|case=P7B-04-khata`,
      },
    })

    // Rejected adjust_inventory_stock RPC calls (must fail without mutations)
    for (const adj of [
      {
        name: 'adjust_stock_u7i_investor_denied',
        keySeq: 210,
        businessId: TRACK_A_BUSINESS_A_ID,
        token: tokens.u7i,
        body: { p_product_id: PRODUCT_BY_ALIAS.P7A_BULK.id, p_quantity_delta: 1, p_movement_type: 'restock', p_note: 'u7i' },
      },
      {
        name: 'adjust_stock_u7b_cross_business_denied',
        keySeq: 211,
        businessId: TRACK_A_BUSINESS_A_ID,
        token: tokens.u7b,
        body: { p_product_id: PRODUCT_BY_ALIAS.P7A_BULK.id, p_quantity_delta: 1, p_movement_type: 'restock', p_note: 'u7b' },
      },
      {
        name: 'adjust_stock_u7a_negative_below_zero_rejected',
        keySeq: 212,
        businessId: TRACK_A_BUSINESS_A_ID,
        token: tokens.u7a,
        body: { p_product_id: PRODUCT_BY_ALIAS.P7A_ZERO.id, p_quantity_delta: -1, p_movement_type: 'shrinkage', p_note: 'below0' },
      },
    ]) {
      const key = trackBKey(adj.keySeq)
      const adjUrl = `${pgEnv.supabaseUrl}/rest/v1/rpc/adjust_inventory_stock`
      const adjInit: Omit<TrackBHttpRequest, 'redirect' | 'signal'> = {
        method: 'POST',
        headers: {
          apikey: pgEnv.anonKey,
          Authorization: `Bearer ${adj.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(adj.body),
      }
      validateOutboundTrackBRequest(adjUrl, pgEnv.supabaseUrl, adjInit, scope, ownerValidationContext)

      mutatingProbeDispatched = true
      let resOutcome: MutatingProbeClassification
      try {
        const { response, body } = await sendGuardedHttp(adjUrl, adjInit)
        resOutcome = classifyNegativeRestWriteOutcome({
          httpStatus: response.status,
          body,
          extraSecrets: secretsToRedact,
        })
      } catch (err) {
        resOutcome = classifyNegativeRestWriteOutcome({
          errorThrown: err,
          httpStatus: null,
          extraSecrets: secretsToRedact,
        })
      }
      if (resOutcome.outcome === 'ambiguous') {
        recordAmbiguityAndStop(key, adj.businessId, adj.name, adj.body, resOutcome.reason)
      }
      if (resOutcome.outcome === 'unexpected_mutation') {
        recordAmbiguityAndStop(
          key,
          adj.businessId,
          adj.name,
          { endpoint: '/rest/v1/rpc/adjust_inventory_stock', body: adj.body },
          `P7B-04 ${adj.name} unexpectedly succeeded on POST /rest/v1/rpc/adjust_inventory_stock (${resOutcome.detail}).`,
        )
      }
      if (resOutcome.outcome !== 'rejected_confirmed') {
        throw new Error(`P7B-04 ${adj.name} ended in unexpected outcome.`)
      }
      probes.push({
        caseId: 'P7B-04',
        checkName: adj.name,
        httpStatus: resOutcome.httpStatus,
        code: resOutcome.code,
        hint: resOutcome.hint,
        outcome: 'passed',
        detail: resOutcome.detail,
      })
    }

    if (scope === 'negative_security_only') {
      persistRun('completed', `Completed ${probes.length} P7B-03/P7B-04 negative-security Track B checks cleanly`, now())
      return {
        ok: true,
        mode: 'track_b_negative_security_only',
        scope: 'negative_security_only',
        runId,
        projectRef: ISOLATED_PROJECT_REF,
        authOrigin: `${EXPECTED_POSTGREST_ORIGIN}/auth/v1`,
        passedCases: ['P7B-03', 'P7B-04'],
        accountsVerified: ['u7a', 'u7b', 'u7i'],
        baselineUnchangedVerified: false,
        getIsolationSkipped: true,
        writeProbesSkipped: false,
        probes,
      }
    }

    // Verify B7A and B7B baseline unchanged after all negative probes in full_zero_write
    if (!baselineB7A || !baselineB7B) {
      throw new Error('Missing pre-probe B7A/B7B baseline snapshot.')
    }
    const afterB7A = await captureBaseline(tokens.u7a, TRACK_A_BUSINESS_A_ID)
    const afterB7B = await captureBaseline(tokens.u7b, TRACK_A_BUSINESS_B_ID)
    assertBaselineUnchanged(baselineB7A, afterB7A, baselineB7B, afterB7B)

    persistRun('completed', `Completed ${probes.length} zero-write Track B checks cleanly`, now())

    return {
      ok: true,
      mode: 'track_b_zero_write_verification',
      scope: 'full_zero_write',
      runId,
      projectRef: ISOLATED_PROJECT_REF,
      authOrigin: `${EXPECTED_POSTGREST_ORIGIN}/auth/v1`,
      passedCases: ['P7B-01a', 'P7B-01b', 'P7B-02', 'P7B-03', 'P7B-04'],
      accountsVerified: ['u7a', 'u7b', 'u7i'],
      baselineUnchangedVerified: true,
      getIsolationSkipped: false,
      writeProbesSkipped: false,
      probes,
    }
  } catch (err: unknown) {
    if (claimedRun !== null && !(err instanceof TrackBHarnessError && err.ambiguous)) {
      const safeMsg = redactSensitiveText(err instanceof Error ? err.message : String(err), secretsToRedact)
      if (Object.keys(ambiguousCommits).length === 0) {
        persistRun('failed', safeMsg, now())
      }
    }
    if (err instanceof Error) {
      const redacted = redactSensitiveText(err.message, secretsToRedact)
      if (redacted !== err.message) err.message = redacted
      throw err
    }
    return Promise.reject(new Error(redactSensitiveText(String(err), secretsToRedact)))
  }
}

export function runTrackBCli(
  argv: readonly string[] = process.argv,
  deps: Omit<TrackBRunnerDeps, 'scope'> = {},
): Promise<TrackBReadOnlyReport> {
  if ('scope' in (deps as Record<string, unknown>)) {
    throw new Error('Conflicting scope supplied programmatically to CLI runner.')
  }
  const parsed = parseTrackBCliArgs(argv)
  return runPhase7TrackBReadOnly({
    ...deps,
    scope: parsed.scope,
    runId: deps.runId,
  })
}

const isCliEntry =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href

if (isCliEntry) {
  Promise.resolve()
    .then(() => runTrackBCli(process.argv))
    .then((report) => {
      process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
    })
    .catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err)
      process.stderr.write(`STOP: ${redactSensitiveText(msg)}\n`)
      process.exitCode = 1
    })
}
