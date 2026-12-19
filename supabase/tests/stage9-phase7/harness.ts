// Stage 9 Phase 7 Isolated Harness Coordinator (Checkpoint 2: Local Dry-Run Only).
//
// Coordinates Track A (multi-session PostgreSQL concurrency) and Track B
// (real PostgREST + Auth JWT integration) planning and pre-flight validation.
// Live network/DB execution is intentionally blocked in Checkpoint 2 until
// Checkpoint 3+ accounts and explicit execution approvals are granted.

import {
  ISOLATED_PROJECT_REF,
  redactSensitiveText,
  validatePostgresConnectionConfig,
  validatePostgrestConfig,
  validateServerIdentity,
  type PostgresConnectionConfig,
  type PostgrestConnectionConfig,
} from './safetyGuards.ts'
import { PERSISTENT_RESIDUE_POLICY } from './namespaceAndOwnership.ts'
import {
  Phase7RunRegistry,
  validateRunConfig,
  type Phase7RunConfig,
  type Phase7Track,
} from './workerAndRecovery.ts'

export interface TrackCaseDefinition {
  readonly id: string
  readonly track: Phase7Track
  readonly title: string
  readonly requiresMultipleConnections: boolean
  readonly commitsData: boolean
}

export const TRACK_A_PLAN: readonly TrackCaseDefinition[] = [
  {
    id: 'P7A-01',
    track: 'track_a_postgres',
    title: 'Concurrent same-business checkouts & first-sale counter creation race',
    requiresMultipleConnections: true,
    commitsData: true,
  },
  {
    id: 'P7A-02',
    track: 'track_a_postgres',
    title: 'Concurrent different-business checkouts without cross-tenant blocking',
    requiresMultipleConnections: true,
    commitsData: true,
  },
  {
    id: 'P7A-03',
    track: 'track_a_postgres',
    title: 'Real 5-second lock_timeout raising SQLSTATE 55P03 and rollback preservation',
    requiresMultipleConnections: true,
    commitsData: true,
  },
  {
    id: 'P7A-04',
    track: 'track_a_postgres',
    title: 'Cross-transaction idempotency replay and conflict rejection after COMMIT',
    requiresMultipleConnections: true,
    commitsData: true,
  },
  {
    id: 'P7A-05',
    track: 'track_a_postgres',
    title: 'Dense invoice sequences and stock scarcity race (no negative stock or gaps)',
    requiresMultipleConnections: true,
    commitsData: true,
  },
  {
    id: 'P7A-06',
    track: 'track_a_postgres',
    title: 'Opposite cart product ordering and record_sale vs. inventory RPC deadlock check',
    requiresMultipleConnections: true,
    commitsData: true,
  },
  {
    id: 'P7A-07',
    track: 'track_a_postgres',
    title: 'Cross-transaction created_at ordering & failure rollback invisibility',
    requiresMultipleConnections: true,
    commitsData: true,
  },
]

export const TRACK_B_PLAN: readonly TrackCaseDefinition[] = [
  {
    id: 'P7B-01',
    track: 'track_b_postgrest',
    title: 'Real Supabase Auth JWTs (Retailer A/B, Investor, Anon) & role enforcement',
    requiresMultipleConnections: false,
    commitsData: true,
  },
  {
    id: 'P7B-02',
    track: 'track_b_postgrest',
    title: 'PostgREST record_sale RPC & saleErrors.ts SQLSTATE/HINT contract parity',
    requiresMultipleConnections: false,
    commitsData: true,
  },
  {
    id: 'P7B-03',
    track: 'track_b_postgrest',
    title: 'Direct REST table-write rejection (sales, sale_items, counters, products, movements)',
    requiresMultipleConnections: false,
    commitsData: false,
  },
  {
    id: 'P7B-04',
    track: 'track_b_postgrest',
    title: 'Cross-business RLS visibility over HTTP',
    requiresMultipleConnections: false,
    commitsData: true,
  },
  {
    id: 'P7B-05',
    track: 'track_b_postgrest',
    title: 'Ambiguous failure recovery: same-key retry replay and checkStatus reconciliation',
    requiresMultipleConnections: false,
    commitsData: true,
  },
  {
    id: 'P7B-06',
    track: 'track_b_postgrest',
    title: 'Paid (Cash/UPI/Card) vs. Credit (Khata) persistence & analytics consistency',
    requiresMultipleConnections: false,
    commitsData: true,
  },
]

export interface DryRunInput {
  readonly runConfig: Phase7RunConfig
  readonly postgresConfig?: PostgresConnectionConfig
  readonly postgrestConfig?: PostgrestConnectionConfig
  readonly expectedServerIdentity: string
  readonly registryDir?: string
}

export type DryRunReport =
  | {
      readonly ok: true
      readonly mode: 'dry_run'
      readonly networkConnectionsAttempted: 0
      readonly databaseConnectionsAttempted: 0
      readonly track: Phase7Track
      readonly runId: string
      readonly plannedCases: readonly TrackCaseDefinition[]
      readonly persistentResidueNote: string
    }
  | {
      readonly ok: false
      readonly mode: 'dry_run'
      readonly networkConnectionsAttempted: 0
      readonly databaseConnectionsAttempted: 0
      readonly reasons: readonly string[]
    }

/**
 * Validates all connection, server identity, entity namespace, worker, and
 * run-registry guards locally without making any network or database call.
 */
export function runPhase7DryRun(input: DryRunInput): DryRunReport {
  const reasons: string[] = []

  if (input.runConfig.targetRef !== ISOLATED_PROJECT_REF) {
    reasons.push(`targetRef must be ${ISOLATED_PROJECT_REF}.`)
  }

  const identityCheck = validateServerIdentity(input.expectedServerIdentity)
  if (!identityCheck.ok) {
    reasons.push(...identityCheck.reasons)
  }

  if (input.runConfig.track === 'track_a_postgres') {
    if (!input.postgresConfig) {
      reasons.push('Track A dry-run requires a postgresConfig to validate.')
    } else {
      const pgCheck = validatePostgresConnectionConfig(input.postgresConfig)
      if (!pgCheck.ok) reasons.push(...pgCheck.reasons)
    }
  } else {
    if (!input.postgrestConfig) {
      reasons.push('Track B dry-run requires a postgrestConfig to validate.')
    } else {
      const restCheck = validatePostgrestConfig(input.postgrestConfig)
      if (!restCheck.ok) reasons.push(...restCheck.reasons)
    }
  }

  const runCheck = validateRunConfig(input.runConfig)
  if (!runCheck.ok) {
    reasons.push(...runCheck.reasons)
  }

  if (input.registryDir !== undefined) {
    const registry = new Phase7RunRegistry(input.registryDir)
    const regCheck = registry.canStartRun(input.runConfig)
    if (!regCheck.ok) reasons.push(...regCheck.reasons)
  }

  if (reasons.length > 0) {
    return {
      ok: false,
      mode: 'dry_run',
      networkConnectionsAttempted: 0,
      databaseConnectionsAttempted: 0,
      reasons: reasons.map((r) => redactSensitiveText(r)),
    }
  }

  return {
    ok: true,
    mode: 'dry_run',
    networkConnectionsAttempted: 0,
    databaseConnectionsAttempted: 0,
    track: input.runConfig.track,
    runId: input.runConfig.runId,
    plannedCases: input.runConfig.track === 'track_a_postgres' ? TRACK_A_PLAN : TRACK_B_PLAN,
    persistentResidueNote: `Appended sales/sale_items/movements remain immutable in ${ISOLATED_PROJECT_REF}; business will be archived (${PERSISTENT_RESIDUE_POLICY.postRunBusinessAction}) with all append-only triggers intact.`,
  }
}
