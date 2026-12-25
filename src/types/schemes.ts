export type SchemeJurisdiction = 'central' | 'central_state' | 'state'

export type SchemeGovernanceFilter = 'all' | SchemeJurisdiction

export type SchemeLocationFilter = 'all' | 'maharashtra' | 'pan_india_only'

export type SchemeBusinessCategory =
  | 'all'
  | 'fmcg_kirana'
  | 'food_cold_chain'
  | 'digital_ondc'
  | 'new_venture'

export type SchemeType =
  | 'all'
  | 'loan_credit'
  | 'credit_guarantee'
  | 'subsidy'
  | 'registration_psl'
  | 'digital_onboarding'

export type PreliminaryMatchStatus =
  | 'preliminary_match'
  | 'conditional_verify'
  | 'restricted_scope'

export type SchemeVerificationStatus =
  | 'official_verified'
  | 'verify_portal_or_lender'

export type DemoDocumentReadiness =
  | 'illustrative_ready'
  | 'verify_required'
  | 'not_applicable'

export interface SchemeDocumentRequirement {
  id: string
  label: string
  note?: string
  demoReadiness: DemoDocumentReadiness
}

export interface SchemeFinancialMetric {
  label: string
  value: string
  tone?: 'default' | 'accent' | 'success' | 'warning'
}

export interface GovernmentScheme {
  id: string
  slug: string
  name: string
  shortTitle: string
  jurisdiction: SchemeJurisdiction
  jurisdictionLabel: string
  stateScope: 'Pan-India' | 'Maharashtra'
  eyebrowLabel: string
  department: string
  businessCategories: readonly Exclude<SchemeBusinessCategory, 'all'>[]
  schemeTypes: readonly Exclude<SchemeType, 'all'>[]
  matchStatus: PreliminaryMatchStatus
  matchBadgeLabel: string
  verificationStatus: SchemeVerificationStatus
  verifiedDate: string
  confirmationNote: string
  shortSummary: string
  matchRationale: string
  financialSummary: readonly [
    SchemeFinancialMetric,
    SchemeFinancialMetric,
    SchemeFinancialMetric,
  ]
  eligibilityConditions: readonly string[]
  keyExclusions: readonly string[]
  requiredDocuments: readonly SchemeDocumentRequirement[]
  applicationSteps: readonly string[]
  officialPortalLabel: string
  officialPortalUrl: string
  officialSourceDomain: string
  secondarySourceLabel?: string
  secondarySourceUrl?: string
}

export interface RetailerDemoMatchProfile {
  storeName: string
  locationLabel: string
  state: string
  primarySectorLabel: string
  enterpriseStageLabel: string
  annualTurnoverBand: string
  udyamDemoNote: string
  isDemoData: boolean
  hasCompleteProfile?: boolean
  missingFields?: readonly string[]
}

export interface SchemeFilterState {
  searchQuery: string
  location: SchemeLocationFilter
  governance: SchemeGovernanceFilter
  businessCategory: SchemeBusinessCategory
  schemeType: SchemeType
}
