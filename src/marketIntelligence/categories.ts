// Business categories, and how the dataset's own groups map to them.

import type { MarketCategory, ShopKind } from './types.ts'

export const MARKET_CATEGORIES: readonly { readonly value: MarketCategory; readonly label: string }[] = [
  { value: 'shopping', label: 'Shopping and retail' },
  { value: 'food', label: 'Food and restaurants' },
  { value: 'accommodation', label: 'Hotels and accommodation' },
  { value: 'health', label: 'Health businesses' },
  { value: 'education', label: 'Education' },
  { value: 'offices', label: 'Offices and professional services' },
  { value: 'travel', label: 'Travel' },
  { value: 'personal_services', label: 'Salons and personal services' },
  { value: 'fitness', label: 'Gyms and fitness' },
  { value: 'vehicle', label: 'Vehicle repair and fuel' },
  { value: 'unclear', label: 'Unclear' },
]

export interface MappedGroup {
  readonly category: MarketCategory
  readonly shopKind: ShopKind | null
}

const shop = (shopKind: ShopKind): MappedGroup => ({ category: 'shopping', shopKind })
const other = (category: MarketCategory): MappedGroup => ({ category, shopKind: null })

const GROUPS: ReadonlyMap<string, MappedGroup> = new Map([
  ['fmcg_kirana', shop('fmcg_kirana')],
  // Pharmacies are shops here, as in the retailer's own business profile.
  ['pharmacy_wellness', shop('pharmacy_wellness')],
  ['electronics', shop('electronics')],
  ['apparel', shop('apparel')],
  ['food_cold_chain', shop('food_cold_chain')],
  ['other', shop('other')],
  ['b_restaurant', other('food')],
  ['b_hotel', other('accommodation')],
  ['b_health', other('health')],
  ['b_school', other('education')],
  ['b_office', other('offices')],
  ['s_travel', other('travel')],
  ['s_beauty', other('personal_services')],
  ['s_fitness', other('fitness')],
  ['s_vehicle', other('vehicle')],
  ['unclear', other('unclear')],
])

export const DATASET_GROUPS: readonly string[] = [...GROUPS.keys()]

/** Null for a group this app doesn't know. The caller must report it, not guess. */
export const mapDatasetGroup = (group: string): MappedGroup | null => GROUPS.get(group) ?? null

export const isMarketCategory = (value: unknown): value is MarketCategory =>
  MARKET_CATEGORIES.some((item) => item.value === value)

export const marketCategoryLabel = (category: MarketCategory): string =>
  MARKET_CATEGORIES.find((item) => item.value === category)!.label
