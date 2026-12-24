// Transparent buyer-matching rules based on business categories and public data.
// Never invents purchase intent, buying capacity, revenue, or AI scores.

import { marketCategoryLabel } from '../marketIntelligence/categories.ts'
import type { MarketCategory, PublicBusiness, ShopKind } from '../marketIntelligence/types.ts'
import type { BusinessCategory } from '../types/business.ts'

export const POSSIBLE_FIT_LABEL = 'Possible fit, based on business type'
export const UNCERTAIN_FIT_LABEL = 'Uncertain fit — needs checking'
export const OUTSIDE_FIT_LABEL = 'Outside typical buyer categories'

export type BuyerFitKind = 'possible_fit' | 'uncertain_fit' | 'outside_typical'

export interface BuyerMatchAssessment {
  readonly fit: BuyerFitKind
  readonly label: string
  readonly reason: string
  readonly isUncertain: boolean
}

interface CategoryRule {
  readonly reason: string
  /** When set for `shopping`, limits which shop kinds are a typical fit. */
  readonly shopKinds?: readonly ShopKind[]
}

const BUYER_RULES: Readonly<Record<BusinessCategory, Readonly<Partial<Record<MarketCategory, CategoryRule>>>>> = {
  fmcg_kirana: {
    food: {
      reason: 'Restaurants and cafés often buy everyday groceries, staples, and packaged supplies.',
    },
    accommodation: {
      reason: 'Hotels and guest houses often source pantry, cleaning, and daily-use items.',
    },
    shopping: {
      shopKinds: ['fmcg_kirana', 'food_cold_chain', 'other'],
      reason: 'Small retail and kirana shops may stock or resell everyday FMCG goods.',
    },
  },
  food_cold_chain: {
    food: {
      reason: 'Restaurants and food outlets often source chilled, frozen, or fresh ingredients.',
    },
    accommodation: {
      reason: 'Hotels and catering kitchens often need cold-chain food supplies.',
    },
    shopping: {
      shopKinds: ['food_cold_chain', 'fmcg_kirana', 'other'],
      reason: 'Food and grocery shops with cold storage may carry chilled or frozen products.',
    },
  },
  apparel: {
    shopping: {
      shopKinds: ['apparel', 'other'],
      reason: 'Clothing shops, boutiques, and general stores may source apparel and textiles.',
    },
    personal_services: {
      reason: 'Salons and boutiques sometimes carry garments, uniforms, or lifestyle accessories.',
    },
  },
  electronics: {
    shopping: {
      shopKinds: ['electronics', 'other'],
      reason: 'Electronics retailers and repair shops may source devices, parts, or accessories.',
    },
    offices: {
      reason: 'Offices and service firms often buy IT hardware, cables, and office electronics.',
    },
    education: {
      reason: 'Schools and training centres may purchase classroom or lab electronics.',
    },
  },
  pharmacy_wellness: {
    health: {
      reason: 'Clinics and health centres often source wellness, hygiene, and over-the-counter supplies.',
    },
    shopping: {
      shopKinds: ['pharmacy_wellness', 'fmcg_kirana', 'other'],
      reason: 'Pharmacies and wellness shops may stock health, personal-care, and OTC products.',
    },
    fitness: {
      reason: 'Gyms and fitness centres may carry nutrition, hydration, or wellness items.',
    },
    personal_services: {
      reason: 'Salons and spas often use personal-care and hygiene supplies.',
    },
  },
  other: {
    shopping: {
      reason: 'Nearby retail shops may stock general merchandise or complementary goods.',
    },
    offices: {
      reason: 'Offices and commercial establishments often buy general business supplies.',
    },
    accommodation: {
      reason: 'Hotels and lodges regularly procure general operational supplies.',
    },
    education: {
      reason: 'Schools and institutions often purchase general supplies and materials.',
    },
  },
}

export function defaultBuyerCategories(ownKind: BusinessCategory | undefined): readonly MarketCategory[] {
  if (!ownKind) return ['shopping', 'food']
  return Object.keys(BUYER_RULES[ownKind]) as MarketCategory[]
}

const isRecordUncertain = (business: PublicBusiness): boolean =>
  business.category === 'unclear' ||
  business.match === 'needs_checking' ||
  business.flags.includes('low_confidence') ||
  business.flags.includes('no_category') ||
  business.flags.includes('category_from_name')

export function assessBuyerMatch(
  ownKind: BusinessCategory | undefined,
  business: PublicBusiness,
): BuyerMatchAssessment {
  const isUncertain = isRecordUncertain(business)
  if (business.category === 'unclear') {
    return {
      fit: 'uncertain_fit',
      label: UNCERTAIN_FIT_LABEL,
      reason: 'Public data does not clearly state this business’s category, so fit needs checking.',
      isUncertain: true,
    }
  }

  const rules = ownKind ? BUYER_RULES[ownKind] : BUYER_RULES.other
  const rule = rules[business.category]
  const shopKindMatches =
    !rule?.shopKinds ||
    business.shopKind === null ||
    rule.shopKinds.includes(business.shopKind)

  if (rule && shopKindMatches) {
    return {
      fit: isUncertain ? 'uncertain_fit' : 'possible_fit',
      label: POSSIBLE_FIT_LABEL,
      reason: isUncertain
        ? `${rule.reason} Public listing details are uncertain, so this match needs checking.`
        : rule.reason,
      isUncertain,
    }
  }

  return {
    fit: 'outside_typical',
    label: OUTSIDE_FIT_LABEL,
    reason: `${marketCategoryLabel(business.category)} is outside the typical buyer categories for your business type.`,
    isUncertain,
  }
}
