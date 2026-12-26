// Persistent Blind Pitch Marketplace & Owner Approvals service.
// Contract: supabase/migrations/025_blind_pitch_and_owner_approvals.sql.
//
// Security invariants:
// - All writes go exclusively through the five Migration 025 SECURITY DEFINER RPCs.
// - No direct table INSERT, UPDATE, UPSERT, or DELETE methods exist on MarketplaceClient.
// - Investor pitch queries omit internal business_id and zero PII columns exist on blind_pitches.
// - Disclosed business identity is fetched exclusively through get_disclosed_pitch_identity
//   after server-verified owner consent — never via direct reads on public.businesses.
// - Never falls back to fake or static sample marketplace data.

import type { SupabaseClient } from '@supabase/supabase-js'
import {
  PERSISTENT_PITCH_SECTORS,
  type DecidePitchInterestInput,
  type DisclosedPitchIdentity,
  type ExpressPitchInterestInput,
  type InterestRequestStatus,
  type InvestorSubmittedInterestRecord,
  type MarketplaceError,
  type MarketplaceErrorKind,
  type MarketplaceResult,
  type PersistentInterestRequest,
  type PersistentPitchSector,
  type PitchDisclosureConsentRecord,
  type PublishedBlindPitch,
  type RetailerBlindPitch,
  type SetBlindPitchPublishedInput,
  type UpsertBlindPitchInput,
} from '../types/marketplace.ts'

// ---------------------------------------------------------------------------
// Minimal Supabase Client Contract (SELECT-only reads + 5 approved RPCs)
// ---------------------------------------------------------------------------

export interface MarketplacePostgrestResponse {
  readonly data: unknown
  readonly error: unknown
  readonly status?: number
}

export interface MarketplaceFilterBuilder
  extends PromiseLike<MarketplacePostgrestResponse> {
  eq(column: string, value: string | boolean): MarketplaceFilterBuilder
  order(
    column: string,
    options: { ascending: boolean },
  ): MarketplaceFilterBuilder
  limit(count: number): MarketplaceFilterBuilder
  maybeSingle(): PromiseLike<MarketplacePostgrestResponse>
}

export type MarketplaceRpcName =
  | 'upsert_blind_pitch'
  | 'set_blind_pitch_published'
  | 'express_pitch_interest'
  | 'decide_pitch_interest'
  | 'get_disclosed_pitch_identity'

export type MarketplaceTableName =
  | 'blind_pitches'
  | 'investor_interest_requests'
  | 'pitch_disclosure_consents'

export interface MarketplaceClient {
  rpc(
    fn: MarketplaceRpcName,
    args: Record<string, unknown>,
  ): PromiseLike<MarketplacePostgrestResponse>
  from(table: MarketplaceTableName): {
    select(columns: string): MarketplaceFilterBuilder
  }
}

/** Adapts the app's Supabase client (or null when unconfigured). */
export function asMarketplaceClient(
  client: SupabaseClient | null,
): MarketplaceClient | null {
  return client as unknown as MarketplaceClient | null
}

// ---------------------------------------------------------------------------
// Explicit Column Allowlists (zero PII on published pitches)
// ---------------------------------------------------------------------------

export const PUBLISHED_PITCH_SELECT_COLUMNS =
  'id, pitch_code, sector, sector_title, coarse_location, annual_revenue_range, ebitda_margin_label, growth_opportunity, raise_amount_inr, raise_structure_label, default_ticket_amount_inr, is_published, published_at, created_at, updated_at'

export const RETAILER_PITCH_SELECT_COLUMNS =
  'id, business_id, pitch_code, sector, sector_title, coarse_location, annual_revenue_range, ebitda_margin_label, growth_opportunity, raise_amount_inr, raise_structure_label, default_ticket_amount_inr, is_published, published_at, created_at, updated_at'

export const INTEREST_REQUEST_SELECT_COLUMNS =
  'id, pitch_id, business_id, pitch_code, target_pitch_title, investor_user_id, investor_name, investor_firm, proposed_amount_inr, proposed_terms_summary, thesis, status, idempotency_key, decision_idempotency_key, decided_at, created_at, updated_at'

export const INVESTOR_INTEREST_REQUEST_SELECT_COLUMNS =
  'id, pitch_id, pitch_code, target_pitch_title, investor_user_id, investor_name, investor_firm, proposed_amount_inr, proposed_terms_summary, thesis, status, idempotency_key, decision_idempotency_key, decided_at, created_at, updated_at'

export const DISCLOSURE_CONSENT_SELECT_COLUMNS =
  'id, request_id, pitch_id, business_id, investor_user_id, consent_version, consent_statement, granted_at'

export const DEFAULT_CONSENT_VERSION = 'v1-2026-12'

const MIN_AMOUNT_INR = 50_000
const MAX_AMOUNT_INR = 500_000_000
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const INTEREST_STATUSES: readonly InterestRequestStatus[] = [
  'pending',
  'approved_disclosure',
  'rejected',
]

// ---------------------------------------------------------------------------
// Error Normalization
// ---------------------------------------------------------------------------

const NOT_INSTALLED_CODES = new Set(['42P01', '42883', 'PGRST202', 'PGRST205'])
const BUSY_CODES = new Set(['55P03', '40P01', '40001', '57014'])
const SESSION_CODES = new Set(['PGRST301', 'PGRST302', 'PGRST303'])

const DEFAULT_ERROR_MESSAGES: Readonly<Record<MarketplaceErrorKind, string>> = {
  not_configured:
    'Supabase is not configured. Check your deployment environment settings.',
  unauthenticated: 'Your session has expired. Sign in again to continue.',
  access_denied: 'You do not have permission to perform this marketplace action.',
  validation: 'Some details were not accepted. Check the form and try again.',
  not_found: 'The requested pitch or interest record was not found.',
  duplicate_interest: 'You have already submitted interest for this pitch.',
  idempotency_conflict:
    'This request key was already used with different details. Refresh and try again.',
  state_conflict:
    'This interest request has already been decided and cannot be changed.',
  consent_required:
    'Explicit owner consent is required before approving identity disclosure.',
  disclosure_unavailable:
    'Disclosed business identity is not available until the owner grants explicit consent.',
  busy: 'Another marketplace update is in progress. Wait a moment and try again.',
  not_installed:
    'Blind Pitch Marketplace database tables or RPCs are not available yet.',
  unconfirmed:
    'We could not confirm whether this action was saved. Retry safely with the same form.',
  unknown: 'Unable to complete the marketplace request. Please try again.',
}

function makeError(
  kind: MarketplaceErrorKind,
  message?: string,
  meta?: { code?: string | null; httpStatus?: number | null },
): MarketplaceError {
  return {
    kind,
    message: message ?? DEFAULT_ERROR_MESSAGES[kind],
    code: meta?.code ?? null,
    httpStatus: meta?.httpStatus ?? null,
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function mapMarketplaceError(
  error: unknown,
  status: number | undefined,
  action: 'read' | 'write',
): MarketplaceError {
  const httpStatus =
    typeof status === 'number' && Number.isInteger(status) ? status : null
  const record = isPlainObject(error) ? error : {}
  const code = typeof record.code === 'string' ? record.code : ''
  const rawMessage =
    typeof record.message === 'string'
      ? record.message
      : error instanceof Error
        ? error.message
        : ''
  const lower = rawMessage.toLowerCase()
  const meta = { code: code || null, httpStatus }

  if (NOT_INSTALLED_CODES.has(code)) {
    return makeError('not_installed', undefined, meta)
  }
  if (SESSION_CODES.has(code) || httpStatus === 401) {
    return makeError('unauthenticated', undefined, meta)
  }
  if (BUSY_CODES.has(code)) {
    return makeError('busy', undefined, meta)
  }
  if (code === '23505' || lower.includes('already submitted interest')) {
    return makeError('duplicate_interest', undefined, meta)
  }
  if (code === 'P0002') {
    return makeError('not_found', rawMessage || undefined, meta)
  }
  if (code === '22023') {
    if (lower.includes('idempotency key already used')) {
      return makeError('idempotency_conflict', undefined, meta)
    }
    if (lower.includes('explicit owner consent is required')) {
      return makeError('consent_required', undefined, meta)
    }
    return makeError('validation', rawMessage || undefined, meta)
  }
  if (code === '23514' || code.startsWith('22')) {
    return makeError('validation', rawMessage || undefined, meta)
  }
  if (code === '42501') {
    if (lower.includes('disclosed business identity is not available')) {
      return makeError('disclosure_unavailable', undefined, meta)
    }
    if (
      lower.includes('already been decided') ||
      lower.includes('decision is final')
    ) {
      return makeError('state_conflict', undefined, meta)
    }
    if (lower.includes('authentication required')) {
      return makeError('unauthenticated', undefined, meta)
    }
    return makeError('access_denied', rawMessage || undefined, meta)
  }

  if (code !== '') {
    return makeError('unknown', undefined, meta)
  }
  if (action === 'write') {
    return makeError('unconfirmed', undefined, meta)
  }
  return makeError('unknown', undefined, meta)
}

// ---------------------------------------------------------------------------
// Row Parsers & Validators
// ---------------------------------------------------------------------------

function isUuid(value: string): boolean {
  return UUID_RE.test(value)
}

function requiredString(row: Record<string, unknown>, key: string): string {
  const value = row[key]
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`Invalid or missing string column: ${key}`)
  }
  return value
}

function optionalString(
  row: Record<string, unknown>,
  key: string,
): string | null {
  const value = row[key]
  if (value === null || value === undefined) return null
  if (typeof value !== 'string') {
    throw new Error(`Invalid optional string column: ${key}`)
  }
  return value
}

function requiredFiniteNumber(
  row: Record<string, unknown>,
  key: string,
): number {
  const raw = row[key]
  const parsed = typeof raw === 'number' ? raw : Number(raw)
  if (!Number.isFinite(parsed)) {
    throw new Error(`Invalid numeric column: ${key}`)
  }
  return parsed
}

function requiredBoolean(row: Record<string, unknown>, key: string): boolean {
  const value = row[key]
  if (typeof value !== 'boolean') {
    throw new Error(`Invalid boolean column: ${key}`)
  }
  return value
}

function parseSector(row: Record<string, unknown>): PersistentPitchSector {
  const value = requiredString(row, 'sector')
  if (!(PERSISTENT_PITCH_SECTORS as readonly string[]).includes(value)) {
    throw new Error(`Invalid pitch sector: ${value}`)
  }
  return value as PersistentPitchSector
}

function parseInterestStatus(
  row: Record<string, unknown>,
): InterestRequestStatus {
  const value = requiredString(row, 'status')
  if (!(INTEREST_STATUSES as readonly string[]).includes(value)) {
    throw new Error(`Invalid interest status: ${value}`)
  }
  return value as InterestRequestStatus
}

function mapPublishedPitch(raw: unknown): PublishedBlindPitch {
  if (!isPlainObject(raw)) {
    throw new Error('Malformed blind pitch row')
  }
  const isPublished = requiredBoolean(raw, 'is_published')
  if (!isPublished) {
    throw new Error('Unpublished pitch returned in published marketplace query')
  }
  return {
    id: requiredString(raw, 'id'),
    pitchCode: requiredString(raw, 'pitch_code'),
    sector: parseSector(raw),
    sectorTitle: requiredString(raw, 'sector_title'),
    coarseLocation: requiredString(raw, 'coarse_location'),
    annualRevenueRange: requiredString(raw, 'annual_revenue_range'),
    ebitdaMarginLabel: requiredString(raw, 'ebitda_margin_label'),
    growthOpportunity: requiredString(raw, 'growth_opportunity'),
    raiseAmountInr: requiredFiniteNumber(raw, 'raise_amount_inr'),
    raiseStructureLabel: requiredString(raw, 'raise_structure_label'),
    defaultTicketAmountInr: requiredFiniteNumber(
      raw,
      'default_ticket_amount_inr',
    ),
    isPublished: true,
    publishedAt: optionalString(raw, 'published_at'),
    createdAt: requiredString(raw, 'created_at'),
    updatedAt: requiredString(raw, 'updated_at'),
  }
}

function mapRetailerPitch(raw: unknown): RetailerBlindPitch {
  if (!isPlainObject(raw)) {
    throw new Error('Malformed retailer blind pitch row')
  }
  return {
    id: requiredString(raw, 'id'),
    businessId: requiredString(raw, 'business_id'),
    pitchCode: requiredString(raw, 'pitch_code'),
    sector: parseSector(raw),
    sectorTitle: requiredString(raw, 'sector_title'),
    coarseLocation: requiredString(raw, 'coarse_location'),
    annualRevenueRange: requiredString(raw, 'annual_revenue_range'),
    ebitdaMarginLabel: requiredString(raw, 'ebitda_margin_label'),
    growthOpportunity: requiredString(raw, 'growth_opportunity'),
    raiseAmountInr: requiredFiniteNumber(raw, 'raise_amount_inr'),
    raiseStructureLabel: requiredString(raw, 'raise_structure_label'),
    defaultTicketAmountInr: requiredFiniteNumber(
      raw,
      'default_ticket_amount_inr',
    ),
    isPublished: requiredBoolean(raw, 'is_published'),
    publishedAt: optionalString(raw, 'published_at'),
    createdAt: requiredString(raw, 'created_at'),
    updatedAt: requiredString(raw, 'updated_at'),
  }
}

function mapInterestRequest(raw: unknown): PersistentInterestRequest {
  if (!isPlainObject(raw)) {
    throw new Error('Malformed investor interest request row')
  }
  return {
    id: requiredString(raw, 'id'),
    pitchId: requiredString(raw, 'pitch_id'),
    businessId: requiredString(raw, 'business_id'),
    pitchCode: requiredString(raw, 'pitch_code'),
    targetPitchTitle: requiredString(raw, 'target_pitch_title'),
    investorUserId: requiredString(raw, 'investor_user_id'),
    investorName: requiredString(raw, 'investor_name'),
    investorFirm: requiredString(raw, 'investor_firm'),
    proposedAmountInr: requiredFiniteNumber(raw, 'proposed_amount_inr'),
    proposedTermsSummary: requiredString(raw, 'proposed_terms_summary'),
    thesis: requiredString(raw, 'thesis'),
    status: parseInterestStatus(raw),
    idempotencyKey: requiredString(raw, 'idempotency_key'),
    decisionIdempotencyKey: optionalString(raw, 'decision_idempotency_key'),
    decidedAt: optionalString(raw, 'decided_at'),
    createdAt: requiredString(raw, 'created_at'),
    updatedAt: requiredString(raw, 'updated_at'),
  }
}

function mapInvestorSubmittedInterest(
  raw: unknown,
): InvestorSubmittedInterestRecord {
  if (!isPlainObject(raw)) {
    throw new Error('Malformed investor submitted interest row')
  }
  return {
    id: requiredString(raw, 'id'),
    pitchId: requiredString(raw, 'pitch_id'),
    pitchCode: requiredString(raw, 'pitch_code'),
    targetPitchTitle: requiredString(raw, 'target_pitch_title'),
    investorUserId: requiredString(raw, 'investor_user_id'),
    investorName: requiredString(raw, 'investor_name'),
    investorFirm: requiredString(raw, 'investor_firm'),
    proposedAmountInr: requiredFiniteNumber(raw, 'proposed_amount_inr'),
    proposedTermsSummary: requiredString(raw, 'proposed_terms_summary'),
    thesis: requiredString(raw, 'thesis'),
    status: parseInterestStatus(raw),
    idempotencyKey: requiredString(raw, 'idempotency_key'),
    decisionIdempotencyKey: optionalString(raw, 'decision_idempotency_key'),
    decidedAt: optionalString(raw, 'decided_at'),
    createdAt: requiredString(raw, 'created_at'),
    updatedAt: requiredString(raw, 'updated_at'),
  }
}

function mapDisclosureConsent(raw: unknown): PitchDisclosureConsentRecord {
  if (!isPlainObject(raw)) {
    throw new Error('Malformed disclosure consent row')
  }
  return {
    id: requiredString(raw, 'id'),
    requestId: requiredString(raw, 'request_id'),
    pitchId: requiredString(raw, 'pitch_id'),
    businessId: requiredString(raw, 'business_id'),
    investorUserId: requiredString(raw, 'investor_user_id'),
    consentVersion: requiredString(raw, 'consent_version'),
    consentStatement: requiredString(raw, 'consent_statement'),
    grantedAt: requiredString(raw, 'granted_at'),
  }
}

function mapDisclosedIdentity(raw: unknown): DisclosedPitchIdentity {
  const row = Array.isArray(raw) ? raw[0] : raw
  if (!isPlainObject(row)) {
    throw new Error('Malformed disclosed identity response')
  }
  return {
    requestId: requiredString(row, 'request_id'),
    pitchCode: requiredString(row, 'pitch_code'),
    storeName: requiredString(row, 'store_name'),
    legalName: optionalString(row, 'legal_name'),
    ownerName: optionalString(row, 'owner_name'),
    city: optionalString(row, 'city'),
    state: optionalString(row, 'state'),
    address: optionalString(row, 'address'),
    contactEmail: optionalString(row, 'contact_email'),
    contactPhone: optionalString(row, 'contact_phone'),
    consentVersion: requiredString(row, 'consent_version'),
    consentGrantedAt: requiredString(row, 'consent_granted_at'),
  }
}

// ---------------------------------------------------------------------------
// Internal Query / RPC Runner
// ---------------------------------------------------------------------------

async function runRpc<T>(
  client: MarketplaceClient | null,
  fn: MarketplaceRpcName,
  args: Record<string, unknown>,
  map: (data: unknown) => T,
  action: 'read' | 'write',
): Promise<MarketplaceResult<T>> {
  if (!client) {
    return { ok: false, error: makeError('not_configured') }
  }
  try {
    const response = await client.rpc(fn, args)
    if (!isPlainObject(response)) {
      return {
        ok: false,
        error: makeError(action === 'write' ? 'unconfirmed' : 'unknown'),
      }
    }
    if (response.error) {
      return {
        ok: false,
        error: mapMarketplaceError(response.error, response.status, action),
      }
    }
    if (
      response.data === null ||
      response.data === undefined ||
      (Array.isArray(response.data) && response.data.length === 0)
    ) {
      return {
        ok: false,
        error: makeError(
          fn === 'get_disclosed_pitch_identity'
            ? 'disclosure_unavailable'
            : 'not_found',
        ),
      }
    }
    return { ok: true, value: map(response.data) }
  } catch (err: unknown) {
    return {
      ok: false,
      error: mapMarketplaceError(err, 0, action),
    }
  }
}

// ---------------------------------------------------------------------------
// A. Retailer Operations
// ---------------------------------------------------------------------------

/** Fetches the authenticated retailer's blind pitch for a business, or null if none exists yet. */
export async function fetchRetailerBlindPitch(
  client: MarketplaceClient | null,
  businessId: string,
): Promise<MarketplaceResult<RetailerBlindPitch | null>> {
  if (!client) return { ok: false, error: makeError('not_configured') }
  if (!isUuid(businessId)) {
    return {
      ok: false,
      error: makeError('validation', 'Valid businessId is required.'),
    }
  }
  try {
    const response = await client
      .from('blind_pitches')
      .select(RETAILER_PITCH_SELECT_COLUMNS)
      .eq('business_id', businessId)
      .maybeSingle()

    if (!isPlainObject(response)) {
      return { ok: false, error: makeError('unknown') }
    }
    if (response.error) {
      return {
        ok: false,
        error: mapMarketplaceError(response.error, response.status, 'read'),
      }
    }
    if (response.data === null || response.data === undefined) {
      return { ok: true, value: null }
    }
    return { ok: true, value: mapRetailerPitch(response.data) }
  } catch (err: unknown) {
    return { ok: false, error: mapMarketplaceError(err, 0, 'read') }
  }
}

/**
 * Creates or updates a retailer's anonymized blind pitch via upsert_blind_pitch RPC.
 *
 * Callers editing an existing pitch must explicitly pass its current `isPublished` state so edits
 * never accidentally unpublish an active pitch. Use `setBlindPitchPublished` (not `upsertBlindPitch`)
 * to transition a pitch between draft and published states.
 */
export async function upsertBlindPitch(
  client: MarketplaceClient | null,
  input: UpsertBlindPitchInput,
): Promise<MarketplaceResult<RetailerBlindPitch>> {
  if (!client) return { ok: false, error: makeError('not_configured') }
  if (!isUuid(input.businessId)) {
    return {
      ok: false,
      error: makeError('validation', 'Valid businessId is required.'),
    }
  }
  if (typeof input.isPublished !== 'boolean') {
    return {
      ok: false,
      error: makeError(
        'validation',
        'Explicit isPublished boolean is required when saving a blind pitch.',
      ),
    }
  }

  const isPublished = input.isPublished
  if (isPublished && input.explicitOptInConfirmed !== true) {
    return {
      ok: false,
      error: makeError(
        'validation',
        'Explicit retailer opt-in confirmation is required before publishing a blind pitch.',
      ),
    }
  }

  const sectorTitle = input.sectorTitle.trim()
  const coarseLocation = input.coarseLocation.trim()
  const annualRevenueRange = input.annualRevenueRange.trim()
  const ebitdaMarginLabel = input.ebitdaMarginLabel.trim()
  const growthOpportunity = input.growthOpportunity.trim()
  const raiseStructureLabel = input.raiseStructureLabel.trim()

  if (sectorTitle.length < 2 || sectorTitle.length > 120) {
    return {
      ok: false,
      error: makeError(
        'validation',
        'Pitch title must be between 2 and 120 characters.',
      ),
    }
  }
  if (coarseLocation.length < 2 || coarseLocation.length > 100) {
    return {
      ok: false,
      error: makeError(
        'validation',
        'Coarse location must be between 2 and 100 characters.',
      ),
    }
  }
  if (annualRevenueRange.length < 2 || annualRevenueRange.length > 60) {
    return {
      ok: false,
      error: makeError(
        'validation',
        'Annual revenue range must be between 2 and 60 characters.',
      ),
    }
  }
  if (ebitdaMarginLabel.length < 2 || ebitdaMarginLabel.length > 60) {
    return {
      ok: false,
      error: makeError(
        'validation',
        'EBITDA margin label must be between 2 and 60 characters.',
      ),
    }
  }
  if (growthOpportunity.length < 10 || growthOpportunity.length > 400) {
    return {
      ok: false,
      error: makeError(
        'validation',
        'Growth opportunity must be between 10 and 400 characters.',
      ),
    }
  }
  if (raiseStructureLabel.length < 2 || raiseStructureLabel.length > 80) {
    return {
      ok: false,
      error: makeError(
        'validation',
        'Raise structure label must be between 2 and 80 characters.',
      ),
    }
  }
  if (
    !Number.isFinite(input.raiseAmountInr) ||
    input.raiseAmountInr < MIN_AMOUNT_INR ||
    input.raiseAmountInr > MAX_AMOUNT_INR
  ) {
    return {
      ok: false,
      error: makeError(
        'validation',
        'Raise amount must be between ₹50,000 and ₹50,00,00,000.',
      ),
    }
  }
  if (
    !Number.isFinite(input.defaultTicketAmountInr) ||
    input.defaultTicketAmountInr < MIN_AMOUNT_INR ||
    input.defaultTicketAmountInr > input.raiseAmountInr
  ) {
    return {
      ok: false,
      error: makeError(
        'validation',
        'Default ticket size must be between ₹50,000 and the raise amount.',
      ),
    }
  }

  return runRpc(
    client,
    'upsert_blind_pitch',
    {
      p_business_id: input.businessId,
      p_sector_title: sectorTitle,
      p_coarse_location: coarseLocation,
      p_annual_revenue_range: annualRevenueRange,
      p_ebitda_margin_label: ebitdaMarginLabel,
      p_growth_opportunity: growthOpportunity,
      p_raise_amount_inr: Math.round(input.raiseAmountInr * 100) / 100,
      p_raise_structure_label: raiseStructureLabel,
      p_default_ticket_amount_inr:
        Math.round(input.defaultTicketAmountInr * 100) / 100,
      p_is_published: isPublished,
    },
    mapRetailerPitch,
    'write',
  )
}

/** Publishes or unpublishes a retailer's blind pitch exclusively via set_blind_pitch_published RPC. */
export async function setBlindPitchPublished(
  client: MarketplaceClient | null,
  input: SetBlindPitchPublishedInput,
): Promise<MarketplaceResult<RetailerBlindPitch>> {
  if (!client) return { ok: false, error: makeError('not_configured') }
  if (!isUuid(input.businessId)) {
    return {
      ok: false,
      error: makeError('validation', 'Valid businessId is required.'),
    }
  }
  if (input.isPublished && input.explicitOptInConfirmed !== true) {
    return {
      ok: false,
      error: makeError(
        'validation',
        'Explicit retailer opt-in confirmation is required before publishing a blind pitch.',
      ),
    }
  }

  return runRpc(
    client,
    'set_blind_pitch_published',
    {
      p_business_id: input.businessId,
      p_is_published: input.isPublished,
    },
    mapRetailerPitch,
    'write',
  )
}

// ---------------------------------------------------------------------------
// B. Investor Operations
// ---------------------------------------------------------------------------

/** Fetches genuinely published, active anonymized pitches for investors. Never returns fake fallback data. */
export async function fetchPublishedBlindPitches(
  client: MarketplaceClient | null,
  options?: { readonly sector?: PersistentPitchSector; readonly limit?: number },
): Promise<MarketplaceResult<readonly PublishedBlindPitch[]>> {
  if (!client) return { ok: false, error: makeError('not_configured') }
  try {
    let query = client
      .from('blind_pitches')
      .select(PUBLISHED_PITCH_SELECT_COLUMNS)
      .eq('is_published', true)

    if (options?.sector) {
      query = query.eq('sector', options.sector)
    }
    query = query.order('updated_at', { ascending: false })
    if (
      typeof options?.limit === 'number' &&
      Number.isInteger(options.limit) &&
      options.limit > 0
    ) {
      query = query.limit(options.limit)
    }

    const response = await query
    if (!isPlainObject(response)) {
      return { ok: false, error: makeError('unknown') }
    }
    if (response.error) {
      return {
        ok: false,
        error: mapMarketplaceError(response.error, response.status, 'read'),
      }
    }
    if (!Array.isArray(response.data)) {
      return {
        ok: false,
        error: makeError(
          'unknown',
          'Unexpected response format from marketplace query.',
        ),
      }
    }
    return { ok: true, value: response.data.map(mapPublishedPitch) }
  } catch (err: unknown) {
    return { ok: false, error: mapMarketplaceError(err, 0, 'read') }
  }
}

/** Fetches the authenticated investor's submitted interest requests (omits internal business_id), newest first. */
export async function fetchInvestorInterestRequests(
  client: MarketplaceClient | null,
): Promise<MarketplaceResult<readonly InvestorSubmittedInterestRecord[]>> {
  if (!client) return { ok: false, error: makeError('not_configured') }
  try {
    const response = await client
      .from('investor_interest_requests')
      .select(INVESTOR_INTEREST_REQUEST_SELECT_COLUMNS)
      .order('created_at', { ascending: false })

    if (!isPlainObject(response)) {
      return { ok: false, error: makeError('unknown') }
    }
    if (response.error) {
      return {
        ok: false,
        error: mapMarketplaceError(response.error, response.status, 'read'),
      }
    }
    if (!Array.isArray(response.data)) {
      return {
        ok: false,
        error: makeError(
          'unknown',
          'Unexpected response format from marketplace query.',
        ),
      }
    }
    return { ok: true, value: response.data.map(mapInvestorSubmittedInterest) }
  } catch (err: unknown) {
    return { ok: false, error: mapMarketplaceError(err, 0, 'read') }
  }
}

/** Submits a persistent, idempotent investor interest request via express_pitch_interest RPC. */
export async function expressPitchInterest(
  client: MarketplaceClient | null,
  input: ExpressPitchInterestInput,
): Promise<MarketplaceResult<PersistentInterestRequest>> {
  if (!client) return { ok: false, error: makeError('not_configured') }
  if (!isUuid(input.idempotencyKey)) {
    return {
      ok: false,
      error: makeError('validation', 'Valid idempotencyKey UUID is required.'),
    }
  }
  if (!isUuid(input.pitchId)) {
    return {
      ok: false,
      error: makeError('validation', 'Valid pitchId UUID is required.'),
    }
  }
  if (
    !Number.isFinite(input.proposedAmountInr) ||
    input.proposedAmountInr < MIN_AMOUNT_INR ||
    input.proposedAmountInr > MAX_AMOUNT_INR
  ) {
    return {
      ok: false,
      error: makeError(
        'validation',
        'Proposed amount must be between ₹50,000 and ₹50,00,00,000.',
      ),
    }
  }
  const thesis = input.thesis.trim()
  if (thesis.length < 15 || thesis.length > 1000) {
    return {
      ok: false,
      error: makeError(
        'validation',
        'Investment thesis must be between 15 and 1000 characters.',
      ),
    }
  }

  return runRpc(
    client,
    'express_pitch_interest',
    {
      p_idempotency_key: input.idempotencyKey,
      p_pitch_id: input.pitchId,
      p_proposed_amount_inr: Math.round(input.proposedAmountInr * 100) / 100,
      p_thesis: thesis,
    },
    mapInterestRequest,
    'write',
  )
}

// ---------------------------------------------------------------------------
// C. Owner Approval & Consent-Gated Disclosure Operations
// ---------------------------------------------------------------------------

/** Fetches incoming investor interest requests for the authenticated retailer's business. */
export async function fetchRetailerIncomingRequests(
  client: MarketplaceClient | null,
  businessId: string,
): Promise<MarketplaceResult<readonly PersistentInterestRequest[]>> {
  if (!client) return { ok: false, error: makeError('not_configured') }
  if (!isUuid(businessId)) {
    return {
      ok: false,
      error: makeError('validation', 'Valid businessId is required.'),
    }
  }
  try {
    const response = await client
      .from('investor_interest_requests')
      .select(INTEREST_REQUEST_SELECT_COLUMNS)
      .eq('business_id', businessId)
      .order('created_at', { ascending: false })

    if (!isPlainObject(response)) {
      return { ok: false, error: makeError('unknown') }
    }
    if (response.error) {
      return {
        ok: false,
        error: mapMarketplaceError(response.error, response.status, 'read'),
      }
    }
    if (!Array.isArray(response.data)) {
      return {
        ok: false,
        error: makeError(
          'unknown',
          'Unexpected response format from marketplace query.',
        ),
      }
    }
    return { ok: true, value: response.data.map(mapInterestRequest) }
  } catch (err: unknown) {
    return { ok: false, error: mapMarketplaceError(err, 0, 'read') }
  }
}

/** Approves (with explicit owner consent) or rejects a pending request via decide_pitch_interest RPC. */
export async function decidePitchInterest(
  client: MarketplaceClient | null,
  input: DecidePitchInterestInput,
): Promise<MarketplaceResult<PersistentInterestRequest>> {
  if (!client) return { ok: false, error: makeError('not_configured') }
  if (!isUuid(input.idempotencyKey)) {
    return {
      ok: false,
      error: makeError('validation', 'Valid idempotencyKey UUID is required.'),
    }
  }
  if (!isUuid(input.requestId)) {
    return {
      ok: false,
      error: makeError('validation', 'Valid requestId UUID is required.'),
    }
  }
  if (
    input.decision !== 'approved_disclosure' &&
    input.decision !== 'rejected'
  ) {
    return {
      ok: false,
      error: makeError(
        'validation',
        'Decision must be approved_disclosure or rejected.',
      ),
    }
  }
  if (input.decision === 'approved_disclosure' && input.consentAccepted !== true) {
    return {
      ok: false,
      error: makeError('consent_required'),
    }
  }

  const consentVersion = (input.consentVersion ?? DEFAULT_CONSENT_VERSION).trim()
  if (
    input.decision === 'approved_disclosure' &&
    (consentVersion.length < 2 || consentVersion.length > 40)
  ) {
    return {
      ok: false,
      error: makeError(
        'validation',
        'Consent version must be between 2 and 40 characters.',
      ),
    }
  }

  return runRpc(
    client,
    'decide_pitch_interest',
    {
      p_idempotency_key: input.idempotencyKey,
      p_request_id: input.requestId,
      p_decision: input.decision,
      p_consent_accepted:
        input.decision === 'approved_disclosure' ? true : false,
      p_consent_version: consentVersion,
    },
    mapInterestRequest,
    'write',
  )
}

/** Fetches consent audit records visible to the authenticated owner or consented investor. */
export async function fetchDisclosureConsents(
  client: MarketplaceClient | null,
  businessId?: string,
): Promise<MarketplaceResult<readonly PitchDisclosureConsentRecord[]>> {
  if (!client) return { ok: false, error: makeError('not_configured') }
  if (businessId !== undefined && !isUuid(businessId)) {
    return {
      ok: false,
      error: makeError('validation', 'Valid businessId is required.'),
    }
  }
  try {
    let query = client
      .from('pitch_disclosure_consents')
      .select(DISCLOSURE_CONSENT_SELECT_COLUMNS)

    if (businessId) {
      query = query.eq('business_id', businessId)
    }
    query = query.order('granted_at', { ascending: false })

    const response = await query
    if (!isPlainObject(response)) {
      return { ok: false, error: makeError('unknown') }
    }
    if (response.error) {
      return {
        ok: false,
        error: mapMarketplaceError(response.error, response.status, 'read'),
      }
    }
    if (!Array.isArray(response.data)) {
      return {
        ok: false,
        error: makeError(
          'unknown',
          'Unexpected response format from marketplace query.',
        ),
      }
    }
    return { ok: true, value: response.data.map(mapDisclosureConsent) }
  } catch (err: unknown) {
    return { ok: false, error: mapMarketplaceError(err, 0, 'read') }
  }
}

/**
 * Fetches verified disclosed business identity exclusively via get_disclosed_pitch_identity RPC.
 * Never reveals identity unless the owner has recorded explicit consent server-side.
 */
export async function getDisclosedPitchIdentity(
  client: MarketplaceClient | null,
  requestId: string,
): Promise<MarketplaceResult<DisclosedPitchIdentity>> {
  if (!client) return { ok: false, error: makeError('not_configured') }
  if (!isUuid(requestId)) {
    return {
      ok: false,
      error: makeError('validation', 'Valid requestId UUID is required.'),
    }
  }

  return runRpc(
    client,
    'get_disclosed_pitch_identity',
    { p_request_id: requestId },
    mapDisclosedIdentity,
    'read',
  )
}
