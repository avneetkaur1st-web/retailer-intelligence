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

/** Schemes whose own conditions make Udyam registration mandatory. */
const UDYAM_REQUIRED_SCHEME_IDS: ReadonlySet<string> = new Set(['cgtmse-retail-credit', 'msme-team-ondc'])

const normalizeState = (value: string) =>
  value.trim().toLowerCase().replace(/&/g, 'and').replace(/[^a-z]+/g, ' ').trim()

/** Same state or union territory, however it was typed. */
export function isSameState(a: string, b: string): boolean {
  return normalizeState(a) === normalizeState(b)
}

/** The location filter, naming the shop's own state. */
export function schemeLocationOptions(
  business: BusinessRecord | null,
): readonly { readonly value: SchemeLocationFilter; readonly label: string }[] {
  const state = business?.state?.trim() ?? ''
  const maharashtra = { value: 'maharashtra', label: 'Maharashtra (Central + State)' } as const
  const all = { value: 'all', label: 'All locations (Pan-India + State)' } as const
  if (isSameState(state, 'Maharashtra')) return [maharashtra, all, { value: 'pan_india_only', label: 'Other states (Central only)' }]
  const own = {
    value: 'pan_india_only',
    label: state ? `${state} (Central schemes; no state schemes listed)` : 'Other states (Central only)',
  } as const
  return [own, maharashtra, all]
}

/** Schemes that could still apply: everything not ruled out by the profile. */
export function applicableSchemes(schemes: readonly GovernmentScheme[]): GovernmentScheme[] {
  return schemes.filter((scheme) => scheme.matchStatus !== 'restricted_scope')
}

const TURNOVER_LABELS: Record<string, string> = {
  under_40l: 'Under ₹40 Lakhs',
  '40l_to_1cr': '₹40 Lakhs – ₹1 Cr',
  '1cr_to_5cr': '₹1 Cr – ₹5 Cr',
  above_5cr: 'Above ₹5 Cr',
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
  const state = business?.state?.trim() ?? ''
  const location: SchemeLocationFilter = !state
    ? 'all'
    : isSameState(state, 'Maharashtra')
      ? 'maharashtra'
      : 'pan_india_only'
  return {
    searchQuery: '',
    location,
    governance: 'all',
    businessCategory: 'all',
    schemeType: 'all',
  }
}

function evaluateDocumentReadiness(
  scheme: GovernmentScheme,
  business: BusinessRecord,
  matchStatus: PreliminaryMatchStatus,
): GovernmentScheme['requiredDocuments'] {
  const hasNic = Boolean(business.nicCode?.trim())
  return scheme.requiredDocuments.map((doc) => {
    if (matchStatus === 'restricted_scope') {
      return { ...doc, demoReadiness: 'not_applicable' as const }
    }
    const id = doc.id.toLowerCase()
    const label = doc.label.toLowerCase()
    if (id.includes('udyam') && !id.includes('nic') && !id.includes('gst') && !id.includes('aadhaar')) {
      return {
        ...doc,
        demoReadiness: business.udyamRegistered ? ('illustrative_ready' as const) : ('verify_required' as const),
      }
    }
    if (id.includes('nic') || label.includes('nic code')) {
      return {
        ...doc,
        demoReadiness: hasNic ? ('illustrative_ready' as const) : ('verify_required' as const),
      }
    }
    if (id.includes('fssai') || label.includes('fssai')) {
      return {
        ...doc,
        demoReadiness: business.fssaiApplicable ? ('illustrative_ready' as const) : ('verify_required' as const),
      }
    }
    return { ...doc, demoReadiness: 'verify_required' as const }
  })
}

export function evaluateSchemesForBusiness(
  schemes: readonly GovernmentScheme[],
  business: BusinessRecord | null,
): GovernmentScheme[] {
  const profile = buildRetailerSchemeProfile(business)

  if (!business || !profile.hasCompleteProfile) {
    return schemes.map((scheme) => ({
      ...scheme,
      matchStatus: scheme.matchStatus === 'restricted_scope' ? 'restricted_scope' : 'conditional_verify',
      matchBadgeLabel:
        scheme.matchStatus === 'restricted_scope'
          ? scheme.matchBadgeLabel
          : 'Profile incomplete — verify',
      matchRationale:
        scheme.matchStatus === 'restricted_scope'
          ? scheme.matchRationale
          : 'Your business profile is missing required details (state, category, or turnover band). Complete Business Setup to see tailored preliminary guidance.',
      requiredDocuments: scheme.requiredDocuments.map((doc) => ({
        ...doc,
        demoReadiness: scheme.matchStatus === 'restricted_scope' ? 'not_applicable' : 'verify_required',
      })),
    }))
  }

  const isPlanned = business.enterpriseStage === 'new_venture'
  const nicTrimmed = business.nicCode?.trim() ?? ''
  const hasRetailNic = /^(45|46|47)/.test(nicTrimmed)
  const isHighTurnover =
    business.annualTurnoverBand === 'above_5cr' ||
    (business.annualTurnoverBand as string) === 'above_5_cr'
  const udyamNote = business.udyamRegistered
    ? 'Udyam marked registered in your profile'
    : 'Udyam not yet marked registered in your profile'
  const fssaiNote = business.fssaiApplicable
    ? 'FSSAI marked applicable'
    : 'FSSAI not marked applicable'
  const nicNote = nicTrimmed
    ? `NIC ${nicTrimmed}${hasRetailNic ? ' (retail/wholesale trade)' : ''}`
    : 'NIC code not set'

  return schemes.map((scheme) => {
    const withDocs = (
      matchStatus: PreliminaryMatchStatus,
      matchBadgeLabel: string,
      matchRationale: string,
    ): GovernmentScheme => ({
      ...scheme,
      matchStatus,
      matchBadgeLabel,
      matchRationale,
      requiredDocuments: evaluateDocumentReadiness(scheme, business, matchStatus),
    })

    // Never promote a baseline restricted_scope scheme (e.g. street-vendor-only PM SVANidhi)
    if (scheme.matchStatus === 'restricted_scope' && scheme.stateScope !== 'Maharashtra') {
      return withDocs(
        'restricted_scope',
        scheme.matchBadgeLabel,
        `Restricted scope: ${scheme.confirmationNote} (${business.storeName} is registered as a fixed ${profile.primarySectorLabel} business; not an automatic match.)`,
      )
    }

    if (scheme.stateScope !== 'Pan-India' && !isSameState(scheme.stateScope, business.state)) {
      return withDocs(
        'restricted_scope',
        `${scheme.stateScope} only`,
        `Restricted to ${scheme.stateScope} units. ${business.storeName} is registered in ${business.state}.`,
      )
    }

    const isNewVentureOnly =
      scheme.businessCategories.length === 1 &&
      scheme.businessCategories[0] === 'new_venture'
    if (isNewVentureOnly && !isPlanned) {
      return withDocs(
        'restricted_scope',
        'New ventures only',
        `${business.storeName} is an existing store; this scheme targets new first-time ventures.`,
      )
    }

    // A mandatory condition the profile does not meet: never a match.
    if (UDYAM_REQUIRED_SCHEME_IDS.has(scheme.id) && !business.udyamRegistered) {
      return withDocs(
        'conditional_verify',
        'Needs Udyam registration',
        `Not eligible yet: this scheme requires a valid Udyam registration and ${udyamNote}. If you are registered, update your Profile; then confirm on ${scheme.officialSourceDomain}.`,
      )
    }

    // ONDC / TEAM requires Udyam + SNP onboarding verification (never unconditional preliminary match)
    if (scheme.id === 'msme-team-ondc') {
      return withDocs(
        'conditional_verify',
        'Verify ONDC & Udyam fit',
        `Preliminary indicator for ${business.storeName} (${profile.locationLabel}, ${udyamNote}). Digital enablement via ONDC requires valid Udyam registration and Seller Network Participant onboarding — confirm on ${scheme.officialSourceDomain}.`,
      )
    }

    // PMFME applies to food processing units, not pure kirana retail
    if (scheme.id === 'pmfme-food-processing') {
      if (business.businessCategory !== 'food_cold_chain') {
        return withDocs(
          'restricted_scope',
          'Food processing only',
          `${scheme.shortTitle} is for micro food-processing units. ${business.storeName} is registered as ${profile.primarySectorLabel}, so it does not apply.`,
        )
      }
      const isFoodManufacturing =
        business.businessCategory === 'food_cold_chain' &&
        business.businessModel === 'manufacturing'
      return withDocs(
        isFoodManufacturing ? 'preliminary_match' : 'conditional_verify',
        isFoodManufacturing ? 'Preliminary match • Food processing' : 'Verify food-processing fit',
        isFoodManufacturing
          ? `Preliminary match for ${business.storeName} (${profile.locationLabel}, food/cold-chain manufacturing, ${fssaiNote}). Pure retail trading is excluded — verify eligibility on ${scheme.officialSourceDomain}.`
          : `${scheme.shortTitle} targets micro food-processing units (${fssaiNote}). Pure retail trading is excluded — verify on ${scheme.officialSourceDomain}.`,
      )
    }

    // Udyam PSL applies across retail/wholesale trade categories
    if (scheme.id === 'udyam-retail-psl') {
      return withDocs(
        'preliminary_match',
        'Preliminary match • PSL scope only',
        `Preliminary match for ${business.storeName} (${profile.locationLabel}, ${profile.primarySectorLabel}, ${profile.annualTurnoverBand}; ${udyamNote}; ${nicNote}). Retail Udyam benefits are limited to Priority Sector Lending — verify on ${scheme.officialSourceDomain}.`,
      )
    }

    // MUDRA requires ticket-size / repayment verification, especially for higher turnover bands
    if (scheme.id === 'pm-mudra-yojana' && isHighTurnover) {
      return withDocs(
        'conditional_verify',
        'Verify loan ceiling fit',
        `${business.storeName} reports turnover ${profile.annualTurnoverBand} (${udyamNote}). PMMY caps loans at ₹20L (Tarun Plus requires prior repaid Tarun loan) — verify lender fit on ${scheme.officialSourceDomain}.`,
      )
    }

    const categoryMatch =
      (business.businessCategory === 'fmcg_kirana' &&
        scheme.businessCategories.includes('fmcg_kirana')) ||
      (business.businessCategory === 'food_cold_chain' &&
        (scheme.businessCategories.includes('food_cold_chain') ||
          scheme.businessCategories.includes('fmcg_kirana')))

    if (!categoryMatch) {
      return withDocs(
        'conditional_verify',
        'Verify sector fit',
        `Preliminary check for ${business.storeName} (${CATEGORY_LABELS[business.businessCategory]}, ${profile.annualTurnoverBand}; ${udyamNote}; ${nicNote}). Confirm final eligibility on ${scheme.officialSourceDomain}.`,
      )
    }

    return withDocs(
      'preliminary_match',
      'Preliminary match',
      `Preliminary match for ${business.storeName} (${profile.locationLabel}, ${profile.primarySectorLabel}, ${profile.annualTurnoverBand}; ${udyamNote}; ${nicNote}). Not guaranteed eligibility — verify final terms on ${scheme.officialSourceDomain}.`,
    )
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
  location: 'all',
  governance: 'all',
  businessCategory: 'all',
  schemeType: 'all',
}

export function hasActiveSchemeFilters(
  filters: SchemeFilterState,
  baseline: SchemeFilterState = DEFAULT_SCHEME_FILTERS,
): boolean {
  return (
    filters.searchQuery.trim() !== '' ||
    filters.location !== baseline.location ||
    filters.governance !== baseline.governance ||
    filters.businessCategory !== baseline.businessCategory ||
    filters.schemeType !== baseline.schemeType
  )
}
