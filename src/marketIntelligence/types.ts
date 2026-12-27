// Shared types of the Market Intelligence module. See README.md in this folder.

import type { BusinessCategory } from '../types/business.ts'

export type MarketCategory =
  | 'shopping'
  | 'food'
  | 'accommodation'
  | 'health'
  | 'education'
  | 'offices'
  | 'travel'
  | 'personal_services'
  | 'fitness'
  | 'vehicle'
  | 'unclear'

/** Shops use the same kinds as the retailer's own business profile. */
export type ShopKind = BusinessCategory

export type MatchLabel = 'good_match' | 'likely' | 'needs_checking'

/** What the data build noted about a record. */
export const DATA_FLAGS = [
  'shared_point',
  'far_from_pin',
  'pin_other_region',
  'listed_in_two_places',
  'possible_duplicate',
  'low_confidence',
  'closed',
  'no_category',
  'default_point',
  'category_from_name',
  'contact_withheld',
] as const
export type DataFlag = (typeof DATA_FLAGS)[number]

export interface MarketPoint {
  readonly lat: number
  readonly lon: number
}

declare const publicationChecked: unique symbol

/**
 * A business record that passed `checkPublicationRow`, the only place that
 * creates one. There is deliberately no field for a phone number, email,
 * social link or contact person.
 *
 * Passing the automated check does not prove that `name` is safe to publish:
 * it can still be a person's name. That is why a release also needs a privacy
 * review and a removal list (see `ReleaseApproval` and `RemovalList`).
 */
export interface PublicBusiness {
  readonly [publicationChecked]: true
  /** One-way identifier, also used for removal requests. */
  readonly key: string
  readonly name: string
  readonly position: MarketPoint
  readonly category: MarketCategory
  /** Only for shops. */
  readonly shopKind: ShopKind | null
  /** The source's own detailed type, such as `mobile_phone_store`. */
  readonly sourceType: string | null
  readonly match: MatchLabel
  readonly possibleDuplicate: boolean
  readonly flags: readonly DataFlag[]
  readonly address: string | null
  readonly pin: string | null
  /** A bare web domain, never a full link. */
  readonly website: string | null
}

export interface NearbyBusiness {
  readonly business: PublicBusiness
  readonly distanceKm: number
}

export const SEARCH_RADII_KM = [2, 5, 10, 20, 25] as const
export type SearchRadiusKm = (typeof SEARCH_RADII_KM)[number]

/** Everything a provider is told. It never includes the shop or its owner. */
export interface MarketQuery {
  readonly center: MarketPoint
  readonly radiusKm: SearchRadiusKm
  readonly categories: readonly MarketCategory[]
  /** Narrows `shopping` to these kinds. Left out: every kind of shop. */
  readonly shopKinds?: readonly ShopKind[]
  /** Left out: the release the provider currently offers. */
  readonly release?: string
}

export type DataProblemKind =
  /** The index lists the file, but it is not there. */
  | 'missing_file'
  /** The file could not be read, for example because the connection failed. */
  | 'unavailable_file'
  /** The file is cut off, changed or not in the agreed format. */
  | 'invalid_file'
  /** The release has a kind of business this version of the app doesn't know. */
  | 'unknown_category'
  /** More businesses matched than the source returns in one answer. */
  | 'result_capped'
  /** Records inside the search area, left out because they failed the privacy check. */
  | 'unsafe_records'

export interface DataProblem {
  readonly kind: DataProblemKind
  readonly file: string
  /** Only for `unsafe_records`: how many were left out. */
  readonly records?: number
}

export type UnavailableReason =
  /** No data source has been connected. */
  | 'not_connected'
  | 'invalid_query'
  | 'outside_supported_area'
  | 'release_not_available'
  /** The release has no recorded privacy review. */
  | 'release_not_approved'
  /** Removal requests could not be checked, so nothing may be shown. */
  | 'removal_list_unavailable'
  /** This browser can't check that files are intact. */
  | 'cannot_verify_files'
  /** Nothing usable could be loaded. */
  | 'data_unavailable'

/**
 * The three outcomes are separate types, so a screen can't show a partial list
 * without seeing that it is partial.
 */
export type MarketSearchResult =
  | {
      readonly status: 'complete'
      readonly release: string
      readonly businesses: readonly NearbyBusiness[]
    }
  | {
      readonly status: 'incomplete'
      readonly release: string
      readonly businesses: readonly NearbyBusiness[]
      readonly problems: readonly [DataProblem, ...DataProblem[]]
    }
  | {
      readonly status: 'unavailable'
      readonly reason: UnavailableReason
      readonly problems: readonly DataProblem[]
    }

/** The only thing screens depend on. Any data source can sit behind it. */
export interface MarketDataProvider {
  /** Never rejects: every failure comes back as `incomplete` or `unavailable`. */
  search(query: MarketQuery): Promise<MarketSearchResult>
}
