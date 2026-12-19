// Fail-closed safety guards for the Stage 10 multi-session (concurrency) tests.
//
// Local guard logic only. The runner tests use an injected fake process.
//
// The Stage 9 Phase 7 guards are REUSED BY IMPORT, unchanged
// (../../stage9-phase7/safetyGuards.ts). This module adds only the Stage 10
// rules: its own synthetic namespace, the canonical Stage 10 object names, and
// a combined pre-connection check.
//
// Target project ONLY: wpqhaudrhvbulfejmvkk. Forbidden: fsodvvnifhnnsdkblvhf.
// Never reads .env.local and never prints credentials.

import {
  EXPECTED_SERVER_IDENTITY,
  FORBIDDEN_LIVE_PROJECT_REF,
  ISOLATED_PROJECT_REF,
  PHASE3_NAMESPACE_PREFIX,
  PHASE7_NAMESPACE_PREFIX,
  redactSensitiveText,
  validatePostgresConnectionConfig,
  validateServerIdentity,
  type PostgresConnectionConfig,
  type SafetyCheckResult,
} from '../../stage9-phase7/safetyGuards.ts'

export {
  EXPECTED_SERVER_IDENTITY,
  FORBIDDEN_LIVE_PROJECT_REF,
  ISOLATED_PROJECT_REF,
}

/** Synthetic Stage 10 identifiers: 9a1e5100-0000-4000-8000-xxxxxxxxxxxx. */
export const STAGE10_NAMESPACE_PREFIX = '9a1e5100-'
export const STAGE10_EMAIL_DOMAIN = 'ri-stage10.example.test'

/** The 15 approved Stage 10 tables (Checkpoint 0A, section A). */
export const STAGE10_TABLES = [
  'business_staff_counters',
  'employees',
  'employee_compensation',
  'attendance_entries',
  'attendance_day_marks',
  'payroll_runs',
  'payroll_lines',
  'payroll_line_segments',
  'payroll_adjustments',
  'salary_payments',
  'salary_payment_reversals',
  'staff_expenses',
  'business_expense_refunds',
  'reimbursement_payments',
  'reimbursement_payment_reversals',
] as const

/** The 4 approved Stage 10 views (1D). */
export const STAGE10_VIEWS = [
  'v_employee_compensation_effective',
  'v_payroll_employee_balances',
  'v_staff_expense_balances',
  'v_attendance_day_conflicts',
] as const

const STAGE10_ID_RE = /^9a1e5100-0000-4000-8000-[0-9a-f]{12}$/

function result(reasons: readonly string[]): SafetyCheckResult {
  return reasons.length === 0 ? { ok: true } : { ok: false, reasons }
}

/**
 * A Stage 10 test may create or name only identifiers in its own namespace,
 * never Stage 9 Phase 3 (9a1e5000-) or Phase 7 (9a1e7...) ones.
 */
export function validateStage10TestId(id: string): SafetyCheckResult {
  const reasons: string[] = []
  const lower = id.toLowerCase()
  if (lower.startsWith(PHASE3_NAMESPACE_PREFIX)) {
    reasons.push('Identifier belongs to the Stage 9 Phase 3 namespace (9a1e5000-).')
  }
  if (lower.startsWith(PHASE7_NAMESPACE_PREFIX)) {
    reasons.push('Identifier belongs to the Stage 9 Phase 7 namespace (9a1e7).')
  }
  if (!STAGE10_ID_RE.test(id)) {
    reasons.push('Identifier must be a lower-case 9a1e5100-0000-4000-8000-xxxxxxxxxxxx UUID.')
  }
  return result(reasons)
}

/** Synthetic test e-mail addresses must use the Stage 10 test domain. */
export function validateStage10TestEmail(email: string): SafetyCheckResult {
  const reasons: string[] = []
  if (!/^[a-z0-9.-]+@ri-stage10\.example\.test$/.test(email)) {
    reasons.push(`Test e-mail must be <name>@${STAGE10_EMAIL_DOMAIN}.`)
  }
  return result(reasons)
}

/**
 * Everything that must hold before a future Stage 10 worker may connect:
 * the Phase 7 connection rules (host, user, TLS, PGPASSFILE, timeouts, no
 * extra PG* variables, no live ref) plus a Stage 10 rule that the psql path
 * does not name the live project.
 */
export function validateStage10PreConnection(
  config: PostgresConnectionConfig,
  psqlPath: string,
): SafetyCheckResult {
  const reasons: string[] = []
  const base = validatePostgresConnectionConfig(config)
  if (!base.ok) reasons.push(...base.reasons)
  if (psqlPath.toLowerCase().includes(FORBIDDEN_LIVE_PROJECT_REF)) {
    reasons.push('psql path references the forbidden live project.')
  }
  if (!psqlPath.startsWith('/')) {
    reasons.push('psql path must be absolute.')
  }
  return result(reasons)
}

/** Must pass on every new connection before any SQL other than the identity query. */
export function validateStage10ServerIdentity(actual: string | null | undefined): SafetyCheckResult {
  return validateServerIdentity(actual)
}

// The same rules as lib/redact.py, applied after the Phase 7 redactor. Phase 7
// alone does not remove "password=value" style text, which psql can print.
const JWT_RE = /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}/g
const SUPABASE_KEY_RE = /(?<![A-Za-z0-9_])sb_(?:publishable|secret)_[A-Za-z0-9_-]+/g
const PAT_RE = /(?<![A-Za-z0-9_])sbp_[A-Za-z0-9_-]+/g
const URI_PASSWORD_RE = /(postgres(?:ql)?:\/\/[^:\s/@]+:)([^@\s]+)(@)/gi
const BEARER_RE = /(\bBearer\s+)[^\s"']+/gi
const KEY_VALUE_RE =
  /(\b(?:pgpassword|password|passwd|pwd|secret|token|apikey|api_key|service_role_key|anon_key|authorization)\b["']?\s*[:=]\s*["']?)([^\s"'&,;]+)/gi

/** Redacts secrets from any text before it is logged or reported. */
export function redactStage10Text(text: string, extraSecrets: readonly string[] = []): string {
  return redactSensitiveText(text, extraSecrets)
    .replace(JWT_RE, '[REDACTED_JWT]')
    .replace(SUPABASE_KEY_RE, '[REDACTED_SUPABASE_KEY]')
    .replace(PAT_RE, '[REDACTED_TOKEN]')
    .replace(URI_PASSWORD_RE, (_m, a: string, _p: string, c: string) => `${a}[REDACTED_PASSWORD]${c}`)
    .replace(BEARER_RE, (_m, a: string) => `${a}[REDACTED]`)
    .replace(KEY_VALUE_RE, (m, a: string, v: string) => (v.startsWith('[REDACTED') ? m : `${a}[REDACTED]`))
}
