import { businessesWithin, sortNearby } from './filtering.ts'
import { isInSupportedArea } from './geo.ts'
import { hasContactDetails } from './privacy.ts'
import type {
  MarketCategory,
  MarketDataProvider,
  MarketPoint,
  MarketQuery,
  MarketSearchResult,
  MatchLabel,
  PublicBusiness,
  ShopKind,
} from './types.ts'

export const OVERPASS_CACHE_TTL_MS = 15 * 60 * 1000
export const OVERPASS_TIMEOUT_MS = 22000
export const OVERPASS_RELEASE = 'osm-overpass'

const SHOP_KIND_TAGS: Readonly<Record<ShopKind, readonly string[]>> = {
  fmcg_kirana: ['convenience', 'supermarket', 'grocery', 'general', 'department_store', 'variety_store', 'kiosk'],
  pharmacy_wellness: ['chemist', 'herbalist', 'medical_supply', 'nutrition_supplements', 'cosmetics'],
  electronics: ['electronics', 'mobile_phone', 'computer', 'appliance', 'hifi', 'electrical'],
  apparel: ['clothes', 'shoes', 'boutique', 'fashion', 'tailor', 'bag', 'jewelry'],
  food_cold_chain: ['bakery', 'beverages', 'dairy', 'butcher', 'greengrocer', 'ice_cream', 'confectionery', 'seafood', 'frozen_food'],
  other: [],
}

const CATEGORY_OVERPASS_FILTERS: Readonly<Record<MarketCategory, readonly string[]>> = {
  shopping: ['["shop"]'],
  food: ['["amenity"~"^(restaurant|cafe|fast_food|bakery|ice_cream|food_court)$"]'],
  accommodation: ['["tourism"~"^(hotel|guest_house|hostel|motel|resort)$"]'],
  health: ['["amenity"~"^(hospital|clinic|doctors|dentist|pharmacy)$"]'],
  education: ['["amenity"~"^(school|college|university|kindergarten|training)$"]'],
  offices: ['["office"]', '["amenity"="bank"]'],
  travel: ['["tourism"="travel_agency"]', '["shop"="travel_agency"]', '["amenity"="bus_station"]'],
  personal_services: ['["shop"~"^(hairdresser|beauty|laundry|dry_cleaning|massage)$"]'],
  fitness: ['["leisure"~"^(fitness_centre|sports_centre|yoga)$"]'],
  vehicle: ['["shop"~"^(car|car_repair|motorcycle|tyres)$"]', '["amenity"~"^(fuel|car_wash)$"]'],
  unclear: [],
}

export interface OverpassElement {
  readonly type: 'node' | 'way' | 'relation' | string
  readonly id: number
  readonly lat?: number
  readonly lon?: number
  readonly center?: { readonly lat?: number; readonly lon?: number }
  readonly tags?: Readonly<Record<string, string>>
}

interface CacheEntry {
  readonly expiresAt: number
  readonly result: MarketSearchResult
}

export interface OverpassProviderOptions {
  readonly endpoint?: string
  readonly endpoints?: readonly string[]
  readonly fetchFn?: typeof fetch
  readonly now?: () => number
  readonly timeoutMs?: number
  readonly cacheTtlMs?: number
}

const RADIANS = Math.PI / 180

export function boundingBox(center: MarketPoint, radiusKm: number): string {
  const latDelta = radiusKm / 110.574
  const lonDelta = radiusKm / (111.32 * Math.max(0.1, Math.cos(center.lat * RADIANS)))
  const south = (center.lat - latDelta).toFixed(4)
  const west = (center.lon - lonDelta).toFixed(4)
  const north = (center.lat + latDelta).toFixed(4)
  const east = (center.lon + lonDelta).toFixed(4)
  return `${south},${west},${north},${east}`
}

export function buildOverpassQuery(query: MarketQuery): string {
  const bbox = boundingBox(query.center, query.radiusKm)
  const selectors = new Set<string>()

  for (const category of query.categories) {
    if (category === 'shopping' && query.shopKinds && query.shopKinds.length > 0) {
      let includeAllShops = false
      const shopValues = new Set<string>()
      let includePharmacyAmenity = false
      for (const kind of query.shopKinds) {
        if (kind === 'other') {
          includeAllShops = true
          continue
        }
        if (kind === 'pharmacy_wellness') includePharmacyAmenity = true
        for (const tag of SHOP_KIND_TAGS[kind]) shopValues.add(tag)
      }
      if (includeAllShops) {
        selectors.add('["shop"]')
      } else if (shopValues.size > 0) {
        selectors.add(`["shop"~"^(${[...shopValues].join('|')})$"]`)
      }
      if (includePharmacyAmenity) {
        selectors.add('["amenity"="pharmacy"]')
      }
    } else {
      for (const filter of CATEGORY_OVERPASS_FILTERS[category]) {
        selectors.add(filter)
      }
    }
  }

  const lines: string[] = []
  for (const sel of selectors) {
    lines.push(`  nw${sel}(${bbox});`)
  }

  return `[out:json][timeout:20];\n(\n${lines.join('\n')}\n);\nout center tags;`
}

export function normalizeCacheKey(query: MarketQuery): string {
  const cats = [...query.categories].sort().join(',')
  const kinds = query.shopKinds ? [...query.shopKinds].sort().join(',') : ''
  return `${query.center.lat.toFixed(4)},${query.center.lon.toFixed(4)}|r=${query.radiusKm}|c=${cats}|s=${kinds}`
}

export function classifyOsmTags(
  tags: Readonly<Record<string, string>>,
): { readonly category: MarketCategory; readonly shopKind: ShopKind | null; readonly sourceType: string | null; readonly match: MatchLabel } {
  const shop = tags.shop?.trim().toLowerCase() ?? ''
  const amenity = tags.amenity?.trim().toLowerCase() ?? ''
  const tourism = tags.tourism?.trim().toLowerCase() ?? ''
  const leisure = tags.leisure?.trim().toLowerCase() ?? ''
  const office = tags.office?.trim().toLowerCase() ?? ''

  if (amenity === 'pharmacy') {
    return { category: 'shopping', shopKind: 'pharmacy_wellness', sourceType: 'pharmacy', match: 'good_match' }
  }
  if (shop) {
    if (shop === 'travel_agency') {
      return { category: 'travel', shopKind: null, sourceType: shop, match: 'good_match' }
    }
    if (/^(hairdresser|beauty|laundry|dry_cleaning|massage)$/.test(shop)) {
      return { category: 'personal_services', shopKind: null, sourceType: shop, match: 'good_match' }
    }
    if (/^(car|car_repair|motorcycle|tyres)$/.test(shop)) {
      return { category: 'vehicle', shopKind: null, sourceType: shop, match: 'good_match' }
    }
    for (const kind of ['fmcg_kirana', 'pharmacy_wellness', 'electronics', 'apparel', 'food_cold_chain'] as const) {
      if (SHOP_KIND_TAGS[kind].includes(shop)) {
        return { category: 'shopping', shopKind: kind, sourceType: shop, match: 'good_match' }
      }
    }
    if (shop === 'yes') {
      return { category: 'shopping', shopKind: 'other', sourceType: 'shop', match: 'needs_checking' }
    }
    return { category: 'shopping', shopKind: 'other', sourceType: shop, match: 'likely' }
  }
  if (/^(restaurant|cafe|fast_food|bakery|ice_cream|food_court)$/.test(amenity)) {
    return { category: 'food', shopKind: null, sourceType: amenity, match: 'good_match' }
  }
  if (/^(hotel|guest_house|hostel|motel|resort)$/.test(tourism)) {
    return { category: 'accommodation', shopKind: null, sourceType: tourism, match: 'good_match' }
  }
  if (/^(hospital|clinic|doctors|dentist)$/.test(amenity)) {
    return { category: 'health', shopKind: null, sourceType: amenity, match: 'good_match' }
  }
  if (/^(school|college|university|kindergarten|training)$/.test(amenity)) {
    return { category: 'education', shopKind: null, sourceType: amenity, match: 'good_match' }
  }
  if (office || amenity === 'bank') {
    return { category: 'offices', shopKind: null, sourceType: office || amenity, match: office === 'yes' ? 'likely' : 'good_match' }
  }
  if (tourism === 'travel_agency' || amenity === 'bus_station') {
    return { category: 'travel', shopKind: null, sourceType: tourism || amenity, match: 'good_match' }
  }
  if (/^(fitness_centre|sports_centre|yoga)$/.test(leisure)) {
    return { category: 'fitness', shopKind: null, sourceType: leisure, match: 'good_match' }
  }
  if (/^(fuel|car_wash)$/.test(amenity)) {
    return { category: 'vehicle', shopKind: null, sourceType: amenity, match: 'good_match' }
  }

  return { category: 'unclear', shopKind: null, sourceType: null, match: 'needs_checking' }
}

function buildOsmAddress(tags: Readonly<Record<string, string>>): { readonly address: string | null; readonly pin: string | null } {
  const full = tags['addr:full']?.trim()
  const parts = full
    ? [full]
    : [
        tags['addr:housename']?.trim(),
        tags['addr:housenumber']?.trim(),
        tags['addr:street']?.trim(),
        tags['addr:suburb']?.trim() || tags['addr:neighbourhood']?.trim(),
        tags['addr:city']?.trim(),
        tags['addr:state']?.trim(),
      ].filter((v): v is string => Boolean(v))

  const joined = parts.join(', ')
  const safeAddress = joined && !hasContactDetails(joined) ? joined : null
  const rawPin = tags['addr:postcode']?.trim() ?? ''
  const pin = /^[1-9]\d{5}$/.test(rawPin) ? rawPin : null
  return { address: safeAddress, pin }
}

function extractPoint(el: OverpassElement): MarketPoint | null {
  const lat = el.type === 'node' ? el.lat : el.center?.lat
  const lon = el.type === 'node' ? el.lon : el.center?.lon
  if (typeof lat !== 'number' || typeof lon !== 'number') return null
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null
  const point = { lat, lon }
  return isInSupportedArea(point) ? point : null
}

function matchesQuery(business: PublicBusiness, query: MarketQuery): boolean {
  if (!query.categories.includes(business.category)) return false
  if (business.category === 'shopping' && query.shopKinds && query.shopKinds.length > 0) {
    return business.shopKind !== null && query.shopKinds.includes(business.shopKind)
  }
  return true
}

export function parseOverpassElements(
  elements: readonly OverpassElement[],
  query: MarketQuery,
): readonly PublicBusiness[] {
  const seen = new Map<string, PublicBusiness>()

  for (const el of elements) {
    if (el.type !== 'node' && el.type !== 'way') continue
    if (!el.tags || typeof el.tags !== 'object') continue
    const position = extractPoint(el)
    if (!position) continue

    const rawName = (el.tags.name ?? el.tags['name:en'] ?? el.tags.brand ?? '').trim()
    if (!rawName || hasContactDetails(rawName)) continue

    const { category, shopKind, sourceType, match } = classifyOsmTags(el.tags)
    const { address, pin } = buildOsmAddress(el.tags)

    const record = {
      key: `osm_${el.type}_${el.id}`,
      name: rawName,
      position,
      category,
      shopKind,
      sourceType,
      match,
      possibleDuplicate: false,
      flags: [],
      address,
      pin,
      website: null,
    } as unknown as PublicBusiness

    if (!matchesQuery(record, query)) continue

    const dedupeKey = `${rawName.toLowerCase()}|${position.lat.toFixed(4)}|${position.lon.toFixed(4)}`
    const existing = seen.get(dedupeKey)
    if (!existing || (!existing.address && record.address)) {
      seen.set(dedupeKey, record)
    }
  }

  return [...seen.values()]
}

export function createOverpassProvider(options: OverpassProviderOptions): MarketDataProvider {
  const endpoints = (
    options.endpoints && options.endpoints.length > 0
      ? options.endpoints
      : options.endpoint
        ? [options.endpoint]
        : []
  ).filter((url) => url.trim().length > 0)
  const fetchFn = options.fetchFn ?? fetch
  const now = options.now ?? Date.now
  const timeoutMs = options.timeoutMs ?? OVERPASS_TIMEOUT_MS
  const cacheTtlMs = options.cacheTtlMs ?? OVERPASS_CACHE_TTL_MS

  const cache = new Map<string, CacheEntry>()
  const inFlight = new Map<string, Promise<MarketSearchResult>>()

  return {
    async search(query: MarketQuery): Promise<MarketSearchResult> {
      if (endpoints.length === 0) {
        return { status: 'unavailable', reason: 'not_connected', problems: [] }
      }
      if (
        !query.categories.length ||
        !Number.isFinite(query.radiusKm) ||
        query.radiusKm <= 0
      ) {
        return { status: 'unavailable', reason: 'invalid_query', problems: [] }
      }
      if (
        !Number.isFinite(query.center.lat) ||
        !Number.isFinite(query.center.lon) ||
        !isInSupportedArea(query.center)
      ) {
        return { status: 'unavailable', reason: 'outside_supported_area', problems: [] }
      }

      const key = normalizeCacheKey(query)
      const cached = cache.get(key)
      if (cached && cached.expiresAt > now()) {
        return cached.result
      }
      if (cached) {
        cache.delete(key)
      }

      const active = inFlight.get(key)
      if (active) {
        return active
      }

      const run = (async (): Promise<MarketSearchResult> => {
        const overpassQuery = buildOverpassQuery(query)
        let sawInvalidPayload = false

        try {
          for (const endpoint of endpoints) {
            const controller = new AbortController()
            const timer = setTimeout(() => controller.abort(), timeoutMs)
            try {
              const response = await fetchFn(
                `${endpoint}?data=${encodeURIComponent(overpassQuery)}`,
                {
                  method: 'GET',
                  signal: controller.signal,
                },
              )

              if (!response.ok) {
                continue
              }

              const payload = (await response.json()) as { elements?: unknown; truncated?: unknown } | null
              if (!payload || !Array.isArray(payload.elements)) {
                sawInvalidPayload = true
                continue
              }

              const parsed = parseOverpassElements(
                payload.elements as OverpassElement[],
                query,
              )
              const nearby = sortNearby(businessesWithin(parsed, query))
              const result: MarketSearchResult =
                payload.truncated === true
                  ? {
                      status: 'incomplete',
                      release: OVERPASS_RELEASE,
                      businesses: nearby,
                      problems: [{ kind: 'result_capped', file: 'overpass' }],
                    }
                  : { status: 'complete', release: OVERPASS_RELEASE, businesses: nearby }
              cache.set(key, { expiresAt: now() + cacheTtlMs, result })
              return result
            } catch {
              continue
            } finally {
              clearTimeout(timer)
            }
          }

          return {
            status: 'unavailable',
            reason: 'data_unavailable',
            problems: [
              {
                kind: sawInvalidPayload ? 'invalid_file' : 'unavailable_file',
                file: 'overpass',
              },
            ],
          }
        } finally {
          inFlight.delete(key)
        }
      })()

      inFlight.set(key, run)
      return run
    },
  }
}
