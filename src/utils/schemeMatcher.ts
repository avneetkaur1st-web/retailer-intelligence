import type { BusinessCategory, BusinessRecord } from '../types/business.ts'
import type {
  GovernmentScheme,
  PreliminaryMatchStatus,
  RetailerDemoMatchProfile,
  SchemeFilterState,
  SchemeLocationFilter,
} from '../types/schemes.ts'

const CATEGORY_LABELS: Record<BusinessCategory, string> = {
  fmcg_kirana: 'FMCG & Kirana Retail',
  pharmacy_wellness: 'Pharmacy & Wellness',
  electronics: 'Electronics & Appliances',
  apparel: 'Apparel & Lifestyle',
  food_cold_chain: 'Food & Cold Chain',
  other: 'General Retail',
}

const TURNOVER_LABELS: Record<string, string> = {
  below_20_lakhs: 'Below ₹20 Lakhs',
  '20_lakhs_to_1_cr': '₹20 Lakhs – ₹1 Cr',
  '1_cr_to_5_cr': '₹1 Cr – ₹5 Cr',
  above_5_cr: 'Above ₹5 Cr',
}

export function buildRetailerSchemeProfile(
  business: BusinessRecord | null,
): RetailerDemoMatchProfile {
  if (!business) {
    return {
      storeName: 'No active store selected',
      locationLabel: 'Location not set',
      state: '',
      primarySectorLabel: 'Category not set',
      enterpriseStageLabel: 'Stage not set',
      annualTurnoverBand: 'Turnover band not set',
      udyamDemoNote: 'Complete your business profile to evaluate scheme eligibility',
      isDemoData: false,
      hasCompleteProfile: false,
      missingFields: ['storeName', 'state', 'businessCategory', 'annualTurnoverBand'],
    }
  }

  const missing: string[] = []
  if (!business.storeName?.trim()) missing.push('storeName')
  if (!business.state?.trim()) missing.push('state')
  if (!business.businessCategory) missing.push('businessCategory')
  if (!business.annualTurnoverBand) missing.push('annualTurnoverBand')

  const city = business.city?.trim()
  const state = business.state?.trim()
  const locationLabel =
    city && state ? `${city}, ${state}` : state || city || 'Location not set'

  const complianceParts: string[] = []
  if (business.udyamRegistered) complianceParts.push('Udyam Registered')
  else complianceParts.push('Udyam Not Registered')
  if (business.fssaiApplicable) complianceParts.push('FSSAI Applicable')
  if (business.nicCode?.trim()) complianceParts.push(`NIC ${business.nicCode.trim()}`)

  return {
    storeName: business.storeName?.trim() || 'Unnamed Store',
    locationLabel,
    state: state || '',
    primarySectorLabel:
      CATEGORY_LABELS[business.businessCategory] ?? 'General Retail',
    enterpriseStageLabel:
      business.enterpriseStage === 'new_venture'
        ? 'Planned / New Venture'
        : 'Existing Store',
    annualTurnoverBand:
      TURNOVER_LABELS[business.annualTurnoverBand] ?? 'Turnover band not set',
    udyamDemoNote: complianceParts.join(' • '),
    isDemoData: false,
    hasCompleteProfile: missing.length === 0,
    missingFields: missing,
  }
}

export function defaultSchemeFiltersForBusiness(
  business: BusinessRecord | null,
): SchemeFilterState {
  const state = business?.state?.trim().toLowerCase() ?? ''
  const location: SchemeLocationFilter =
    state === 'maharashtra' ? 'maharashtra' : state ? 'pan_india_only' : 'all'
  return {
    searchQuery: '',
    location,
    governance: 'all',
    businessCategory: 'all',
    schemeType: 'all',
  }
}

export function evaluateSchemesForBusiness(
  schemes: readonly GovernmentScheme[],
  business: BusinessRecord | null,
): GovernmentScheme[] {
  const profile = buildRetailerSchemeProfile(business)

  if (!business || !profile.hasCompleteProfile) {
    return schemes.map((scheme) => ({
      ...scheme,
      matchStatus: 'conditional_verify',
      matchBadgeLabel: 'Profile incomplete — verify',
      matchRationale:
        'Your business profile is missing required details (state, category, or turnover band). Complete Business Setup to see tailored eligibility.',
    }))
  }

  const isMaharashtra = business.state.trim().toLowerCase() === 'maharashtra'
  const isPlanned = business.enterpriseStage === 'new_venture'

  return schemes.map((scheme) => {
    if (scheme.stateScope === 'Maharashtra' && !isMaharashtra) {
      return {
        ...scheme,
        matchStatus: 'restricted_scope',
        matchBadgeLabel: 'Maharashtra only',
        matchRationale: `Restricted to Maharashtra units. ${business.storeName} is registered in ${business.state}.`,
      }
    }

    const isNewVentureOnly =
      scheme.businessCategories.length === 1 &&
      scheme.businessCategories[0] === 'new_venture'
    if (isNewVentureOnly && !isPlanned) {
      return {
        ...scheme,
        matchStatus: 'restricted_scope',
        matchBadgeLabel: 'New ventures only',
        matchRationale: `${business.storeName} is an existing store; this scheme targets new first-time ventures.`,
      }
    }

    const categoryMatch =
      (business.businessCategory === 'fmcg_kirana' &&
        scheme.businessCategories.includes('fmcg_kirana')) ||
      (business.businessCategory === 'food_cold_chain' &&
        (scheme.businessCategories.includes('food_cold_chain') ||
          scheme.businessCategories.includes('fmcg_kirana'))) ||
      scheme.businessCategories.includes('digital_ondc')

    if (!categoryMatch) {
      return {
        ...scheme,
        matchStatus: 'conditional_verify',
        matchBadgeLabel: 'Verify sector fit',
        matchRationale: `Evaluate ${scheme.shortTitle} on the official portal for ${CATEGORY_LABELS[business.businessCategory]} (${profile.annualTurnoverBand}).`,
      }
    }

    return {
      ...scheme,
      matchStatus: 'preliminary_match',
      matchBadgeLabel: 'Preliminary match',
      matchRationale: `Matches ${business.storeName} (${profile.locationLabel}, ${profile.primarySectorLabel}, ${profile.annualTurnoverBand}). Verify final terms on ${scheme.officialSourceDomain}.`,
    }
  })
}

const MATCH_STATUS_ORDER: Record<PreliminaryMatchStatus, number> = {
  preliminary_match: 0,
  conditional_verify: 1,
  restricted_scope: 2,
}

export function isSchemeAvailableInLocation(
  scheme: GovernmentScheme,
  locationFilter: SchemeLocationFilter,
): boolean {
  if (locationFilter === 'all') {
    return true
  }
  if (locationFilter === 'maharashtra') {
    // Maharashtra includes all Central / Central+State Pan-India schemes plus Maharashtra State schemes
    return (
      scheme.jurisdiction === 'central' ||
      scheme.jurisdiction === 'central_state' ||
      scheme.stateScope === 'Maharashtra'
    )
  }
  // Other States: only Pan-India Central / Central+State schemes apply
  return scheme.stateScope === 'Pan-India'
}

export function filterAndSortSchemes(
  schemes: readonly GovernmentScheme[],
  filters: SchemeFilterState,
): GovernmentScheme[] {
  const normalizedQuery = filters.searchQuery.trim().toLowerCase()

  const filtered = schemes.filter((scheme) => {
    if (!isSchemeAvailableInLocation(scheme, filters.location)) {
      return false
    }

    if (
      filters.governance !== 'all' &&
      scheme.jurisdiction !== filters.governance
    ) {
      return false
    }

    if (
      filters.businessCategory !== 'all' &&
      !scheme.businessCategories.includes(filters.businessCategory)
    ) {
      return false
    }

    if (
      filters.schemeType !== 'all' &&
      !scheme.schemeTypes.includes(filters.schemeType)
    ) {
      return false
    }

    if (normalizedQuery) {
      const searchableParts = [
        scheme.name,
        scheme.shortTitle,
        scheme.department,
        scheme.jurisdictionLabel,
        scheme.stateScope,
        scheme.shortSummary,
        scheme.matchRationale,
        scheme.officialSourceDomain,
        ...scheme.eligibilityConditions,
        ...scheme.keyExclusions,
      ]
      const matchesQuery = searchableParts.some((part) =>
        part.toLowerCase().includes(normalizedQuery),
      )
      if (!matchesQuery) {
        return false
      }
    }

    return true
  })

  return [...filtered].sort(
    (a, b) =>
      MATCH_STATUS_ORDER[a.matchStatus] - MATCH_STATUS_ORDER[b.matchStatus],
  )
}

export interface SchemeSummaryStats {
  totalMatched: number
  centralOrJointCount: number
  stateOnlyCount: number
  preliminaryCount: number
}

export function computeSchemeSummaryStats(
  schemes: readonly GovernmentScheme[],
): SchemeSummaryStats {
  let centralOrJointCount = 0
  let stateOnlyCount = 0
  let preliminaryCount = 0

  for (const scheme of schemes) {
    if (scheme.jurisdiction === 'state') {
      stateOnlyCount += 1
    } else {
      centralOrJointCount += 1
    }

    if (scheme.matchStatus === 'preliminary_match') {
      preliminaryCount += 1
    }
  }

  return {
    totalMatched: schemes.length,
    centralOrJointCount,
    stateOnlyCount,
    preliminaryCount,
  }
}

export const DEFAULT_SCHEME_FILTERS: SchemeFilterState = {
  searchQuery: '',
  location: 'maharashtra',
  governance: 'all',
  businessCategory: 'all',
  schemeType: 'all',
}

export function hasActiveSchemeFilters(filters: SchemeFilterState): boolean {
  return (
    filters.searchQuery.trim() !== '' ||
    filters.location !== DEFAULT_SCHEME_FILTERS.location ||
    filters.governance !== 'all' ||
    filters.businessCategory !== 'all' ||
    filters.schemeType !== 'all'
  )
}
