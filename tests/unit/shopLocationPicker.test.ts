import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import type { ProfileClient } from '../../src/services/profileService.ts'
import {
  coordsEqual,
  createInitialShopLocationDraft,
  formatCoordinateInput,
  INDIA_DEFAULT_CENTER,
  parseManualCoordinateInputs,
  requestCurrentShopPosition,
  saveShopLocationDraft,
  searchIndiaAddresses,
  type GeolocationLike,
  type NominatimRateLimiter,
} from '../../src/utils/shopLocationPicker.ts'

function makeTrackingClient(error?: { code?: string; message: string }) {
  const updates: Array<{ filters: Array<[string, string]>; payload: Record<string, unknown> }> = []
  const client: ProfileClient = {
    from() {
      return {
        select() {
          throw new Error('unexpected select')
        },
        update(values) {
          return {
            eq(c1, v1) {
              return {
                select() {
                  throw new Error('expected owner filter')
                },
                eq(c2, v2) {
                  updates.push({ filters: [[c1, v1], [c2, v2]], payload: values })
                  return {
                    select() {
                      return {
                        async single() {
                          return error ? { data: null, error } : { data: { id: v1 }, error: null }
                        },
                      }
                    },
                  }
                },
              }
            },
          }
        },
      }
    },
    auth: {
      async updateUser() {
        return { data: null, error: null }
      },
    },
  }
  return { client, updates }
}

test('existing coordinates load cleanly and unset businesses do not default to Kolkata', () => {
  assert.deepEqual(createInitialShopLocationDraft({ latitude: 26.912434, longitude: 75.787271 }), {
    latitude: 26.912434,
    longitude: 75.787271,
  })
  assert.deepEqual(createInitialShopLocationDraft({ latitude: null, longitude: null }), {
    latitude: null,
    longitude: null,
  })
  assert.deepEqual(createInitialShopLocationDraft(null), {
    latitude: null,
    longitude: null,
  })
  // Default India map center is central India (22.5, 79.0), not Kolkata (22.57, 88.36)
  assert.deepEqual(INDIA_DEFAULT_CENTER, { latitude: 22.5, longitude: 79.0 })
})

test('manual coordinate entry handles valid, empty, partial, non-numeric, and out-of-bounds inputs', () => {
  assert.deepEqual(parseManualCoordinateInputs('26.912434', '75.787271'), {
    ok: true,
    value: { latitude: 26.912434, longitude: 75.787271 },
  })
  assert.deepEqual(parseManualCoordinateInputs('   ', ''), {
    ok: true,
    value: { latitude: null, longitude: null },
  })

  const partial = parseManualCoordinateInputs('26.912434', '')
  assert.equal(partial.ok, false)
  if (!partial.ok) assert.match(partial.error, /both latitude and longitude/i)

  const nonNum = parseManualCoordinateInputs('abc', '75.78')
  assert.equal(nonNum.ok, false)
  if (!nonNum.ok) assert.match(nonNum.error, /finite numbers/i)

  const outOfIndia = parseManualCoordinateInputs('51.5074', '-0.1278')
  assert.equal(outOfIndia.ok, false)
  if (!outOfIndia.ok) assert.match(outOfIndia.error, /within India/i)

  assert.equal(formatCoordinateInput(26.9124), '26.912400')
  assert.equal(formatCoordinateInput(null), '')
  assert.equal(coordsEqual({ latitude: 26.9, longitude: 75.8 }, { latitude: 26.9, longitude: 75.8 }), true)
  assert.equal(coordsEqual({ latitude: 26.9, longitude: 75.8 }, { latitude: null, longitude: null }), false)
})

test('address search returns valid India results, enforces rate limit, and never auto-saves', async () => {
  let nowMs = 5000
  const limiter: NominatimRateLimiter = { lastRequestAt: 0 }
  const mockFetch = (async () => ({
    ok: true,
    status: 200,
    async json() {
      return [
        { place_id: 101, display_name: 'MI Road, Jaipur, Rajasthan, India', lat: '26.9154', lon: '75.8055' },
        { place_id: 102, display_name: 'Outside India', lat: '51.50', lon: '-0.12' },
      ]
    },
  })) as unknown as typeof fetch

  const res = await searchIndiaAddresses('MI Road Jaipur', {
    fetchFn: mockFetch,
    rateLimiter: limiter,
    now: () => nowMs,
    cache: new Map(),
  })
  assert.equal(res.ok, true)
  if (res.ok) {
    assert.equal(res.results.length, 1)
    assert.equal(res.results[0].displayName, 'MI Road, Jaipur, Rajasthan, India')
    assert.equal(res.results[0].latitude, 26.9154)
    assert.equal(res.results[0].longitude, 75.8055)
  }

  nowMs += 300
  const throttled = await searchIndiaAddresses('MI Road Jaipur', {
    fetchFn: mockFetch,
    rateLimiter: limiter,
    now: () => nowMs,
    cache: new Map(),
  })
  assert.equal(throttled.ok, false)
  if (!throttled.ok) assert.match(throttled.error, /wait a moment/i)

  nowMs += 1200
  const busyFetch = (async () => ({ ok: false, status: 429 })) as unknown as typeof fetch
  const busy = await searchIndiaAddresses('MI Road Jaipur', {
    fetchFn: busyFetch,
    rateLimiter: limiter,
    now: () => nowMs,
    cache: new Map(),
  })
  assert.equal(busy.ok, false)
  if (!busy.ok) assert.match(busy.error, /temporarily busy/i)
})

test('address search caches identical queries in memory without re-fetching or throttling', async () => {
  let fetchCount = 0
  const limiter: NominatimRateLimiter = { lastRequestAt: 0 }
  const cache = new Map()
  const countingFetch = (async () => {
    fetchCount += 1
    return {
      ok: true,
      status: 200,
      async json() {
        return [{ place_id: 202, display_name: 'FC Road, Pune, Maharashtra, India', lat: '18.5225', lon: '73.8412' }]
      },
    }
  }) as unknown as typeof fetch

  const first = await searchIndiaAddresses('FC Road Pune', {
    fetchFn: countingFetch,
    rateLimiter: limiter,
    now: () => 1000,
    cache,
  })
  const second = await searchIndiaAddresses('  fc road pune  ', {
    fetchFn: countingFetch,
    rateLimiter: limiter,
    now: () => 1050,
    cache,
  })
  assert.equal(first.ok, true)
  assert.equal(second.ok, true)
  assert.equal(fetchCount, 1)
})

test('geolocation handles permission denied, unavailable, timeout, out-of-India, and valid position without saving', async () => {
  const unsupported = await requestCurrentShopPosition(undefined)
  assert.equal(unsupported.ok, false)

  const makeGeo = (mode: 'denied' | 'unavailable' | 'timeout' | 'outside' | 'valid'): GeolocationLike => ({
    getCurrentPosition(success, error) {
      if (mode === 'denied') error({ code: 1, message: 'User denied Geolocation' })
      else if (mode === 'unavailable') error({ code: 2 })
      else if (mode === 'timeout') error({ code: 3 })
      else if (mode === 'outside') success({ coords: { latitude: 1.3521, longitude: 103.8198 } })
      else success({ coords: { latitude: 18.52043, longitude: 73.856744 } })
    },
  })

  const denied = await requestCurrentShopPosition(makeGeo('denied'))
  assert.equal(denied.ok, false)
  if (!denied.ok) assert.match(denied.error, /permission was denied/i)

  const unavail = await requestCurrentShopPosition(makeGeo('unavailable'))
  assert.equal(unavail.ok, false)
  if (!unavail.ok) assert.match(unavail.error, /unavailable/i)

  const timedOut = await requestCurrentShopPosition(makeGeo('timeout'))
  assert.equal(timedOut.ok, false)
  if (!timedOut.ok) assert.match(timedOut.error, /timed out/i)

  const outside = await requestCurrentShopPosition(makeGeo('outside'))
  assert.equal(outside.ok, false)
  if (!outside.ok) assert.match(outside.error, /within India/i)

  const valid = await requestCurrentShopPosition(makeGeo('valid'))
  assert.equal(valid.ok, true)
  if (valid.ok) {
    assert.deepEqual(valid.coords, { latitude: 18.52043, longitude: 73.856744 })
  }
})

test('explicit save and clear persist only on confirmation and surface validation/DB errors', async () => {
  const { client, updates } = makeTrackingClient()

  // Invalid partial pair never hits DB
  const bad = await saveShopLocationDraft(client, 'biz-1', 'user-1', { latitude: 26.9, longitude: null })
  assert.equal(bad.ok, false)
  assert.equal(updates.length, 0)

  // Explicit save persists coordinates
  const saved = await saveShopLocationDraft(client, 'biz-1', 'user-1', { latitude: 26.912434, longitude: 75.787271 })
  assert.equal(saved.ok, true)
  assert.deepEqual(updates.at(-1), {
    filters: [['id', 'biz-1'], ['owner_user_id', 'user-1']],
    payload: { latitude: 26.912434, longitude: 75.787271 },
  })

  // Explicit clear persists paired nulls
  const cleared = await saveShopLocationDraft(client, 'biz-1', 'user-1', { latitude: null, longitude: null })
  assert.equal(cleared.ok, true)
  assert.deepEqual(updates.at(-1)?.payload, { latitude: null, longitude: null })

  // Database failure surfaces cleanly
  const failing = makeTrackingClient({ code: '42703', message: 'column businesses.latitude does not exist' })
  const dbErr = await saveShopLocationDraft(failing.client, 'biz-1', 'user-1', {
    latitude: 26.912434,
    longitude: 75.787271,
  })
  assert.equal(dbErr.ok, false)
  if (!dbErr.ok) assert.match(dbErr.error, /migration 023/i)
})

test('map picker displays OpenStreetMap attribution, lazy-loads, observes resize, and avoids Kolkata defaults', () => {
  const mapSrc = readFileSync(new URL('../../src/components/profile/ShopLocationMap.tsx', import.meta.url), 'utf8')
  const cardSrc = readFileSync(new URL('../../src/components/profile/ShopLocationCard.tsx', import.meta.url), 'utf8')
  assert.match(mapSrc, /OpenStreetMap contributors/)
  assert.match(mapSrc, /ResizeObserver/)
  assert.match(mapSrc, /invalidateSize/)
  assert.match(cardSrc, /lazy\(/)
  assert.match(cardSrc, /<Suspense/)
  assert.match(cardSrc, /disabled=\{!isDirty \|\| hasCoordError\}/)
  assert.doesNotMatch(mapSrc, /Kolkata/i)
  assert.doesNotMatch(cardSrc, /Kolkata/i)
})
