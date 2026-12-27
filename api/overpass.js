// =============================================================================
// Vercel Serverless Function: /api/overpass
// Same-origin proxy for public OpenStreetMap Overpass API queries used by
// Market Intelligence (/market/competitors, /market/buyers, /market/insights).
//
// Security & Reliability:
// - Eliminates browser CORS errors on public Overpass mirrors.
// - Strictly validates Overpass QL query format & length (prevents open-proxy abuse).
// - Enforces per-mirror timeout and overall request budget.
// - Returns safe JSON error payloads without exposing stack traces or secrets.
// =============================================================================

export const UPSTREAM_OVERPASS_ENDPOINTS = Object.freeze([
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
])

export const MAX_QUERY_LENGTH = 4096
export const PER_MIRROR_TIMEOUT_MS = 4500
export const TOTAL_BUDGET_MS = 9000
export const MAX_RETURNED_ELEMENTS = 400
export const BROAD_QUERY_UPSTREAM_LIMIT = 450

const RELEVANT_OSM_TAGS = new Set([
  'name',
  'name:en',
  'brand',
  'shop',
  'amenity',
  'tourism',
  'leisure',
  'office',
  'addr:full',
  'addr:housename',
  'addr:housenumber',
  'addr:street',
  'addr:suburb',
  'addr:neighbourhood',
  'addr:city',
  'addr:state',
  'addr:postcode',
])

// Only the shape the app itself sends: a few node/way selectors on business
// tags, each inside a small bounding box. Anything else is refused, so the proxy
// cannot be used to run arbitrary (or very expensive) Overpass queries.
const QUERY_RE = /^\[out:json\](?:\[timeout:(\d{1,2})\])?;\s*\(([\s\S]*)\);\s*out center tags(?:\s+(\d{1,4}))?;$/
const SELECTOR_RE =
  /^nw\["(?:shop|amenity|office|tourism|leisure)"(?:(?:=|~)"[A-Za-z_^$()|]{1,400}")?\]\((-?\d{1,3}(?:\.\d{1,7})?),(-?\d{1,3}(?:\.\d{1,7})?),(-?\d{1,3}(?:\.\d{1,7})?),(-?\d{1,3}(?:\.\d{1,7})?)\);$/
export const MAX_SELECTORS = 24
export const MAX_BBOX_DEGREES = 1.1
export const MAX_QUERY_TIMEOUT_SECONDS = 25

function isAllowedSelector(line) {
  const match = SELECTOR_RE.exec(line)
  if (!match) return false
  const [south, west, north, east] = match.slice(1, 5).map(Number)
  return (
    south >= -90 && north <= 90 && west >= -180 && east <= 180 &&
    north > south && east > west &&
    north - south <= MAX_BBOX_DEGREES && east - west <= MAX_BBOX_DEGREES
  )
}

// Best-effort limit per caller. Each serverless instance keeps its own count,
// so this slows abuse down; it is not a hard quota.
export const RATE_LIMIT_MAX = 30
export const RATE_LIMIT_WINDOW_MS = 60_000
const recentCalls = new Map()

export function isRateLimited(caller, now = Date.now()) {
  if (recentCalls.size > 5000) recentCalls.clear()
  const calls = (recentCalls.get(caller) ?? []).filter((at) => now - at < RATE_LIMIT_WINDOW_MS)
  const limited = calls.length >= RATE_LIMIT_MAX
  if (!limited) calls.push(now)
  recentCalls.set(caller, calls)
  return limited
}

export function validateOverpassQuery(raw) {
  if (typeof raw !== 'string') {
    return { ok: false, error: 'Missing required "data" query parameter.' }
  }
  const trimmed = raw.trim()
  if (trimmed.length === 0) {
    return { ok: false, error: 'Overpass query cannot be empty.' }
  }
  if (trimmed.length > MAX_QUERY_LENGTH) {
    return { ok: false, error: `Overpass query exceeds maximum length (${MAX_QUERY_LENGTH} chars).` }
  }
  // Reject control characters other than \n, \r, \t
  for (let i = 0; i < trimmed.length; i += 1) {
    const code = trimmed.charCodeAt(i)
    if (code < 32 && code !== 9 && code !== 10 && code !== 13) {
      return { ok: false, error: 'Overpass query contains disallowed control characters.' }
    }
  }
  const match = QUERY_RE.exec(trimmed)
  if (!match) {
    return {
      ok: false,
      error: 'Only JSON bounding-box Overpass queries ending with "out center tags;" are permitted.',
    }
  }
  if (match[1] !== undefined && Number(match[1]) > MAX_QUERY_TIMEOUT_SECONDS) {
    return { ok: false, error: 'Overpass query timeout is too long.' }
  }
  const selectors = match[2].split('\n').map((line) => line.trim()).filter(Boolean)
  if (selectors.length < 1 || selectors.length > MAX_SELECTORS || !selectors.every(isAllowedSelector)) {
    return { ok: false, error: 'Only nearby-business selectors with a small bounding box are permitted.' }
  }
  if (match[3] !== undefined) {
    const requestedLimit = Number(match[3])
    if (!Number.isInteger(requestedLimit) || requestedLimit < 1 || requestedLimit > 1000) {
      return { ok: false, error: 'Overpass element limit must be between 1 and 1000.' }
    }
  }
  return { ok: true, query: trimmed }
}

/**
 * Bounds broad multi-selector or unfiltered `nw["shop"]` queries before sending
 * upstream so Overpass does not serialize multi-megabyte metro payloads.
 */
export function boundBroadOverpassQuery(query, limit = BROAD_QUERY_UPSTREAM_LIMIT) {
  if (/out center tags\s+\d+;$/i.test(query)) {
    return query
  }
  const isBroadShop = query.includes('nw["shop"](')
  const selectorCount = (query.match(/^\s*nw\[/gm) ?? []).length
  if (isBroadShop || selectorCount >= 3) {
    return query.replace(/out center tags;$/, `out center tags ${limit};`)
  }
  return query
}

const BBOX_RE = /\((-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)\)/

/**
 * Parses the first bounding box `(south,west,north,east)` from an Overpass QL
 * query and returns its midpoint `{ lat, lon }`, or `null` if unavailable.
 */
export function extractBboxCenter(query) {
  if (typeof query !== 'string') return null
  const m = BBOX_RE.exec(query)
  if (!m) return null
  const south = Number(m[1])
  const west = Number(m[2])
  const north = Number(m[3])
  const east = Number(m[4])
  if (![south, west, north, east].every(Number.isFinite)) return null
  return { lat: (south + north) / 2, lon: (west + east) / 2 }
}

/**
 * Trims upstream Overpass responses server-side to named node/way elements and
 * only the tags required by competitor, buyer, and insights parsing. When a
 * bounding-box center is supplied, elements are sorted by geographic proximity
 * before applying `maxElements` so nearby shops are never dropped by OSM ID order.
 */
export function trimOverpassPayload(
  payload,
  maxElements = MAX_RETURNED_ELEMENTS,
  center = null,
) {
  if (!payload || typeof payload !== 'object' || !Array.isArray(payload.elements)) {
    return null
  }
  const candidates = []
  for (const el of payload.elements) {
    if (!el || (el.type !== 'node' && el.type !== 'way')) continue
    if (!el.tags || typeof el.tags !== 'object') continue
    const hasName = Boolean(
      (typeof el.tags.name === 'string' && el.tags.name.trim()) ||
        (typeof el.tags['name:en'] === 'string' && el.tags['name:en'].trim()) ||
        (typeof el.tags.brand === 'string' && el.tags.brand.trim()),
    )
    if (!hasName) continue

    const lat = el.type === 'node' ? el.lat : el.center?.lat
    const lon = el.type === 'node' ? el.lon : el.center?.lon
    if (typeof lat !== 'number' || typeof lon !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lon)) {
      continue
    }

    const filteredTags = {}
    for (const [k, v] of Object.entries(el.tags)) {
      if (RELEVANT_OSM_TAGS.has(k) && typeof v === 'string') {
        filteredTags[k] = v
      }
    }

    const slim = {
      type: el.type,
      id: el.id,
      tags: filteredTags,
    }
    if (el.type === 'node') {
      slim.lat = lat
      slim.lon = lon
    } else {
      slim.center = { lat, lon }
    }

    const distSq =
      center && Number.isFinite(center.lat) && Number.isFinite(center.lon)
        ? (lat - center.lat) ** 2 + (lon - center.lon) ** 2
        : 0
    candidates.push({ slim, distSq })
  }

  if (center && Number.isFinite(center.lat) && Number.isFinite(center.lon)) {
    candidates.sort((a, b) => a.distSq - b.distSq)
  }

  return {
    elements: candidates.slice(0, maxElements).map((c) => c.slim),
    // Said plainly so that the app never presents a cut list as a full count.
    truncated: candidates.length > maxElements,
  }
}

export async function fetchFromOverpassMirrors(
  query,
  options = {},
) {
  const endpoints = options.endpoints ?? UPSTREAM_OVERPASS_ENDPOINTS
  const fetchFn = options.fetchFn ?? globalThis.fetch
  const perMirrorTimeoutMs = options.perMirrorTimeoutMs ?? PER_MIRROR_TIMEOUT_MS
  const totalBudgetMs = options.totalBudgetMs ?? TOTAL_BUDGET_MS
  const now = options.now ?? Date.now

  const upstreamQuery = boundBroadOverpassQuery(query)
  const deadline = now() + totalBudgetMs
  let sawTimeout = false
  let sawInvalidPayload = false

  for (const endpoint of endpoints) {
    const remaining = deadline - now()
    if (remaining <= 200) {
      sawTimeout = true
      break
    }

    const attemptTimeout = Math.min(perMirrorTimeoutMs, remaining)
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), attemptTimeout)

    try {
      const response = await fetchFn(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          Accept: 'application/json',
          'User-Agent': 'RetailerIntelligence-MarketProxy/1.0',
        },
        body: `data=${encodeURIComponent(upstreamQuery)}`,
        redirect: 'error',
        signal: controller.signal,
      })

      if (!response.ok) {
        if (response.status === 504 || response.status === 408) {
          sawTimeout = true
        }
        continue
      }

      const payload = await response.json()
      const slimPayload = trimOverpassPayload(
        payload,
        MAX_RETURNED_ELEMENTS,
        extractBboxCenter(upstreamQuery),
      )
      if (!slimPayload) {
        sawInvalidPayload = true
        continue
      }

      if (upstreamQuery !== query && payload.elements.length >= BROAD_QUERY_UPSTREAM_LIMIT) {
        slimPayload.truncated = true
      }

      return { ok: true, status: 200, payload: slimPayload }
    } catch (err) {
      if (err && (err.name === 'AbortError' || err.name === 'TimeoutError')) {
        sawTimeout = true
      }
      continue
    } finally {
      clearTimeout(timer)
    }
  }

  return {
    ok: false,
    status: sawTimeout && !sawInvalidPayload ? 504 : 502,
    error: sawTimeout && !sawInvalidPayload
      ? 'Upstream OpenStreetMap Overpass mirrors timed out.'
      : 'Upstream OpenStreetMap Overpass mirrors are currently unavailable.',
  }
}

function extractQueryParam(req) {
  if (req?.query && typeof req.query.data === 'string') {
    return req.query.data
  }
  if (typeof req?.url === 'string') {
    try {
      const parsed = new URL(req.url, 'https://localhost')
      return parsed.searchParams.get('data')
    } catch {
      return null
    }
  }
  return null
}

export default async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('X-Content-Type-Options', 'nosniff')

  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET')
    return res.status(405).json({ error: 'Method not allowed. Use GET.' })
  }

  // Browsers say where a request came from; other websites may not use this.
  if (req.headers?.['sec-fetch-site'] === 'cross-site') {
    return res.status(403).json({ error: 'This proxy only serves the Retailer Intelligence app.' })
  }
  const caller = String(req.headers?.['x-forwarded-for'] ?? '').split(',')[0].trim()
  if (caller && isRateLimited(caller)) {
    res.setHeader('Retry-After', '60')
    return res.status(429).json({ error: 'Too many searches. Wait a minute and try again.' })
  }

  const validation = validateOverpassQuery(extractQueryParam(req))
  if (!validation.ok) {
    return res.status(400).json({ error: validation.error })
  }

  const upstream = await fetchFromOverpassMirrors(validation.query)
  if (!upstream.ok) {
    res.setHeader('Cache-Control', 'no-store')
    return res.status(upstream.status).json({ error: upstream.error })
  }

  res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=600')
  return res.status(200).json(upstream.payload)
}
