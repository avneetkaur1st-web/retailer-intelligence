import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { marketProvider } from '../../src/lib/marketProvider.ts'
import { COVERAGE_NOTICE } from '../../src/marketIntelligence/messages.ts'
import {
  buildOverpassQuery,
  classifyOsmTags,
  createOverpassProvider,
  OVERPASS_CACHE_TTL_MS,
  parseOverpassElements,
  type OverpassElement,
} from '../../src/marketIntelligence/overpassProvider.ts'
import { unconnectedProvider } from '../../src/marketIntelligence/provider.ts'
import { SEARCH_RADII_KM, type MarketQuery } from '../../src/marketIntelligence/types.ts'
import { defaultBuyerFilters } from '../../src/utils/buyerSearch.ts'
import { DEFAULT_RADIUS_KM, defaultFilters } from '../../src/utils/competitorSearch.ts'

const JAIPUR = { lat: 26.9124, lon: 75.7873 }

describe('overpassProvider category mapping and query builder', () => {
  it('maps all 6 retail categories and buyer categories from OSM tags', () => {
    assert.equal(classifyOsmTags({ shop: 'convenience' }).shopKind, 'fmcg_kirana')
    assert.equal(classifyOsmTags({ amenity: 'pharmacy' }).shopKind, 'pharmacy_wellness')
    assert.equal(classifyOsmTags({ shop: 'chemist' }).shopKind, 'pharmacy_wellness')
    assert.equal(classifyOsmTags({ shop: 'electronics' }).shopKind, 'electronics')
    assert.equal(classifyOsmTags({ shop: 'clothes' }).shopKind, 'apparel')
    assert.equal(classifyOsmTags({ shop: 'bakery' }).shopKind, 'food_cold_chain')
    assert.equal(classifyOsmTags({ shop: 'hardware' }).shopKind, 'other')
    assert.equal(classifyOsmTags({ amenity: 'restaurant' }).category, 'food')
    assert.equal(classifyOsmTags({ tourism: 'hotel' }).category, 'accommodation')
    assert.equal(classifyOsmTags({ amenity: 'school' }).category, 'education')
  })

  it('builds Overpass QL with 20 km default radius and nw bounding-box selectors', () => {
    assert.equal(DEFAULT_RADIUS_KM, 20)
    assert.deepEqual(SEARCH_RADII_KM, [2, 5, 10, 20, 25])
    assert.equal(defaultFilters('fmcg_kirana').radiusKm, 20)
    assert.equal(defaultBuyerFilters('fmcg_kirana').radiusKm, 20)

    const ql = buildOverpassQuery({
      center: JAIPUR,
      radiusKm: 20,
      categories: ['shopping'],
      shopKinds: ['fmcg_kirana'],
    })
    assert.match(ql, /\[out:json\]\[timeout:20\];/)
    assert.match(ql, /nw\["shop"~/)
    assert.match(ql, /\(26\.\d+,75\.\d+,27\.\d+,75\.\d+\);/)
    assert.match(ql, /out center tags;/)
  })
})

describe('overpassProvider element parsing and filtering', () => {
  it('parses nodes and ways, normalizes addresses, removes invalid/contact/duplicate items, and filters by radius', async () => {
    const elements: OverpassElement[] = [
      // Valid node (~0.4 km)
      {
        type: 'node',
        id: 1,
        lat: 26.915,
        lon: 75.79,
        tags: {
          name: 'Sharma Kirana',
          shop: 'convenience',
          'addr:street': 'MI Road',
          'addr:city': 'Jaipur',
          'addr:postcode': '302001',
        },
      },
      // Duplicate of Sharma Kirana without address (way) -> should deduplicate
      {
        type: 'way',
        id: 2,
        center: { lat: 26.91501, lon: 75.79001 },
        tags: { name: 'Sharma Kirana', shop: 'convenience' },
      },
      // Valid way (~1.5 km)
      {
        type: 'way',
        id: 3,
        center: { lat: 26.925, lon: 75.795 },
        tags: { name: 'Pink City Supermart', shop: 'supermarket', 'addr:full': 'Bani Park, Jaipur' },
      },
      // Missing name -> excluded
      { type: 'node', id: 4, lat: 26.913, lon: 75.788, tags: { shop: 'convenience' } },
      // Contact number in name -> excluded by privacy guard
      { type: 'node', id: 5, lat: 26.913, lon: 75.788, tags: { name: 'Kirana 9876543210', shop: 'convenience' } },
      // Outside India -> excluded
      { type: 'node', id: 6, lat: 51.5, lon: -0.12, tags: { name: 'London Shop', shop: 'convenience' } },
      // Outside 20 km (~35 km away) -> excluded by radius filter
      { type: 'node', id: 7, lat: 27.2, lon: 75.95, tags: { name: 'Far Away Kirana', shop: 'convenience' } },
    ]

    const query: MarketQuery = {
      center: JAIPUR,
      radiusKm: 20,
      categories: ['shopping'],
      shopKinds: ['fmcg_kirana'],
    }

    const parsed = parseOverpassElements(elements, query)
    assert.equal(parsed.length, 3)

    const provider = createOverpassProvider({
      endpoint: 'https://overpass.example/api',
      fetchFn: (async () => ({
        ok: true,
        status: 200,
        async json() {
          return { elements }
        },
      })) as unknown as typeof fetch,
    })

    const result = await provider.search(query)
    assert.equal(result.status, 'complete')
    if (result.status === 'complete') {
      assert.equal(result.businesses.length, 2)
      assert.equal(result.businesses[0].business.name, 'Sharma Kirana')
      assert.equal(result.businesses[0].business.address, 'MI Road, Jaipur')
      assert.equal(result.businesses[0].business.pin, '302001')
      assert.equal(result.businesses[1].business.name, 'Pink City Supermart')
      assert.ok(result.businesses.every((b) => b.distanceKm <= 20))
    }
  })
})

describe('overpassProvider caching, deduplication, and error handling', () => {
  it('caches complete results for 15 minutes and expires afterward', async () => {
    let nowMs = 1_000_000
    let fetchCount = 0
    const provider = createOverpassProvider({
      endpoint: 'https://overpass.example/api',
      now: () => nowMs,
      fetchFn: (async () => {
        fetchCount += 1
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              elements: [
                { type: 'node', id: 10, lat: 26.915, lon: 75.79, tags: { name: 'Jaipur Electronics', shop: 'electronics' } },
              ],
            }
          },
        }
      }) as unknown as typeof fetch,
    })

    const query: MarketQuery = { center: JAIPUR, radiusKm: 20, categories: ['shopping'], shopKinds: ['electronics'] }
    await provider.search(query)
    nowMs += 5 * 60 * 1000
    await provider.search({ ...query, center: { lat: 26.91241, lon: 75.78731 } }) // same 4dp normalized key
    assert.equal(fetchCount, 1)

    nowMs += OVERPASS_CACHE_TTL_MS + 1
    await provider.search(query)
    assert.equal(fetchCount, 2)
  })

  it('deduplicates concurrent identical requests', async () => {
    let fetchCount = 0
    const provider = createOverpassProvider({
      endpoint: 'https://overpass.example/api',
      fetchFn: (async () => {
        fetchCount += 1
        await new Promise((r) => setTimeout(r, 15))
        return {
          ok: true,
          status: 200,
          async json() {
            return { elements: [] }
          },
        }
      }) as unknown as typeof fetch,
    })

    const query: MarketQuery = { center: JAIPUR, radiusKm: 20, categories: ['food'] }
    const [r1, r2] = await Promise.all([provider.search(query), provider.search(query)])
    assert.equal(fetchCount, 1)
    assert.equal(r1.status, 'complete')
    assert.equal(r2.status, 'complete')
  })

  it('handles HTTP errors, rate limits, timeouts, and network errors without aggressive retries', async () => {
    for (const mode of ['429', '500', 'abort', 'network'] as const) {
      let fetchCount = 0
      const provider = createOverpassProvider({
        endpoint: 'https://overpass.example/api',
        fetchFn: (async () => {
          fetchCount += 1
          if (mode === '429') return { ok: false, status: 429 }
          if (mode === '500') return { ok: false, status: 500 }
          if (mode === 'abort') throw Object.assign(new Error('Aborted'), { name: 'AbortError' })
          throw new Error('Network failure')
        }) as unknown as typeof fetch,
      })

      const res = await provider.search({ center: JAIPUR, radiusKm: 20, categories: ['shopping'] })
      assert.equal(fetchCount, 1)
      assert.equal(res.status, 'unavailable')
      if (res.status === 'unavailable') assert.equal(res.reason, 'data_unavailable')
    }
  })

  it('wires marketProvider to Overpass (not unconnectedProvider) and includes OSM attribution', () => {
    assert.notEqual(marketProvider, unconnectedProvider)
    assert.match(COVERAGE_NOTICE, /OpenStreetMap contributors/)
  })
})
