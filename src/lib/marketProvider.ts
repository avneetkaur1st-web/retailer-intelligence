import { createOverpassProvider } from '../marketIntelligence/overpassProvider.ts'
import type { MarketDataProvider } from '../marketIntelligence/types.ts'

export const OVERPASS_PROXY_ENDPOINT = '/api/overpass'
export const OVERPASS_ENDPOINT = 'https://overpass-api.de/api/interpreter'

export const OVERPASS_ENDPOINTS = [
  OVERPASS_ENDPOINT,
  'https://overpass.kumi.systems/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
] as const

// Uses the same-origin Vercel serverless proxy (/api/overpass) in the browser to avoid
// Overpass CORS failures while preserving server-side mirror fallback and timeouts.
export const marketProvider: MarketDataProvider = createOverpassProvider({
  endpoints: [OVERPASS_PROXY_ENDPOINT],
  timeoutMs: 12_000,
})
