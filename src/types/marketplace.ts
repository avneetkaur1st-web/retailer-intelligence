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
