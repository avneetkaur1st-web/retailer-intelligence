// Fail-closed safety guards for Stage 9 Phase 7 isolated test harness.
//
// Target project ONLY: wpqhaudrhvbulfejmvkk (EXPECTED_SERVER_IDENTITY = 7719508020808222182).
// Forbidden project:   fsodvvnifhnnsdkblvhf (live production).
// Never reads .env.local or prints secrets, JWTs, API keys, or passwords.

import { lstatSync, readFileSync } from 'node:fs'
import { basename } from 'node:path'

export const ISOLATED_PROJECT_REF = 'wpqhaudrhvbulfejmvkk'
export const FORBIDDEN_LIVE_PROJECT_REF = 'fsodvvnifhnnsdkblvhf'
export const EXPECTED_SERVER_IDENTITY = '7719508020808222182'

export const PHASE3_NAMESPACE_PREFIX = '9a1e5000-'
export const PHASE7_NAMESPACE_PREFIX = '9a1e7'
export const PROTECTED_MANUAL_STORE_NAMES = ['delights'] as const

export const DIRECT_POSTGRES_HOST = `db.${ISOLATED_PROJECT_REF}.supabase.co`
export const EXPECTED_POOLER_USER = `postgres.${ISOLATED_PROJECT_REF}`
export const EXPECTED_POSTGREST_ORIGIN = `https://${ISOLATED_PROJECT_REF}.supabase.co`

const POOLER_HOST_RE = /^aws-[0-9]+-[a-z0-9-]+\.pooler\.supabase\.com$/
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const JWT_RE = /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}/g
const SUPABASE_KEY_RE = /\bsb_(?:publishable|secret)_[A-Za-z0-9_-]+\b/g
const LEGACY_TOKEN_RE = /\bsbp_[A-Za-z0-9_-]+\b/g
const PG_URI_PASSWORD_RE = /(postgres(?:ql)?:\/\/[^:\s/]+:)([^@\s]+)(@)/gi

const ALLOWED_PG_ENV_VARS = new Set([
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

export type SafetyCheckResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reasons: readonly string[] }

export interface TimeoutBudgetConfig {
  readonly connectTimeoutSeconds: number
  readonly statementTimeoutMs: number
  readonly lockTimeoutMs: number
  readonly idleInTransactionSessionTimeoutMs: number
}

export interface PostgresConnectionConfig {
  readonly env: Readonly<Record<string, string | undefined>>
  readonly timeouts: TimeoutBudgetConfig
}

export interface PostgrestConnectionConfig {
  readonly url: string
  readonly anonKeyPresent: boolean
  readonly envFilePath?: string
}

export interface TestEntityValidationInput {
  readonly id?: string
  readonly businessName?: string
  readonly requirePhase7Prefix?: boolean
  readonly protectedBusinessIds?: readonly string[]
}

function fail(reasons: readonly string[]): SafetyCheckResult {
  return { ok: false, reasons }
}

function checkNoLiveRef(value: string, fieldLabel: string, reasons: string[]): void {
  if (value.toLowerCase().includes(FORBIDDEN_LIVE_PROJECT_REF)) {
    reasons.push(`${fieldLabel} references the forbidden live project (${FORBIDDEN_LIVE_PROJECT_REF}).`)
  }
}

function validateRegularNonSymlinkFile(filePath: string, label: string, reasons: string[]): { mode: number } | null {
  try {
    const stat = lstatSync(filePath)
    if (stat.isSymbolicLink()) {
      reasons.push(`${label} must not be a symlink.`)
      return null
    }
    if (!stat.isFile()) {
      reasons.push(`${label} must be a regular file.`)
      return null
    }
    return { mode: stat.mode & 0o777 }
  } catch {
    reasons.push(`${label} does not exist or cannot be inspected.`)
    return null
  }
}

export function validateTimeoutBudget(timeouts: TimeoutBudgetConfig): SafetyCheckResult {
  const reasons: string[] = []
  if (!Number.isInteger(timeouts.connectTimeoutSeconds) || timeouts.connectTimeoutSeconds < 1 || timeouts.connectTimeoutSeconds > 30) {
    reasons.push('connectTimeoutSeconds must be an integer between 1 and 30.')
  }
  if (!Number.isInteger(timeouts.statementTimeoutMs) || timeouts.statementTimeoutMs < 1000 || timeouts.statementTimeoutMs > 60_000) {
    reasons.push('statementTimeoutMs must be an integer between 1000 and 60000.')
  }
  if (!Number.isInteger(timeouts.lockTimeoutMs) || timeouts.lockTimeoutMs < 1000 || timeouts.lockTimeoutMs > 15_000) {
    reasons.push('lockTimeoutMs must be an integer between 1000 and 15000.')
  }
  if (
    !Number.isInteger(timeouts.idleInTransactionSessionTimeoutMs) ||
    timeouts.idleInTransactionSessionTimeoutMs < 5000 ||
    timeouts.idleInTransactionSessionTimeoutMs > 120_000
  ) {
    reasons.push('idleInTransactionSessionTimeoutMs must be an integer between 5000 and 120000.')
  }
  return reasons.length === 0 ? { ok: true } : fail(reasons)
}

/**
 * Validates PG* variables, host/user/TLS rules, PGPASSFILE permissions & lines,
 * and timeout budgets without ever printing credentials or passwords.
 */
export function validatePostgresConnectionConfig(config: PostgresConnectionConfig): SafetyCheckResult {
  const reasons: string[] = []
  const { env } = config

  for (const key of Object.keys(env)) {
    if (key.startsWith('PG') && !ALLOWED_PG_ENV_VARS.has(key) && env[key] !== undefined) {
      reasons.push(`Disallowed libpq environment variable: ${key}.`)
    }
  }

  const required = ['PGHOST', 'PGPORT', 'PGUSER', 'PGDATABASE', 'PGPASSFILE', 'PGSSLMODE', 'PGSSLROOTCERT'] as const
  for (const name of required) {
    const val = env[name]
    if (typeof val !== 'string' || val.trim() === '') {
      reasons.push(`Missing required connection setting: ${name}.`)
    } else {
      checkNoLiveRef(val, name, reasons)
    }
  }

  const host = env.PGHOST ?? ''
  const user = env.PGUSER ?? ''
  const db = env.PGDATABASE ?? ''
  const port = env.PGPORT ?? ''
  const sslMode = env.PGSSLMODE ?? ''
  const sslCert = env.PGSSLROOTCERT ?? ''
  const passFile = env.PGPASSFILE ?? ''

  if (host !== host.toLowerCase()) reasons.push('PGHOST must be strictly lower-case.')
  if (user !== user.toLowerCase()) reasons.push('PGUSER must be strictly lower-case.')
  if (db !== db.toLowerCase()) reasons.push('PGDATABASE must be strictly lower-case.')

  if (host !== '') {
    if (host === DIRECT_POSTGRES_HOST) {
      if (user !== 'postgres') {
        reasons.push(`Direct host ${DIRECT_POSTGRES_HOST} requires PGUSER=postgres.`)
      }
    } else if (POOLER_HOST_RE.test(host)) {
      if (user !== EXPECTED_POOLER_USER) {
        reasons.push(`Pooler connection requires PGUSER=${EXPECTED_POOLER_USER}.`)
      }
    } else {
      reasons.push(`Unsupported PGHOST: expected ${DIRECT_POSTGRES_HOST} or verified Supabase pooler host.`)
    }
  }

  if (port !== '' && port !== '5432') reasons.push('PGPORT must be 5432.')
  if (db !== '' && db !== 'postgres') reasons.push('PGDATABASE must be postgres.')
  if (sslMode !== '' && sslMode !== 'verify-full') reasons.push('PGSSLMODE must be verify-full.')

  if (sslCert !== '') {
    validateRegularNonSymlinkFile(sslCert, 'PGSSLROOTCERT', reasons)
  }

  if (passFile !== '') {
    const fileInfo = validateRegularNonSymlinkFile(passFile, 'PGPASSFILE', reasons)
    if (fileInfo !== null) {
      if (fileInfo.mode !== 0o600) {
        reasons.push(`PGPASSFILE must have mode 0600 (found ${fileInfo.mode.toString(8).padStart(4, '0')}).`)
      }
      if (host !== '' && port === '5432' && db === 'postgres' && user !== '') {
        let matchCount = 0
        let otherCount = 0
        try {
          const lines = readFileSync(passFile, 'utf8').split(/\r?\n/)
          for (const rawLine of lines) {
            const trimmed = rawLine.trim()
            if (trimmed === '' || trimmed.startsWith('#')) continue
            const parts = rawLine.split(':')
            if (parts.length < 5) {
              otherCount += 1
              continue
            }
            const [lh, lp, ld, lu] = parts
            if (lh === '*' || lp === '*' || ld === '*' || lu === '*') {
              otherCount += 1
            } else if (lh === host && lp === port && ld === db && lu === user) {
              matchCount += 1
            } else {
              otherCount += 1
            }
          }
          if (otherCount > 0) {
            reasons.push(`PGPASSFILE contains ${otherCount} unrelated or wildcard entry/entries.`)
          }
          if (matchCount !== 1) {
            reasons.push(`PGPASSFILE must contain exactly one entry for the isolated target (found ${matchCount}).`)
          }
        } catch {
          reasons.push('PGPASSFILE could not be read.')
        }
      }
    }
  }

  const timeoutCheck = validateTimeoutBudget(config.timeouts)
  if (!timeoutCheck.ok) {
    reasons.push(...timeoutCheck.reasons)
  }

  return reasons.length === 0 ? { ok: true } : fail(reasons)
}

/**
 * Validates that an env file path does not point at `.env.local` or live `.env`.
 */
export function validateEnvFilePath(envFilePath: string): SafetyCheckResult {
  const reasons: string[] = []
  const trimmed = envFilePath.trim()
  const base = basename(trimmed).toLowerCase()
  checkNoLiveRef(trimmed, 'envFilePath', reasons)

  if (base === '.env' || base === '.env.local' || base === '.env.production' || base === '.env.production.local') {
    reasons.push(`Refusing to read protected environment file (${base}); use an isolated .env.stage9* config.`)
  }
  if (!base.startsWith('.env.stage9')) {
    reasons.push(`Environment file must be an isolated .env.stage9* file (got ${base || '<empty>'}).`)
  }
  return reasons.length === 0 ? { ok: true } : fail(reasons)
}

/**
 * Validates PostgREST / Supabase HTTP endpoint config strictly for wpqhaudrhvbulfejmvkk.
 */
export function validatePostgrestConfig(config: PostgrestConnectionConfig): SafetyCheckResult {
  const reasons: string[] = []
  checkNoLiveRef(config.url, 'PostgREST URL', reasons)

  if (config.envFilePath !== undefined) {
    const envPathCheck = validateEnvFilePath(config.envFilePath)
    if (!envPathCheck.ok) reasons.push(...envPathCheck.reasons)
  }

  try {
    const parsed = new URL(config.url.trim())
    if (parsed.protocol !== 'https:') {
      reasons.push('PostgREST URL must use HTTPS.')
    }
    if (parsed.hostname.toLowerCase() !== `${ISOLATED_PROJECT_REF}.supabase.co`) {
      reasons.push(`PostgREST hostname must be ${ISOLATED_PROJECT_REF}.supabase.co (got ${parsed.hostname || '<empty>'}).`)
    }
    if (parsed.username !== '' || parsed.password !== '') {
      reasons.push('PostgREST URL must not contain embedded credentials.')
    }
    if (parsed.port !== '') {
      reasons.push('PostgREST URL must not override the default HTTPS port.')
    }
  } catch {
    reasons.push('PostgREST URL is invalid.')
  }

  if (!config.anonKeyPresent) {
    reasons.push('Isolated Supabase anon/public key must be configured.')
  }

  return reasons.length === 0 ? { ok: true } : fail(reasons)
}

/**
 * Verifies PostgreSQL server identity matches EXPECTED_SERVER_IDENTITY verbatim.
 */
export function validateServerIdentity(actualIdentity: string | null | undefined): SafetyCheckResult {
  const normalized = typeof actualIdentity === 'string' ? actualIdentity.trim() : ''
  if (normalized === EXPECTED_SERVER_IDENTITY) {
    return { ok: true }
  }
  return fail([
    `PostgreSQL system_identifier mismatch: expected pinned isolated test identity, got ${normalized === '' ? 'empty/UNSET' : normalized}.`,
  ])
}

/**
 * Rejects Phase 3 synthetic IDs (9a1e5000-), manual browser store names ('delights'),
 * and any explicitly protected manual business IDs.
 */
export function validateTestEntityIdentifier(input: TestEntityValidationInput): SafetyCheckResult {
  const reasons: string[] = []

  if (input.id !== undefined) {
    const normalizedId = input.id.trim().toLowerCase()
    if (!UUID_RE.test(normalizedId)) {
      reasons.push(`Invalid UUID format: ${input.id}.`)
    } else {
      if (normalizedId.startsWith(PHASE3_NAMESPACE_PREFIX)) {
        reasons.push(`UUID ${normalizedId} belongs to protected Phase 3 namespace (${PHASE3_NAMESPACE_PREFIX}*).`)
      }
      if (input.requirePhase7Prefix === true && !normalizedId.startsWith(PHASE7_NAMESPACE_PREFIX)) {
        reasons.push(`UUID ${normalizedId} must start with Phase 7 prefix (${PHASE7_NAMESPACE_PREFIX}).`)
      }
      const protectedIds = new Set((input.protectedBusinessIds ?? []).map((id) => id.trim().toLowerCase()))
      if (protectedIds.has(normalizedId)) {
        reasons.push(`UUID ${normalizedId} is a protected manual business ID.`)
      }
    }
  }

  if (input.businessName !== undefined) {
    const normalizedName = input.businessName.trim().toLowerCase()
    for (const protectedName of PROTECTED_MANUAL_STORE_NAMES) {
      if (normalizedName === protectedName || normalizedName.includes(protectedName)) {
        reasons.push(`Business name "${input.businessName}" is protected (matches manual test store "${protectedName}").`)
      }
    }
  }

  return reasons.length === 0 ? { ok: true } : fail(reasons)
}

/**
 * Scrubs JWTs, Supabase keys, and explicit secrets before writing logs or state files.
 */
export function redactSensitiveText(text: string, extraSecrets: readonly string[] = []): string {
  let out = text
    .replace(JWT_RE, '[REDACTED_JWT]')
    .replace(SUPABASE_KEY_RE, '[REDACTED_SUPABASE_KEY]')
    .replace(LEGACY_TOKEN_RE, '[REDACTED_TOKEN]')
    .replace(PG_URI_PASSWORD_RE, '$1[REDACTED_PASSWORD]$3')

  for (const secret of extraSecrets) {
    if (secret.length >= 4) {
      out = out.split(secret).join('[REDACTED]')
    }
  }
  return out
}
