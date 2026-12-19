// Stage 9 Phase 7 – Track A Independent Read-Only Database Verifier.
//
// Strictly read-only:
// - Never imports or calls Auth Admin APIs, provisioning helpers, or credential-cache files.
// - Inspects Phase 7 run registry strictly read-only without creating or writing files.
// - Opens PostgreSQL ONLY via VerifiedPsqlSession.open() (system_identifier = 7719508020808222182,
//   PGSSLMODE=verify-full, default_transaction_read_only = on) and invokes ONLY queryReadOnly().
// - Never invokes execWrite() and never spawns psql directly.
// - Does not expose PII, credentials, tokens, or connection strings.

import { lstatSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { VerifiedPsqlSession } from './psqlSession.ts'
import {
  ISOLATED_PROJECT_REF,
  PHASE3_NAMESPACE_PREFIX,
  PHASE7_NAMESPACE_PREFIX,
  PROTECTED_MANUAL_STORE_NAMES,
  redactSensitiveText,
} from './safetyGuards.ts'
import {
  parseSingleTextLine,
  PRODUCT_BY_ALIAS,
  TRACK_A_PERSISTENT_BOUNDS,
  verifyFinalTrackAState,
  type ReadOnlyPsqlSession,
} from './trackAFinalVerify.ts'
import {
  PHASE7_ACCOUNT_SPECS,
  sqlTextLiteral,
  TRACK_A_BUSINESS_A_ID,
  TRACK_A_BUSINESS_B_ID,
  TRACK_A_IMPORT_BATCH_ID,
} from './trackAFixtures.ts'
import {
  assertCanIssueNewIdempotencyKey,
  detectUnresolvedWorkers,
  hasPendingManualReview,
  type Phase7RunState,
} from './workerAndRecovery.ts'

export const DEFAULT_TRACK_A_REGISTRY_DIR = join(tmpdir(), 'ri-stage9-phase7-runs')
export const DEFAULT_EXPECTED_TRACK_A_RUN_ID = 'phase7-track-a-run1'

const EXPECTED_SUBRUN_SUFFIXES = [
  '-p7a01',
  '-p7a02-holder',
  '-p7a02-b7b',
  '-p7a03-timeout',
  '-p7a03-retry',
  '-p7a04-seq',
  '-p7a04c',
  '-p7a04d',
  '-p7a05',
  '-p7a06-restock',
  '-p7a06',
  '-p7a07a-holder',
  '-p7a07-t2',
  '-p7a07b-rollback',
  '-p7a07-final',
] as const

export interface TrackAReadOnlyVerifierDeps {
  readonly runId?: string
  readonly registryDir?: string
  readonly postgresEnv?: Readonly<Record<string, string | undefined>>
  readonly psqlPath?: string
  readonly openReadOnlySession?: (label: string, signal?: AbortSignal) => Promise<ReadOnlyPsqlSession>
}

export interface TrackAReadOnlyVerificationReport {
  readonly ok: true
  readonly mode: 'read_only'
  readonly projectRef: typeof ISOLATED_PROJECT_REF
  readonly serverIdentityVerified: true
  readonly runId: string
  readonly registryVerified: {
    readonly totalRunFiles: number
    readonly expectedSubRunsVerified: number
    readonly p7a04WinningConflictQty: 1 | 2
    readonly allCompletedWithoutAmbiguity: true
  }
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
    readonly p7aScarceStock: '2.000'
    readonly p7aRev1Stock: '53.000'
    readonly p7aRev2Stock: '49.000'
    readonly p7aInactiveStock: '5.000'
    readonly p7aZeroStock: '0.000'
    readonly p7bItemStock: '96.000'
  }
  readonly relationalInvariantsVerified: {
    readonly ownershipVerified: true
    readonly invoiceContinuityAndUniquenessVerified: true
    readonly saleAndLineTotalsVerified: true
    readonly movementLinkageVerified: true
    readonly zeroPhase3Residue: true
    readonly zeroUntaggedTrackARecords: true
  }
  readonly protectedDelightsCheck: {
    readonly zeroPhase7Contamination: true
    readonly zeroPhase7NamespaceOverlap: true
    readonly activeBusinessCount: number
    readonly observedProductCount: number
    readonly observedSalesCount: number
    readonly historicalPreservationProven: false
    readonly note: string
  }
}

export function loadRunRegistryStatesReadOnly(registryDir: string): readonly Phase7RunState[] {
  let dirStat
  try {
    dirStat = lstatSync(registryDir)
  } catch {
    throw new Error(`Track A run registry directory does not exist or cannot be read: ${registryDir}`)
  }
  if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
    throw new Error('Track A run registry path must be a regular non-symlink directory.')
  }

  const files = readdirSync(registryDir).filter((name) => name.endsWith('.json')).sort()
  if (files.length === 0) {
    throw new Error('Track A run registry directory contains zero persisted run files.')
  }

  const states: Phase7RunState[] = []
  for (const file of files) {
    const fullPath = join(registryDir, file)
    const fileStat = lstatSync(fullPath)
    if (fileStat.isSymbolicLink() || !fileStat.isFile()) {
      throw new Error(`Unsafe non-regular registry entry "${file}".`)
    }
    const raw = readFileSync(fullPath, 'utf8')
    states.push(JSON.parse(raw) as Phase7RunState)
  }
  return states
}

export function validateCompletedTrackARegistryReadOnly(
  states: readonly Phase7RunState[],
  runId: string,
): { readonly expectedSubRunsVerified: number; readonly winningConflictQty: 1 | 2 } {
  if (states.length === 0) {
    throw new Error('Track A run registry is empty.')
  }

  for (const state of states) {
    if (state.targetRef !== ISOLATED_PROJECT_REF) {
      throw new Error(`Registry run "${state.runId}" has unexpected targetRef "${state.targetRef}".`)
    }
    if (state.status !== 'completed') {
      throw new Error(`Registry run "${state.runId}" is not completed (status=${state.status}).`)
    }
    const unresolved = detectUnresolvedWorkers(state)
    if (unresolved.length > 0) {
      throw new Error(
        `Registry run "${state.runId}" has ${unresolved.length} unresolved worker(s) (${unresolved.map((u) => u.workerId).join(', ')}).`,
      )
    }
    if (hasPendingManualReview(state)) {
      throw new Error(`Registry run "${state.runId}" has pending manual review items.`)
    }
    if (Object.keys(state.ambiguousCommits).length > 0) {
      throw new Error(`Registry run "${state.runId}" retains ambiguousCommits entries.`)
    }
  }

  for (const bizId of [TRACK_A_BUSINESS_A_ID, TRACK_A_BUSINESS_B_ID]) {
    const keyGate = assertCanIssueNewIdempotencyKey(states, bizId)
    if (!keyGate.ok) {
      throw new Error(`Registry key gate failed for ${bizId}: ${keyGate.reasons.join(' ')}`)
    }
  }

  const byId = new Map(states.map((s) => [s.runId, s]))
  for (const suffix of EXPECTED_SUBRUN_SUFFIXES) {
    const expectedId = `${runId}${suffix}`
    const subRun = byId.get(expectedId)
    if (!subRun) {
      throw new Error(`Missing expected completed Track A registry entry "${expectedId}".`)
    }
    if (subRun.track !== 'track_a_postgres') {
      throw new Error(`Registry entry "${expectedId}" has unexpected track "${subRun.track}".`)
    }
    const workers = Object.values(subRun.workers)
    if (workers.length === 0) {
      throw new Error(`Registry entry "${expectedId}" has no recorded workers.`)
    }
    for (const w of workers) {
      if (w.status !== 'succeeded' || !w.cleanedUp) {
        throw new Error(
          `Registry entry "${expectedId}" worker "${w.workerId}" invalid state (status=${w.status}, cleanedUp=${w.cleanedUp}).`,
        )
      }
    }
  }

  const p7a04d = byId.get(`${runId}-p7a04d`)!
  const qty1Detail = p7a04d.workers['p7a04d-qty1']?.detail ?? ''
  const qty2Detail = p7a04d.workers['p7a04d-qty2']?.detail ?? ''
  const qty1Won = qty1Detail.includes('Winner committed INV-000009')
  const qty2Won = qty2Detail.includes('Winner committed INV-000009')
  if (qty1Won === qty2Won) {
    throw new Error(
      `Registry "${runId}-p7a04d" could not uniquely determine INV-000009 winner (qty1="${qty1Detail}", qty2="${qty2Detail}").`,
    )
  }

  return {
    expectedSubRunsVerified: EXPECTED_SUBRUN_SUFFIXES.length,
    winningConflictQty: qty1Won ? 1 : 2,
  }
}

function assertVerifiedReadOnlySession(session: ReadOnlyPsqlSession, label: string): void {
  if (!session.isIdentityVerified) {
    throw new Error(`${label}: REFUSED read-only query on unverified PostgreSQL session.`)
  }
}

async function queryDbWinningConflictQtyReadOnly(
  session: ReadOnlyPsqlSession,
  registryWinnerQty: 1 | 2,
): Promise<1 | 2> {
  assertVerifiedReadOnlySession(session, 'conflict-winner')
  const sql = `
SELECT si.quantity::text || '|' || s.invoice_number
FROM public.sales AS s
JOIN public.sale_items AS si
  ON si.sale_id = s.id AND si.business_id = s.business_id
WHERE s.business_id = ${sqlTextLiteral(TRACK_A_BUSINESS_A_ID)}
  AND s.invoice_seq = 9
  AND si.product_id = ${sqlTextLiteral(PRODUCT_BY_ALIAS.P7A_BULK.id)};
`
  const line = parseSingleTextLine(await session.queryReadOnly(sql), 'conflict-winner')
  const [qtyText, invNum] = line.split('|')
  if (invNum !== 'INV-000009') {
    throw new Error(`Expected INV-000009 for B7A seq=9, got "${invNum}".`)
  }
  if (qtyText !== '1.000' && qtyText !== '2.000') {
    throw new Error(`Unexpected B7A seq=9 P7A_BULK quantity "${qtyText}".`)
  }
  const dbWinnerQty: 1 | 2 = qtyText === '1.000' ? 1 : 2
  if (dbWinnerQty !== registryWinnerQty) {
    throw new Error(
      `Registry/database mismatch on P7A-04(d) INV-000009 winner: registry=${registryWinnerQty}, db=${dbWinnerQty}.`,
    )
  }
  return dbWinnerQty
}

async function verifyTrackADeepInvariantsReadOnly(session: ReadOnlyPsqlSession): Promise<void> {
  assertVerifiedReadOnlySession(session, 'deep-invariants')
  const u7aEmail = PHASE7_ACCOUNT_SPECS.find((a) => a.alias === 'u7a')!.email.toLowerCase()
  const u7bEmail = PHASE7_ACCOUNT_SPECS.find((a) => a.alias === 'u7b')!.email.toLowerCase()

  const sql = `
SELECT
  (SELECT pg_catalog.count(*)
   FROM public.businesses AS b
   JOIN public.profiles AS pf ON pf.id = b.owner_user_id
   JOIN auth.users AS u ON u.id = pf.id
   WHERE b.is_active = true
     AND b.archived_at IS NULL
     AND u.email_confirmed_at IS NOT NULL
     AND pf.role = 'retailer'
     AND (
       (b.id = ${sqlTextLiteral(TRACK_A_BUSINESS_A_ID)} AND b.store_name = 'Phase 7 Store A' AND pg_catalog.lower(pf.email) = ${sqlTextLiteral(u7aEmail)} AND pg_catalog.lower(u.email) = ${sqlTextLiteral(u7aEmail)})
       OR
       (b.id = ${sqlTextLiteral(TRACK_A_BUSINESS_B_ID)} AND b.store_name = 'Phase 7 Store B' AND pg_catalog.lower(pf.email) = ${sqlTextLiteral(u7bEmail)} AND pg_catalog.lower(u.email) = ${sqlTextLiteral(u7bEmail)})
     ))::text
  || '|' ||
  (SELECT pg_catalog.count(*)
   FROM public.businesses AS b
   JOIN public.profiles AS pf ON pf.id = b.owner_user_id
   WHERE pg_catalog.lower(pf.email) IN (${sqlTextLiteral(u7aEmail)}, ${sqlTextLiteral(u7bEmail)})
     AND b.id NOT IN (${sqlTextLiteral(TRACK_A_BUSINESS_A_ID)}, ${sqlTextLiteral(TRACK_A_BUSINESS_B_ID)})
     AND b.is_active = true)::text
  || '|' ||
  (SELECT COALESCE(pg_catalog.min(s.invoice_seq)::text, 'none') || ':' ||
          COALESCE(pg_catalog.max(s.invoice_seq)::text, 'none') || ':' ||
          pg_catalog.count(*)::text || ':' ||
          pg_catalog.count(DISTINCT s.invoice_seq)::text || ':' ||
          pg_catalog.count(DISTINCT s.invoice_number)::text || ':' ||
          pg_catalog.count(DISTINCT s.idempotency_key)::text
   FROM public.sales AS s
   WHERE s.business_id = ${sqlTextLiteral(TRACK_A_BUSINESS_A_ID)})
  || '|' ||
  (SELECT COALESCE(pg_catalog.min(s.invoice_seq)::text, 'none') || ':' ||
          COALESCE(pg_catalog.max(s.invoice_seq)::text, 'none') || ':' ||
          pg_catalog.count(*)::text || ':' ||
          pg_catalog.count(DISTINCT s.invoice_seq)::text || ':' ||
          pg_catalog.count(DISTINCT s.invoice_number)::text || ':' ||
          pg_catalog.count(DISTINCT s.idempotency_key)::text
   FROM public.sales AS s
   WHERE s.business_id = ${sqlTextLiteral(TRACK_A_BUSINESS_B_ID)})
  || '|' ||
  (SELECT pg_catalog.count(*)
   FROM public.sales AS s
   WHERE s.business_id IN (${sqlTextLiteral(TRACK_A_BUSINESS_A_ID)}, ${sqlTextLiteral(TRACK_A_BUSINESS_B_ID)})
     AND s.invoice_number <> ('INV-' || CASE WHEN s.invoice_seq < 1000000 THEN pg_catalog.lpad(s.invoice_seq::text, 6, '0') ELSE s.invoice_seq::text END))::text
  || '|' ||
  (SELECT pg_catalog.count(*)
   FROM public.sales AS s
   WHERE s.business_id IN (${sqlTextLiteral(TRACK_A_BUSINESS_A_ID)}, ${sqlTextLiteral(TRACK_A_BUSINESS_B_ID)})
     AND (
       s.line_count <> (SELECT pg_catalog.count(*) FROM public.sale_items AS si WHERE si.sale_id = s.id AND si.business_id = s.business_id)
       OR s.idempotency_key::text NOT LIKE ${sqlTextLiteral(`${PHASE7_NAMESPACE_PREFIX}%`)}
     ))::text
  || '|' ||
  (SELECT
     (SELECT pg_catalog.count(*) FROM public.inventory_movements AS m
      WHERE m.business_id IN (${sqlTextLiteral(TRACK_A_BUSINESS_A_ID)}, ${sqlTextLiteral(TRACK_A_BUSINESS_B_ID)})
        AND m.movement_type = 'initial_import'
        AND m.reference_id = ${sqlTextLiteral(TRACK_A_IMPORT_BATCH_ID)})::text
     || ':' ||
     (SELECT pg_catalog.count(*) FROM public.inventory_movements AS m
      WHERE m.business_id = ${sqlTextLiteral(TRACK_A_BUSINESS_A_ID)}
        AND m.product_id = ${sqlTextLiteral(PRODUCT_BY_ALIAS.P7A_REV_1.id)}
        AND m.movement_type = 'restock'
        AND m.quantity_delta = 5.000)::text
     || ':' ||
     (SELECT pg_catalog.count(*) FROM public.inventory_movements AS m
      WHERE m.business_id IN (${sqlTextLiteral(TRACK_A_BUSINESS_A_ID)}, ${sqlTextLiteral(TRACK_A_BUSINESS_B_ID)})
        AND m.movement_type = 'sale')::text
     || ':' ||
     (SELECT pg_catalog.count(*) FROM public.inventory_movements AS m
      WHERE m.business_id IN (${sqlTextLiteral(TRACK_A_BUSINESS_A_ID)}, ${sqlTextLiteral(TRACK_A_BUSINESS_B_ID)})
        AND m.movement_type NOT IN ('initial_import', 'restock', 'sale'))::text)
  || '|' ||
  (SELECT pg_catalog.count(*)
   FROM public.inventory_movements AS m
   WHERE m.business_id IN (${sqlTextLiteral(TRACK_A_BUSINESS_A_ID)}, ${sqlTextLiteral(TRACK_A_BUSINESS_B_ID)})
     AND m.movement_type = 'sale'
     AND (
       m.reference_id IS NULL
       OR NOT EXISTS (
         SELECT 1 FROM public.sale_items AS si
         WHERE si.sale_id = m.reference_id
           AND si.business_id = m.business_id
           AND si.product_id = m.product_id
           AND m.quantity_delta = -si.quantity
       )
     ))::text
  || '|' ||
  (SELECT pg_catalog.count(*)
   FROM public.sale_items AS si
   WHERE si.business_id IN (${sqlTextLiteral(TRACK_A_BUSINESS_A_ID)}, ${sqlTextLiteral(TRACK_A_BUSINESS_B_ID)})
     AND NOT EXISTS (
       SELECT 1 FROM public.inventory_movements AS m
       WHERE m.reference_id = si.sale_id
         AND m.business_id = si.business_id
         AND m.product_id = si.product_id
         AND m.movement_type = 'sale'
         AND m.quantity_delta = -si.quantity
     ))::text;
`
  const line = parseSingleTextLine(await session.queryReadOnly(sql), 'deep-invariants')
  const [
    ownershipCount,
    extraOwnerBiz,
    b7aSeqStats,
    b7bSeqStats,
    invoiceFormatMismatches,
    saleLineOrKeyMismatches,
    movementBreakdown,
    unmatchedSaleMovements,
    saleItemsMissingMovement,
  ] = line.split('|')

  if (ownershipCount !== '2' || extraOwnerBiz !== '0') {
    throw new Error(
      `Track A business ownership verification failed (ownershipCount=${ownershipCount}, extraOwnerBiz=${extraOwnerBiz}).`,
    )
  }
  if (b7aSeqStats !== '1:15:15:15:15:15' || b7bSeqStats !== '1:2:2:2:2:2') {
    throw new Error(`Track A invoice continuity/uniqueness mismatch (B7A=${b7aSeqStats}, B7B=${b7bSeqStats}).`)
  }
  if (invoiceFormatMismatches !== '0' || saleLineOrKeyMismatches !== '0') {
    throw new Error(
      `Track A invoice format or line-count mismatch (format=${invoiceFormatMismatches}, lineOrKey=${saleLineOrKeyMismatches}).`,
    )
  }
  if (movementBreakdown !== '6:1:18:0' || unmatchedSaleMovements !== '0' || saleItemsMissingMovement !== '0') {
    throw new Error(
      `Track A movement integrity mismatch (breakdown=${movementBreakdown}, unmatchedMov=${unmatchedSaleMovements}, missingMov=${saleItemsMissingMovement}).`,
    )
  }
}

async function verifyResidueAndProtectedDelightsReadOnly(
  session: ReadOnlyPsqlSession,
  runId: string,
): Promise<TrackAReadOnlyVerificationReport['protectedDelightsCheck']> {
  assertVerifiedReadOnlySession(session, 'residue-and-delights')
  const phase3Like = `${PHASE3_NAMESPACE_PREFIX}%`
  const phase7Like = `${PHASE7_NAMESPACE_PREFIX}%`
  const runNoteLike = `phase7|run=${runId}|%`
  const restockNote = `phase7|run=${runId}|case=P7A-06`
  const protectedPattern = `%${PROTECTED_MANUAL_STORE_NAMES[0]}%`
  const phase7Emails = PHASE7_ACCOUNT_SPECS.map((a) => sqlTextLiteral(a.email.toLowerCase())).join(', ')

  const sql = `
SELECT
  ((SELECT pg_catalog.count(*) FROM public.businesses WHERE id::text LIKE ${sqlTextLiteral(phase3Like)})
   + (SELECT pg_catalog.count(*) FROM public.products WHERE id::text LIKE ${sqlTextLiteral(phase3Like)} OR business_id::text LIKE ${sqlTextLiteral(phase3Like)})
   + (SELECT pg_catalog.count(*) FROM public.sales WHERE id::text LIKE ${sqlTextLiteral(phase3Like)} OR business_id::text LIKE ${sqlTextLiteral(phase3Like)} OR idempotency_key::text LIKE ${sqlTextLiteral(phase3Like)})
   + (SELECT pg_catalog.count(*) FROM public.sale_items WHERE id::text LIKE ${sqlTextLiteral(phase3Like)} OR business_id::text LIKE ${sqlTextLiteral(phase3Like)})
   + (SELECT pg_catalog.count(*) FROM public.inventory_movements WHERE id::text LIKE ${sqlTextLiteral(phase3Like)} OR business_id::text LIKE ${sqlTextLiteral(phase3Like)}))::text
  || '|' ||
  ((SELECT pg_catalog.count(*) FROM public.businesses WHERE id::text LIKE ${sqlTextLiteral(phase7Like)} AND id NOT IN (${sqlTextLiteral(TRACK_A_BUSINESS_A_ID)}, ${sqlTextLiteral(TRACK_A_BUSINESS_B_ID)}))
   + (SELECT pg_catalog.count(*) FROM public.sales WHERE business_id IN (${sqlTextLiteral(TRACK_A_BUSINESS_A_ID)}, ${sqlTextLiteral(TRACK_A_BUSINESS_B_ID)}) AND COALESCE(note, '') NOT LIKE ${sqlTextLiteral(runNoteLike)})
   + (SELECT pg_catalog.count(*) FROM public.inventory_movements WHERE business_id IN (${sqlTextLiteral(TRACK_A_BUSINESS_A_ID)}, ${sqlTextLiteral(TRACK_A_BUSINESS_B_ID)}) AND movement_type = 'restock' AND COALESCE(note, '') <> ${sqlTextLiteral(restockNote)}))::text
  || '|' ||
  (SELECT pg_catalog.count(*) FROM public.businesses AS b
   WHERE pg_catalog.lower(b.store_name) LIKE ${sqlTextLiteral(protectedPattern)} AND b.is_active = true)::text
  || '|' ||
  (SELECT pg_catalog.count(*) FROM public.businesses AS b
   WHERE pg_catalog.lower(b.store_name) LIKE ${sqlTextLiteral(protectedPattern)}
     AND (b.id IN (${sqlTextLiteral(TRACK_A_BUSINESS_A_ID)}, ${sqlTextLiteral(TRACK_A_BUSINESS_B_ID)}) OR b.id::text LIKE ${sqlTextLiteral(phase7Like)}))::text
  || '|' ||
  ((SELECT pg_catalog.count(*) FROM public.sales AS s
    JOIN public.businesses AS b ON b.id = s.business_id
    LEFT JOIN public.profiles AS pf ON pf.id = s.created_by
    WHERE pg_catalog.lower(b.store_name) LIKE ${sqlTextLiteral(protectedPattern)}
      AND (
        s.idempotency_key::text LIKE ${sqlTextLiteral(phase7Like)}
        OR COALESCE(s.note, '') LIKE 'phase7|%'
        OR pg_catalog.lower(COALESCE(pf.email, '')) IN (${phase7Emails})
      ))
   + (SELECT pg_catalog.count(*) FROM public.inventory_movements AS m
      JOIN public.businesses AS b ON b.id = m.business_id
      LEFT JOIN public.profiles AS pf ON pf.id = m.created_by
      WHERE pg_catalog.lower(b.store_name) LIKE ${sqlTextLiteral(protectedPattern)}
        AND (
          COALESCE(m.reference_id::text, '') LIKE ${sqlTextLiteral(phase7Like)}
          OR COALESCE(m.note, '') LIKE 'phase7|%'
          OR COALESCE(m.note, '') LIKE 'Phase 7%'
          OR pg_catalog.lower(COALESCE(pf.email, '')) IN (${phase7Emails})
        )))::text
  || '|' ||
  (SELECT pg_catalog.count(*) FROM public.products AS p
   JOIN public.businesses AS b ON b.id = p.business_id
   WHERE pg_catalog.lower(b.store_name) LIKE ${sqlTextLiteral(protectedPattern)})::text
  || '|' ||
  (SELECT pg_catalog.count(*) FROM public.sales AS s
   JOIN public.businesses AS b ON b.id = s.business_id
   WHERE pg_catalog.lower(b.store_name) LIKE ${sqlTextLiteral(protectedPattern)})::text;
`
  const line = parseSingleTextLine(await session.queryReadOnly(sql), 'residue-and-delights')
  const [
    phase3Residue,
    untaggedTrackARows,
    delightsActiveBizCount,
    delightsPhase7Overlap,
    delightsPhase7Contamination,
    delightsProdCount,
    delightsSalesCount,
  ] = line.split('|')

  if (phase3Residue !== '0') {
    throw new Error(`Found unexpected Phase 3 (${PHASE3_NAMESPACE_PREFIX}) residue rows: ${phase3Residue}.`)
  }
  if (untaggedTrackARows !== '0') {
    throw new Error(`Found unexpected untagged Track A business/sale/restock rows: ${untaggedTrackARows}.`)
  }
  if (delightsPhase7Overlap !== '0' || delightsPhase7Contamination !== '0') {
    throw new Error(
      `Protected delights store check failed (overlap=${delightsPhase7Overlap}, contamination=${delightsPhase7Contamination}).`,
    )
  }

  return {
    zeroPhase7Contamination: true,
    zeroPhase7NamespaceOverlap: true,
    activeBusinessCount: Number.parseInt(delightsActiveBizCount, 10),
    observedProductCount: Number.parseInt(delightsProdCount, 10),
    observedSalesCount: Number.parseInt(delightsSalesCount, 10),
    historicalPreservationProven: false,
    note: 'Verified zero Phase 7 contamination or namespace overlap in delights; pre-execution delights snapshot was not recorded locally, so historical immutability against external non-Phase-7 edits is not proven by current counts alone.',
  }
}

function toReadOnlySession(session: VerifiedPsqlSession): ReadOnlyPsqlSession {
  return {
    get isIdentityVerified() {
      return session.isIdentityVerified
    },
    get pid() {
      return session.pid
    },
    get isClosed() {
      return session.isClosed
    },
    queryReadOnly: (sql, signal) => session.queryReadOnly(sql, signal),
    close: () => session.close(),
  }
}

/**
 * Executes an independent strictly read-only verification of Phase 7 Track A
 * against wpqhaudrhvbulfejmvkk without reading credential caches or running writes.
 */
export async function verifyTrackAReadOnly(
  deps: TrackAReadOnlyVerifierDeps = {},
): Promise<TrackAReadOnlyVerificationReport> {
  const runId = deps.runId ?? DEFAULT_EXPECTED_TRACK_A_RUN_ID
  const registryDir = deps.registryDir ?? DEFAULT_TRACK_A_REGISTRY_DIR

  try {
    const registryStates = loadRunRegistryStatesReadOnly(registryDir)
    const { expectedSubRunsVerified, winningConflictQty: registryWinnerQty } =
      validateCompletedTrackARegistryReadOnly(registryStates, runId)

    const openReadOnlySession: (label: string, signal?: AbortSignal) => Promise<ReadOnlyPsqlSession> =
      deps.openReadOnlySession ??
      (async (label, signal) => {
        const verified = await VerifiedPsqlSession.open({
          postgresEnv: deps.postgresEnv ?? process.env,
          psqlPath: deps.psqlPath,
          signal,
          label,
        })
        return toReadOnlySession(verified)
      })

    const checkSession = await openReadOnlySession('track-a-readonly-audit')
    let winningConflictQty: 1 | 2
    let delightsCheck: TrackAReadOnlyVerificationReport['protectedDelightsCheck']
    try {
      winningConflictQty = await queryDbWinningConflictQtyReadOnly(checkSession, registryWinnerQty)
      await verifyTrackADeepInvariantsReadOnly(checkSession)
      delightsCheck = await verifyResidueAndProtectedDelightsReadOnly(checkSession, runId)
    } finally {
      await checkSession.close()
    }

    // Reuses trackAFinalVerify.verifyFinalTrackAState() directly with a strictly read-only session opener.
    const bulkStock = await verifyFinalTrackAState(openReadOnlySession, winningConflictQty)

    return {
      ok: true,
      mode: 'read_only',
      projectRef: ISOLATED_PROJECT_REF,
      serverIdentityVerified: true,
      runId,
      registryVerified: {
        totalRunFiles: registryStates.length,
        expectedSubRunsVerified,
        p7a04WinningConflictQty: winningConflictQty,
        allCompletedWithoutAmbiguity: true,
      },
      persistentBoundsVerified: {
        businesses: TRACK_A_PERSISTENT_BOUNDS.businesses,
        products: TRACK_A_PERSISTENT_BOUNDS.products,
        counters: TRACK_A_PERSISTENT_BOUNDS.counters,
        seqB7A: TRACK_A_PERSISTENT_BOUNDS.expectedSeqB7A,
        seqB7B: TRACK_A_PERSISTENT_BOUNDS.expectedSeqB7B,
        sales: TRACK_A_PERSISTENT_BOUNDS.maxSales,
        saleItems: TRACK_A_PERSISTENT_BOUNDS.maxSaleItems,
        totalMovements: TRACK_A_PERSISTENT_BOUNDS.maxTotalMovements,
        p7aBulkFinalStock: bulkStock,
        p7aScarceStock: '2.000',
        p7aRev1Stock: '53.000',
        p7aRev2Stock: '49.000',
        p7aInactiveStock: '5.000',
        p7aZeroStock: '0.000',
        p7bItemStock: '96.000',
      },
      relationalInvariantsVerified: {
        ownershipVerified: true,
        invoiceContinuityAndUniquenessVerified: true,
        saleAndLineTotalsVerified: true,
        movementLinkageVerified: true,
        zeroPhase3Residue: true,
        zeroUntaggedTrackARecords: true,
      },
      protectedDelightsCheck: delightsCheck,
    }
  } catch (err: unknown) {
    if (err instanceof Error) {
      const redacted = redactSensitiveText(err.message)
      if (redacted !== err.message) {
        err.message = redacted
      }
      throw err
    }
    return Promise.reject(new Error(redactSensitiveText(String(err))))
  }
}

const isCliEntry =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href

if (isCliEntry) {
  verifyTrackAReadOnly()
    .then((report) => {
      process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
    })
    .catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err)
      process.stderr.write(`STOP: ${redactSensitiveText(msg)}\n`)
      process.exitCode = 1
    })
}
