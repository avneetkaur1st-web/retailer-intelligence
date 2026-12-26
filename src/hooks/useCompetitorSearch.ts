import { useCallback, useEffect, useRef, useState } from 'react'
import { assessCoverage, PROVISIONAL_COVERAGE_RULE, type CoverageStatus } from '../marketIntelligence/coverage.ts'
import type { MarketDataProvider, MarketPoint, MarketQuery, MarketSearchResult } from '../marketIntelligence/types.ts'

export type CompetitorSearchState =
  | { readonly status: 'idle' }
  | { readonly status: 'loading'; readonly query: MarketQuery }
  | {
      readonly status: 'done'
      readonly query: MarketQuery
      readonly result: MarketSearchResult
      readonly coverage: CoverageStatus
    }

/**
 * Coverage is judged on every kind of shop nearby. When the retailer's own
 * search is narrower than that, a second search counts them.
 */
export async function findCoverage(
  provider: MarketDataProvider,
  query: MarketQuery,
  result: MarketSearchResult,
): Promise<CoverageStatus> {
  const own = assessCoverage(query, result, PROVISIONAL_COVERAGE_RULE)
  if (own !== 'unknown' || result.status === 'unavailable') return own
  const shops: MarketQuery = { center: query.center, radiusKm: 5, categories: ['shopping'] }
  return assessCoverage(shops, await provider.search(shops), PROVISIONAL_COVERAGE_RULE)
}

const samePoint = (a: MarketPoint, b: MarketPoint): boolean =>
  Math.abs(a.lat - b.lat) < 1e-6 && Math.abs(a.lon - b.lon) < 1e-6

export function useCompetitorSearch(provider: MarketDataProvider) {
  const [state, setState] = useState<CompetitorSearchState>({ status: 'idle' })
  // Only the newest search may change the page.
  const latest = useRef(0)
  const known = useRef<{ center: MarketPoint; coverage: CoverageStatus } | null>(null)
  useEffect(() => () => { latest.current += 1 }, [])

  const search = useCallback(async (query: MarketQuery) => {
    const run = (latest.current += 1)
    setState({ status: 'loading', query })
    let result: MarketSearchResult
    try {
      result = await provider.search(query)
    } catch {
      result = {
        status: 'unavailable',
        reason: 'data_unavailable',
        problems: [{ kind: 'unavailable_file', file: 'overpass' }],
      }
    }
    if (latest.current !== run) return
    const remembered =
      known.current && samePoint(known.current.center, query.center)
        ? known.current.coverage
        : 'unknown'
    setState({ status: 'done', query, result, coverage: remembered })
    if (remembered !== 'unknown' || result.status === 'unavailable') return
    const direct = assessCoverage(query, result, PROVISIONAL_COVERAGE_RULE)
    if (direct !== 'unknown') {
      known.current = { center: query.center, coverage: direct }
      setState({ status: 'done', query, result, coverage: direct })
      return
    }
    try {
      const coverage = await findCoverage(provider, query, result)
      if (latest.current !== run || coverage === 'unknown') return
      known.current = { center: query.center, coverage }
      setState({ status: 'done', query, result, coverage })
    } catch {
      return
    }
  }, [provider])

  const reset = useCallback(() => {
    latest.current += 1
    setState({ status: 'idle' })
  }, [])

  return { state, search, reset }
}
