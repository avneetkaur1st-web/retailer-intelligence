// Pure rules for which records belong in a search. A low match label or a
// possible duplicate is never a reason to leave a record out.

import { mapDatasetGroup } from './categories.ts'
import { distanceKm } from './geo.ts'
import { MATCH_ORDER } from './labels.ts'
import type { MarketQuery, NearbyBusiness, PublicBusiness } from './types.ts'

/** Null when the group is unknown, so the caller has to report it. */
export function groupIsWanted(group: string, query: Pick<MarketQuery, 'categories' | 'shopKinds'>): boolean | null {
  const mapped = mapDatasetGroup(group)
  if (!mapped) return null
  if (!query.categories.includes(mapped.category)) return false
  return mapped.shopKind === null || !query.shopKinds || query.shopKinds.includes(mapped.shopKind)
}

export const businessesWithin = (
  businesses: readonly PublicBusiness[],
  { center, radiusKm }: Pick<MarketQuery, 'center' | 'radiusKm'>,
): NearbyBusiness[] =>
  businesses
    .map((business) => ({ business, distanceKm: distanceKm(center, business.position) }))
    .filter((nearby) => nearby.distanceKm <= radiusKm)

/** Surest records first, then nearest. */
export const sortNearby = (businesses: readonly NearbyBusiness[]): NearbyBusiness[] =>
  [...businesses].sort(
    (a, b) =>
      MATCH_ORDER.indexOf(a.business.match) - MATCH_ORDER.indexOf(b.business.match) || a.distanceKm - b.distanceKm,
  )
