// The search a retailer sets up on the Potential Competitors page.

import { MARKET_CATEGORIES, marketCategoryLabel } from '../marketIntelligence/categories.ts'
import { isInSupportedArea } from '../marketIntelligence/geo.ts'
import {
  SEARCH_RADII_KM, type MarketCategory, type MarketPoint, type MarketQuery, type MarketSearchResult,
  type SearchRadiusKm, type ShopKind,
} from '../marketIntelligence/types.ts'
import type { BusinessCategory } from '../types/business.ts'
import { BUSINESS_CATEGORY_OPTIONS } from './businessValidation.ts'

export const DEFAULT_RADIUS_KM: SearchRadiusKm = 10

export const RADIUS_OPTIONS = SEARCH_RADII_KM.map((km) => ({ value: String(km), label: `${km} km` }))

export const radiusFromOption = (value: string): SearchRadiusKm =>
  SEARCH_RADII_KM.find((km) => String(km) === value) ?? DEFAULT_RADIUS_KM

export const SHOP_KIND_OPTIONS: readonly { readonly value: ShopKind | 'all'; readonly label: string }[] = [
  { value: 'all', label: 'All kinds of shops' },
  ...BUSINESS_CATEGORY_OPTIONS,
]

export interface CompetitorFilters {
  readonly radiusKm: SearchRadiusKm
  readonly categories: readonly MarketCategory[]
  readonly shopKind: ShopKind | 'all'
}

/** Starts with the retailer's own kind of shop, within 10 km. */
export const defaultFilters = (ownKind: BusinessCategory | undefined): CompetitorFilters => ({
  radiusKm: DEFAULT_RADIUS_KM,
  categories: ['shopping'],
  shopKind: ownKind ?? 'all',
})

export const toggleCategory = (filters: CompetitorFilters, category: MarketCategory): CompetitorFilters => ({
  ...filters,
  // Kept in one order, so that the same choice always compares equal.
  categories: MARKET_CATEGORIES.map((item) => item.value).filter(
    (value) => filters.categories.includes(value) !== (value === category),
  ),
})

const kindInUse = (filters: CompetitorFilters) =>
  filters.categories.includes('shopping') && filters.shopKind !== 'all' ? filters.shopKind : null

export const sameFilters = (a: CompetitorFilters, b: CompetitorFilters): boolean =>
  a.radiusKm === b.radiusKm && a.categories.join() === b.categories.join() && kindInUse(a) === kindInUse(b)

export function toMarketQuery(center: MarketPoint, filters: CompetitorFilters): MarketQuery {
  const kind = kindInUse(filters)
  return {
    center,
    radiusKm: filters.radiusKm,
    categories: filters.categories,
    ...(kind ? { shopKinds: [kind] } : {}),
  }
}

/** For example "Shopping and retail (Apparel & Lifestyle), Travel". */
export function describeCategories(filters: CompetitorFilters): string {
  if (filters.categories.length === MARKET_CATEGORIES.length && !kindInUse(filters)) return 'All kinds of business'
  const kind = SHOP_KIND_OPTIONS.find((option) => option.value === kindInUse(filters))
  return filters.categories
    .map((category) => marketCategoryLabel(category) + (category === 'shopping' && kind ? ` (${kind.label})` : ''))
    .join(', ')
}

/** A partly loaded list is never given as the full number. */
export function resultHeading(result: MarketSearchResult): string {
  if (result.status === 'unavailable') return 'Results unavailable'
  const count = result.businesses.length
  if (result.status === 'incomplete' && !count) return 'Results incomplete'
  const words = `${count.toLocaleString('en-IN')} ${count === 1 ? 'business' : 'businesses'} in our data`
  return result.status === 'incomplete' ? `At least ${words}` : words
}

export const formatPoint = ({ lat, lon }: MarketPoint): string => `${lat.toFixed(5)}, ${lon.toFixed(5)}`

export const formatDistance = (km: number): string => (km < 0.1 ? 'Under 0.1 km' : `${km.toFixed(1)} km`)

export type LocationInput =
  | { readonly ok: true; readonly point: MarketPoint }
  | { readonly ok: false; readonly error: string }

/** Reads "latitude, longitude" as map apps copy it. Never fills in a place itself. */
export function parseShopLocation(text: string): LocationInput {
  const parts = /^\s*\(?\s*(-?\d{1,3}(?:\.(\d+))?)\s*°?\s*[,\s]\s*(-?\d{1,3}(?:\.(\d+))?)\s*°?\s*\)?\s*$/.exec(text)
  if (!parts) return { ok: false, error: 'Enter two numbers with a comma between them: latitude, then longitude.' }
  const point = { lat: Number(parts[1]), lon: Number(parts[3]) }
  if (!isInSupportedArea(point)) {
    return isInSupportedArea({ lat: point.lon, lon: point.lat })
      ? { ok: false, error: 'These look swapped. Enter latitude first, then longitude.' }
      : { ok: false, error: 'This is not in India. Market data covers places in India only.' }
  }
  if ((parts[2]?.length ?? 0) < 3 || (parts[4]?.length ?? 0) < 3) {
    return { ok: false, error: 'Use at least 3 digits after each decimal point. Otherwise distances would be wrong.' }
  }
  return { ok: true, point }
}
