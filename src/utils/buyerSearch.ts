// Search filters and helpers for the Potential Buyers screen.
// Reuses MI-1/MI-2 radii, categories, and query shape.

import { MARKET_CATEGORIES } from '../marketIntelligence/categories.ts'
import type { MarketCategory } from '../marketIntelligence/types.ts'
import type { BusinessCategory } from '../types/business.ts'
import { defaultBuyerCategories } from './buyerMatching.ts'
import { DEFAULT_RADIUS_KM, type CompetitorFilters } from './competitorSearch.ts'

export const BUYER_MATCH_DISCLAIMER =
  'These businesses are potential matches based on public business information. Their interest in purchasing from you has not been verified.'

export type BuyerFilters = CompetitorFilters

export const defaultBuyerFilters = (ownKind: BusinessCategory | undefined): BuyerFilters => ({
  radiusKm: DEFAULT_RADIUS_KM,
  categories: defaultBuyerCategories(ownKind),
  shopKind: 'all',
})

export const toggleBuyerCategory = (filters: BuyerFilters, category: MarketCategory): BuyerFilters => ({
  ...filters,
  categories: MARKET_CATEGORIES.map((item) => item.value).filter(
    (value) => filters.categories.includes(value) !== (value === category),
  ),
})
