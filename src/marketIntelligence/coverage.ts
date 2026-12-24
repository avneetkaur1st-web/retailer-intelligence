// How well the data seems to cover an area.

import type { MarketQuery, MarketSearchResult } from './types.ts'

export interface CoverageRule {
  readonly radiusKm: number
  /** Fewer "Good match" or "Likely" shops than this means limited data. */
  readonly minimumShops: number
}

/**
 * PROVISIONAL. This figure was proposed after Phase A4 looked at a few places.
 * It has not been shown to work across India and needs further validation, so
 * pass a different rule rather than relying on it.
 */
export const PROVISIONAL_COVERAGE_RULE: CoverageRule = { radiusKm: 5, minimumShops: 500 }

/**
 * `not_flagged` only means the rule was not triggered. It is not a promise that
 * the data is complete. `unknown` means there was too little to judge by.
 */
export type CoverageStatus = 'limited' | 'not_flagged' | 'unknown'

/** Judges an area from a search for every kind of shop, at least as wide as the rule. */
export function assessCoverage(
  query: Pick<MarketQuery, 'categories' | 'shopKinds' | 'radiusKm'>,
  result: MarketSearchResult,
  rule: CoverageRule,
): CoverageStatus {
  if (result.status === 'unavailable') return 'unknown'
  if (!query.categories.includes('shopping') || query.shopKinds || query.radiusKm < rule.radiusKm) return 'unknown'
  const shops = result.businesses.filter(
    ({ business, distanceKm }) =>
      business.category === 'shopping' && business.match !== 'needs_checking' && distanceKm <= rule.radiusKm,
  ).length
  if (shops >= rule.minimumShops) return 'not_flagged'
  // Missing files could hold the rest, so a low count proves nothing here.
  return result.status === 'complete' ? 'limited' : 'unknown'
}
