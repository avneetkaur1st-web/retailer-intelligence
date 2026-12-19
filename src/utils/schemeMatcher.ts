import type {
  GovernmentScheme,
  PreliminaryMatchStatus,
  SchemeFilterState,
  SchemeLocationFilter,
} from '../types/schemes.ts'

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
