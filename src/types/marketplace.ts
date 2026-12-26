export type PitchSector =
  | 'all'
  | 'fmcg_kirana'
  | 'pharmacy_wellness'
  | 'electronics'
  | 'apparel'

export type InterestRequestStatus =
  | 'pending'
  | 'approved_disclosure'
  | 'rejected'

export type InterestStatusFilter = 'all' | InterestRequestStatus

export interface AnonymizedPitchProfile {
  id: string
  eyebrow: string
  sector: Exclude<PitchSector, 'all'>
  sectorTitle: string
  coarseLocation: string
  trustBadgeLabel: string
  trustBadgeVariant: 'success' | 'accent'
  annualRevenueRange: string
  ebitdaMarginLabel: string
  growthOpportunity: string
  raiseAmountLabel: string
  raiseStructureLabel: string
  defaultTicketAmountInr: number
}

export interface RetailerDisclosedIdentity {
  pitchId: string
  legalStoreName: string
  ownerAndCity: string
  sampleTaxReference: string
  demoNote: string
}

export interface InvestorAccountProfile {
  id: string
  firmName: string
  contactName: string
  contactRole: string
  city: string
  isDemoAccount: true
}

export interface InvestorInterestRequest {
  id: string
  targetPitchId: string
  targetPitchTitle: string
  investorAccountId: string
  investorName: string
  investorRole: string
  investorFirm: string
  investorCity: string
  proposedAmountInr: number
  proposedTermsSummary: string
  thesis: string
  submittedAtLabel: string
  status: InterestRequestStatus
  consentRecordedDateLabel?: string
}

// ---------------------------------------------------------------------------
// Persistent Migration 025 Backend Contracts (Phase 2 Step 2.3)
// ---------------------------------------------------------------------------

export const PERSISTENT_PITCH_SECTORS = [
  'fmcg_kirana',
  'pharmacy_wellness',
  'electronics',
  'apparel',
  'food_cold_chain',
  'other',
] as const

export type PersistentPitchSector = (typeof PERSISTENT_PITCH_SECTORS)[number]

export type PitchDecision = 'approved_disclosure' | 'rejected'

/** Anonymized published pitch returned to investors (zero PII, omits internal businessId). */
export interface PublishedBlindPitch {
  readonly id: string
  readonly pitchCode: string
  readonly sector: PersistentPitchSector
  readonly sectorTitle: string
  readonly coarseLocation: string
  readonly annualRevenueRange: string
  readonly ebitdaMarginLabel: string
  readonly growthOpportunity: string
  readonly raiseAmountInr: number
  readonly raiseStructureLabel: string
  readonly defaultTicketAmountInr: number
  readonly isPublished: true
  readonly publishedAt: string | null
  readonly createdAt: string
  readonly updatedAt: string
}

/** Retailer-owned blind pitch record returned by owner queries and upsert/publish RPCs. */
export interface RetailerBlindPitch {
  readonly id: string
  readonly businessId: string
  readonly pitchCode: string
  readonly sector: PersistentPitchSector
  readonly sectorTitle: string
  readonly coarseLocation: string
  readonly annualRevenueRange: string
  readonly ebitdaMarginLabel: string
  readonly growthOpportunity: string
  readonly raiseAmountInr: number
  readonly raiseStructureLabel: string
  readonly defaultTicketAmountInr: number
  readonly isPublished: boolean
  readonly publishedAt: string | null
  readonly createdAt: string
  readonly updatedAt: string
}

/** Persistent investor interest request record (Migration 025, retailer & RPC shape). */
export interface PersistentInterestRequest {
  readonly id: string
  readonly pitchId: string
  readonly businessId: string
  readonly pitchCode: string
  readonly targetPitchTitle: string
  readonly investorUserId: string
  readonly investorName: string
  readonly investorFirm: string
  readonly proposedAmountInr: number
  readonly proposedTermsSummary: string
  readonly thesis: string
  readonly status: InterestRequestStatus
  readonly idempotencyKey: string
  readonly decisionIdempotencyKey: string | null
  readonly decidedAt: string | null
  readonly createdAt: string
  readonly updatedAt: string
}

/** Investor-facing submitted interest record (omits internal retailer businessId). */
export type InvestorSubmittedInterestRecord = Omit<
  PersistentInterestRequest,
  'businessId'
>

/** Append-only consent audit record (Migration 025). */
export interface PitchDisclosureConsentRecord {
  readonly id: string
  readonly requestId: string
  readonly pitchId: string
  readonly businessId: string
  readonly investorUserId: string
  readonly consentVersion: string
  readonly consentStatement: string
  readonly grantedAt: string
}

/** Server-verified disclosed identity returned only by get_disclosed_pitch_identity RPC. */
export interface DisclosedPitchIdentity {
  readonly requestId: string
  readonly pitchCode: string
  readonly storeName: string
  readonly legalName: string | null
  readonly ownerName: string | null
  readonly city: string | null
  readonly state: string | null
  readonly address: string | null
  readonly contactEmail: string | null
  readonly contactPhone: string | null
  readonly consentVersion: string
  readonly consentGrantedAt: string
}

export interface UpsertBlindPitchInput {
  readonly businessId: string
  readonly sectorTitle: string
  readonly coarseLocation: string
  readonly annualRevenueRange: string
  readonly ebitdaMarginLabel: string
  readonly growthOpportunity: string
  readonly raiseAmountInr: number
  readonly raiseStructureLabel: string
  readonly defaultTicketAmountInr: number
  /**
   * Required explicit publication flag so edits to an existing pitch preserve its current state.
   * Use setBlindPitchPublished (not upsertBlindPitch) to transition between draft and published.
   */
  readonly isPublished: boolean
  /** Must be explicitly true whenever isPublished is true. */
  readonly explicitOptInConfirmed?: boolean
}

export interface SetBlindPitchPublishedInput {
  readonly businessId: string
  readonly isPublished: boolean
  /** Must be explicitly true whenever isPublished is true. */
  readonly explicitOptInConfirmed?: boolean
}

export interface ExpressPitchInterestInput {
  readonly idempotencyKey: string
  readonly pitchId: string
  readonly proposedAmountInr: number
  readonly thesis: string
}

export interface DecidePitchInterestInput {
  readonly idempotencyKey: string
  readonly requestId: string
  readonly decision: PitchDecision
  readonly consentAccepted: boolean
  readonly consentVersion?: string
}

export type MarketplaceErrorKind =
  | 'not_configured'
  | 'unauthenticated'
  | 'access_denied'
  | 'validation'
  | 'not_found'
  | 'duplicate_interest'
  | 'idempotency_conflict'
  | 'state_conflict'
  | 'consent_required'
  | 'disclosure_unavailable'
  | 'busy'
  | 'not_installed'
  | 'unconfirmed'
  | 'unknown'

export interface MarketplaceError {
  readonly kind: MarketplaceErrorKind
  readonly message: string
  readonly code?: string | null
  readonly httpStatus?: number | null
}

export type MarketplaceResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: MarketplaceError }
