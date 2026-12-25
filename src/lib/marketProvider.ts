import { createOverpassProvider } from '../marketIntelligence/overpassProvider.ts'
import type { MarketDataProvider } from '../marketIntelligence/types.ts'

export const OVERPASS_ENDPOINT = 'https://overpass-api.de/api/interpreter'

export const OVERPASS_ENDPOINTS = [
  OVERPASS_ENDPOINT,
  'https://overpass.kumi.systems/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
] as const

// Connects Market Intelligence screens to free public OpenStreetMap Overpass APIs with mirror fallback.
export const marketProvider: MarketDataProvider = createOverpassProvider({
  endpoints: OVERPASS_ENDPOINTS,
})
