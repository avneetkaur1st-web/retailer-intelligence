import { createOverpassProvider } from '../marketIntelligence/overpassProvider.ts'
import type { MarketDataProvider } from '../marketIntelligence/types.ts'

export const OVERPASS_ENDPOINT = 'https://overpass-api.de/api/interpreter'

// Connects Market Intelligence screens to the free public OpenStreetMap Overpass API.
export const marketProvider: MarketDataProvider = createOverpassProvider({
  endpoint: OVERPASS_ENDPOINT,
})
