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
export const PER_MIRROR_TIMEOUT_MS = 7500
export const TOTAL_BUDGET_MS = 16500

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
  if (!trimmed.startsWith('[out:json]') || !trimmed.endsWith('out center tags;')) {
    return {
      ok: false,
      error: 'Only JSON bounding-box Overpass queries ending with "out center tags;" are permitted.',
    }
  }
  return { ok: true, query: trimmed }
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
        body: `data=${encodeURIComponent(query)}`,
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
      if (!payload || typeof payload !== 'object' || !Array.isArray(payload.elements)) {
        sawInvalidPayload = true
        continue
      }

      return { ok: true, status: 200, payload }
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
