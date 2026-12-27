// Potential Competitors (MI-2): search rules, marks, the file source and what
// the screen shows. Made-up data only; no network.

import '../fixtures/tsxLoader.ts'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { findCoverage, type CompetitorSearchState } from '../../src/hooks/useCompetitorSearch.ts'
import { MARKET_CATEGORIES } from '../../src/marketIntelligence/categories.ts'
import type { CoverageStatus } from '../../src/marketIntelligence/coverage.ts'
import { createHttpSource } from '../../src/marketIntelligence/httpSource.ts'
import { COVERAGE_NOTICE, INCOMPLETE_MESSAGE, LIMITED_DATA_MESSAGE, NO_RESULTS_MESSAGE } from '../../src/marketIntelligence/messages.ts'
import { createPartitionedProvider, unconnectedProvider, type MarketFileSource } from '../../src/marketIntelligence/provider.ts'
import type { MarketDataProvider, MarketSearchResult, NearbyBusiness } from '../../src/marketIntelligence/types.ts'
import { isPathAllowedForRole, resolveSafePostLoginPath } from '../../src/utils/authValidation.ts'
import { businessAt, mapPosition } from '../../src/utils/competitorMap.ts'
import { markedBusinesses, MARKS_NOTICE, NO_MARKS, setNote, toggleStatus, type CompetitorMarks } from '../../src/utils/competitorMarks.ts'
import {
  defaultFilters, describeCategories, formatDistance, parseShopLocation, RADIUS_OPTIONS, radiusFromOption, resultHeading,
  sameFilters, toggleCategory, toMarketQuery, type CompetitorFilters,
} from '../../src/utils/competitorSearch.ts'
import {
  buildRelease, dataPath, flagBits, memorySource, TEST_CENTER, TEST_RELEASE, testRow, type TestRow,
} from '../fixtures/marketRelease.ts'

const { CompetitorsView } = await import('../../src/components/market/CompetitorsView.tsx')
const { CompetitorResults } = await import('../../src/components/market/CompetitorResults.tsx')
const { CompetitorFiltersPanel } = await import('../../src/components/market/CompetitorFiltersPanel.tsx')

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')
const START = defaultFilters('electronics')
const ALL_SHOPS = defaultFilters(undefined)

const providerFor = (source: MarketFileSource): MarketDataProvider =>
  createPartitionedProvider({
    source, approvals: [{ release: TEST_RELEASE, reviewedOn: '2000-01-02' }], removals: async () => new Set(),
  })
const ROWS: TestRow[] = [
  testRow('Phone Shop', 'electronics', 1),
  testRow('Twin Phones', 'electronics', 3, { label: 1, flags: flagBits('possible_duplicate') }),
  testRow('Unsure Phones', 'electronics', 7, { label: 2, address: '', pin: null }),
  testRow('Far Phones', 'electronics', 20),
  testRow('Clothes Shop', 'apparel', 2, { flags: flagBits('far_from_pin', 'closed') }),
  testRow('Travel Desk', 's_travel', 4),
]
const provider = providerFor(memorySource(buildRelease(ROWS)).source)
const search = (filters: CompetitorFilters, from = provider) => from.search(toMarketQuery(TEST_CENTER, filters))
const found = (result: MarketSearchResult): readonly NearbyBusiness[] => (result.status === 'unavailable' ? [] : result.businesses)
const names = (result: MarketSearchResult) => found(result).map((item) => item.business.name.replace('TEST ', ''))

const render = (result: MarketSearchResult, { coverage = 'unknown' as CoverageStatus, marks = NO_MARKS as CompetitorMarks, applied = START } = {}) =>
  renderToStaticMarkup(h(CompetitorResults, {
    state: { status: 'done', query: toMarketQuery(TEST_CENTER, applied), result, coverage },
    applied, center: TEST_CENTER, marks, onMarksChange: () => {}, onRetry: () => {},
  }))
const rowsOf = (html: string): string[] => html.match(/<li class="py-gutter-md.*?<\/li>/gs) ?? []

describe('competitor search', () => {
  it('starts at 20 km with the shop’s own kind of business', () => {
    assert.deepEqual(START, { radiusKm: 20, categories: ['shopping'], shopKind: 'electronics' })
    assert.equal(ALL_SHOPS.shopKind, 'all')
    assert.deepEqual(toMarketQuery(TEST_CENTER, ALL_SHOPS), { center: TEST_CENTER, radiusKm: 20, categories: ['shopping'] })
  })

  it('offers 2, 5, 10, 20 and 25 km, and each one works', async () => {
    assert.deepEqual(RADIUS_OPTIONS.map((option) => option.label), ['2 km', '5 km', '10 km', '20 km', '25 km'])
    const counts = []
    for (const { value } of RADIUS_OPTIONS) counts.push(names(await search({ ...START, radiusKm: radiusFromOption(value) })).length)
    assert.deepEqual(counts, [1, 2, 3, 4, 4])
    assert.equal(radiusFromOption('7'), 20)
  })

  it('filters by category and kind of shop', async () => {
    assert.deepEqual(names(await search(START)), ['Phone Shop', 'Far Phones', 'Twin Phones', 'Unsure Phones'])
    assert.equal(names(await search(ALL_SHOPS)).length, 5)
    const withTravel = toggleCategory(START, 'travel')
    assert.deepEqual(withTravel.categories, ['shopping', 'travel'])
    assert.equal(names(await search(withTravel)).length, 5)
    const travel = toggleCategory(withTravel, 'shopping')
    assert.deepEqual(names(await search(travel)), ['Travel Desk'])
    // A hidden kind of shop must not limit other categories, or look like a change.
    assert.equal(toMarketQuery(TEST_CENTER, travel).shopKinds, undefined)
    assert.equal(sameFilters(travel, { ...travel, shopKind: 'apparel' }), true)
    assert.equal(sameFilters(START, { ...START, shopKind: 'apparel' }), false)
    assert.equal(sameFilters(START, { ...START, radiusKm: 5 }), false)
    assert.deepEqual(toggleCategory(toggleCategory(START, 'food'), 'food'), START)
  })

  it('says what was searched', () => {
    assert.equal(describeCategories(START), 'Shopping and retail (Consumer Electronics & Audio)')
    assert.equal(describeCategories(toggleCategory(ALL_SHOPS, 'travel')), 'Shopping and retail, Travel')
    assert.equal(describeCategories({ ...ALL_SHOPS, categories: MARKET_CATEGORIES.map((item) => item.value) }), 'All kinds of business')
  })

  it('measures distance from the confirmed location', async () => {
    const distances = found(await search(START)).map((item) => item.distanceKm)
    for (const [i, km] of [1, 20, 3, 7].entries()) assert.ok(Math.abs(distances[i] - km) < 0.01, `${distances[i]}`)
    assert.deepEqual([0.04, 0.5, 9.96].map(formatDistance), ['Under 0.1 km', '0.5 km', '10.0 km'])
  })

  it('takes a location only when it is precise and in India', () => {
    for (const text of ['22.5012, 79.5012', ' (22.5012,79.5012) ', '22.5012° 79.5012°']) {
      assert.deepEqual(parseShopLocation(text), { ok: true, point: { lat: 22.5012, lon: 79.5012 } }, text)
    }
    const error = (text: string) => (parseShopLocation(text) as { error?: string }).error ?? ''
    for (const text of ['', 'Kolkata', '22.5012', '22.5012, 79.5012, 3']) assert.match(error(text), /two numbers/, text)
    assert.match(error('79.5012, 22.5012'), /swapped/)
    assert.match(error('51.5072, -0.1276'), /not in India/)
    for (const text of ['22.5, 79.5', '22.5, 79.5012', '22.5012, 79.5']) assert.match(error(text), /3 digits/, text)
  })

  it('counts every kind of shop to judge coverage, even in a narrow search', async () => {
    assert.equal(await findCoverage(provider, toMarketQuery(TEST_CENTER, START), await search(START)), 'limited')
    const many = Array.from({ length: 500 }, (_, i) => testRow(`Shop ${i}`, 'other', 1))
    const busy = providerFor(memorySource(buildRelease([...ROWS, ...many])).source)
    assert.equal(await findCoverage(busy, toMarketQuery(TEST_CENTER, START), await search(START, busy)), 'not_flagged')
    const none = await unconnectedProvider.search(toMarketQuery(TEST_CENTER, START))
    assert.equal(await findCoverage(unconnectedProvider, toMarketQuery(TEST_CENTER, START), none), 'unknown')
  })
})

describe('results on screen', () => {
  it('show name, category, distance, address and labels', async () => {
    const [phone, , twin, unsure] = rowsOf(render(await search(START))) as [string, string, string, string]
    for (const text of ['TEST Phone Shop', 'Shopping and retail: Consumer Electronics &amp; Audio', '1.0 km', 'TEST Example Road, 100001', 'Good match']) {
      assert.ok(phone.includes(text), text)
    }
    assert.ok(!phone.includes('Possible duplicate'))
    assert.ok(twin.includes('Likely') && twin.includes('Possible duplicate'))
    assert.ok(unsure.includes('Needs checking') && unsure.includes('No address in our data'))
  })

  it('warn when a distance may be wrong or a business may have closed', async () => {
    const html = render(await search({ ...START, shopKind: 'apparel' }))
    assert.ok(html.includes('Distance may be wrong') && html.includes('May have closed.'))
  })

  it('show the first 50 and say how many there are', async () => {
    const many = Array.from({ length: 120 }, (_, i) => testRow(`Shop ${i}`, 'electronics', 1, { label: 2 }))
    const html = render(await search(START, providerFor(memorySource(buildRelease(many)).source)))
    assert.equal(rowsOf(html).length, 50)
    assert.ok(html.includes('120 businesses in our data') && html.includes('Showing 50 of 120') && html.includes('Show more'))
  })

  it('tell an empty area, a partial list and no data apart', async () => {
    const empty = await search({ ...START, categories: ['food'] })
    assert.ok(render(empty).includes(NO_RESULTS_MESSAGE) && !render(empty).includes(INCOMPLETE_MESSAGE))
    assert.equal(resultHeading(empty), '0 businesses in our data')

    const files = buildRelease(ROWS)
    files.delete(dataPath('apparel'))
    const partial = await search(ALL_SHOPS, providerFor(memorySource(files).source))
    const html = render(partial)
    assert.ok(html.includes(INCOMPLETE_MESSAGE) && html.includes('Try again') && !html.includes(NO_RESULTS_MESSAGE))
    assert.equal(resultHeading(partial), 'At least 4 businesses in our data')
    assert.equal(rowsOf(html).length, 4)
    assert.equal(resultHeading({ ...partial, businesses: [] } as MarketSearchResult), 'Results incomplete')

    const gone = render(await search(START, providerFor(memorySource(new Map()).source)))
    assert.ok(gone.includes('Results unavailable') && gone.includes('Check your connection') && gone.includes('Try again'))
    assert.ok(!gone.includes(NO_RESULTS_MESSAGE) && !gone.includes('0 businesses'))
  })

  it('show the limited data notice only when coverage is weak', async () => {
    const result = await search(START)
    assert.ok(render(result, { coverage: 'limited' }).includes(LIMITED_DATA_MESSAGE))
    for (const coverage of ['not_flagged', 'unknown'] as const) assert.ok(!render(result, { coverage }).includes(LIMITED_DATA_MESSAGE))
  })

  it('announce loading', () => {
    const state: CompetitorSearchState = { status: 'loading', query: toMarketQuery(TEST_CENTER, START) }
    const html = renderToStaticMarkup(h(CompetitorResults, {
      state, applied: START, center: TEST_CENTER, marks: NO_MARKS, onMarksChange: () => {}, onRetry: () => {},
    }))
    assert.match(html, /role="status".*Looking within 20 km of your shop/)
  })

  it('never show contact details, even from a badly built file', async () => {
    const bad = [
      ROWS[0], testRow('Shop 9999900000', 'electronics', 1), testRow('Social Shop', 'electronics', 1, { site: 'facebook.com' }),
      testRow('Mail Shop', 'electronics', 1, { address: 'test@example.com' }), testRow('Site Shop', 'electronics', 1, { site: 'example.com' }),
    ]
    const html = render(await search(START, providerFor(memorySource(buildRelease(bad)).source)))
    assert.equal(rowsOf(html).length, 2)
    assert.ok(!/9999900000|example\.com|facebook|tel:|mailto:|href=/.test(html))
    assert.ok(html.includes(INCOMPLETE_MESSAGE))
    assert.ok(!/rating|revenue|footfall|★|₹/i.test(html))
  })
})

describe('before a search', () => {
  const page = (from: MarketDataProvider) => renderToStaticMarkup(h(CompetitorsView, { provider: from, ownKind: 'electronics' }))

  it('asks for the shop’s location and assumes none', () => {
    const html = page(provider)
    assert.ok(html.includes('Your shop’s location is needed') && html.includes(COVERAGE_NOTICE) && html.includes('This temporary location is not saved') && html.includes('OpenStreetMap (Overpass)'))
    assert.match(html, /<input[^>]*value=""/)
    assert.ok(!html.includes('aria-label="Results"'))
    const code = ['src/pages', 'src/components/market', 'src/hooks', 'src/utils', 'src/lib']
      .flatMap((folder) => readdirSync(new URL(`../../${folder}/`, import.meta.url)).filter((name) => /competitor|shoplocation|market(provider)?\./i.test(name)).map((name) => read(`${folder}/${name}`)))
      .join('\n')
    assert.ok(!/kolkata|\b\d{2}\.\d{3,}|navigator\.geolocation/i.test(code))
  })

  it('says so when no data source is connected, and does not ask for a location', () => {
    const html = page(unconnectedProvider)
    assert.ok(html.includes('Market data is not available yet.') && html.includes(COVERAGE_NOTICE) && !html.includes('<input'))
  })

  it('offers only the Competitors view', () => {
    const tabs = /aria-label="Market Intelligence views".*?<\/div>/s.exec(page(provider))![0]
    assert.equal(tabs.match(/<button/g)!.length, 1)
    assert.match(tabs, /aria-pressed="true".*Competitors/)
    assert.ok(!/buyers|insights/i.test(page(provider)))
  })

  it('has the filters, a search and a clear button', () => {
    const panel = (filters: CompetitorFilters) => renderToStaticMarkup(h(CompetitorFiltersPanel, {
      filters, isChanged: true, canClear: true, isLoading: false, onChange: () => {}, onSearch: () => {}, onClear: () => {},
    }))
    const html = panel(START)
    for (const { label } of [...MARKET_CATEGORIES, ...RADIUS_OPTIONS]) assert.ok(html.includes(label), label)
    assert.match(html, /aria-pressed="true"[^>]*>20 km/)
    assert.ok(html.includes('Clear filters') && html.includes('Press Search to update') && html.includes('Kind of shop'))
    const none = panel({ ...START, categories: [] })
    assert.ok(none.includes('Choose at least one kind of business.') && /type="submit" disabled=""|disabled="" [^>]*type="submit"|<button[^>]*disabled=""[^>]*>Search/.test(none))
  })
})

describe('tracking and notes', () => {
  it('mark, change, undo and keep a business through a new search', async () => {
    const [a, b] = found(await search(START)).map((item) => item.business)
    let marks = toggleStatus(NO_MARKS, a, 'tracked')
    assert.equal(marks.get(a.key)!.status, 'tracked')
    marks = toggleStatus(marks, a, 'not_competitor')
    assert.deepEqual(markedBusinesses(marks, 'tracked', TEST_CENTER), [])
    assert.equal(markedBusinesses(marks, 'not_competitor', TEST_CENTER)[0].business, a)
    marks = setNote(toggleStatus(marks, a, 'not_competitor'), b, '  TEST note ')
    assert.deepEqual([...marks.values()].map((mark) => [mark.business.key, mark.status, mark.note]), [[b.key, null, 'TEST note']])
    assert.equal(setNote(marks, b, ' ').size, 0)
    assert.equal(setNote(marks, b, 'x'.repeat(900)).get(b.key)!.note.length, 500)
    assert.equal(NO_MARKS.size, 0)
    const moved = { ...TEST_CENTER, lat: TEST_CENTER.lat + 1 }
    assert.ok(markedBusinesses(toggleStatus(NO_MARKS, a, 'tracked'), 'tracked', moved)[0].distanceKm > 100)
  })

  it('keep marked businesses in the list, with their label and note', async () => {
    const result = await search(START)
    const [a, b] = found(result).map((item) => item.business)
    const html = render(result, { marks: setNote(toggleStatus(NO_MARKS, a, 'not_competitor'), b, 'TEST note') })
    assert.equal(rowsOf(html).length, 4)
    assert.ok(rowsOf(html)[0]!.includes('Undo') && rowsOf(html)[1]!.includes('TEST note'))
    assert.ok(html.includes('Not competitors (1)') && html.includes(MARKS_NOTICE))
    assert.match(MARKS_NOTICE, /not saved/)
  })

  it('are never stored or sent', () => {
    const folder = readdirSync(new URL('../../src/components/market/', import.meta.url)).map((name) => `src/components/market/${name}`)
    for (const path of [...folder, 'src/utils/competitorMarks.ts', 'src/hooks/useCompetitorSearch.ts', 'src/pages/CompetitorsPage.tsx']) {
      assert.ok(!/localStorage|sessionStorage|indexedDB|supabase|fetch\(|document\.cookie|console\./i.test(read(path)), path)
    }
  })
})

describe('distance map', () => {
  it('puts the shop in the middle and north at the top', async () => {
    assert.deepEqual(mapPosition(TEST_CENTER, TEST_CENTER, 10, 400), { x: 200, y: 200 })
    const north = mapPosition(TEST_CENTER, { lat: TEST_CENTER.lat + 10 / 111.2, lon: TEST_CENTER.lon }, 10, 400)
    assert.ok(Math.abs(north.x - 200) < 0.01 && Math.abs(north.y - 12) < 0.01)
    assert.ok(mapPosition(TEST_CENTER, { ...TEST_CENTER, lon: TEST_CENTER.lon + 0.01 }, 10, 400).x > 200)
    const businesses = found(await search(START))
    const at = mapPosition(TEST_CENTER, businesses[1].business.position, 10, 400)
    assert.equal(businessAt(businesses, TEST_CENTER, 10, 400, { x: at.x + 5, y: at.y }), businesses[1])
    assert.equal(businessAt(businesses, TEST_CENTER, 10, 400, { x: 5, y: 395 }), null)
  })

  it('is optional: smaller screens start with the list and a List or Map switch', async () => {
    const html = render(await search(START))
    assert.match(html, /aria-label="Show results as".*aria-pressed="true"[^>]*>List<.*>Map</s)
    assert.ok(!html.includes('<canvas') && rowsOf(html).length === 4)
    assert.match(read('src/components/market/CompetitorResults.tsx'), /useMediaQuery\('\(min-width: 1280px\)'\)/)
  })

  it('uses no map service', () => {
    const map = read('src/components/market/CompetitorMap.tsx') + read('src/utils/competitorMap.ts')
    assert.ok(!/https?:|google|mapbox|leaflet|openstreetmap|<img|<iframe/i.test(map))
    assert.ok(!/google|mapbox|maplibre/i.test(JSON.stringify(JSON.parse(read('package.json')).dependencies)))
  })
})

describe('file source', () => {
  const answer = (...replies: (Response | Error)[]) => {
    const calls: [string, RequestInit][] = []
    const request = (async (url: string, options: RequestInit) => {
      calls.push([url, options])
      const reply = replies[Math.min(calls.length, replies.length) - 1]
      if (reply instanceof Error) throw reply
      return reply
    }) as typeof fetch
    return { calls, source: createHttpSource({ baseUrl: '/data', request, retryDelayMs: 0 }) }
  }

  it('asks for the file and sends no cookies, address or location', async () => {
    const { source, calls } = answer(new Response('ok'))
    assert.deepEqual(await source.read('index.json'), { ok: true, bytes: new TextEncoder().encode('ok') })
    assert.equal(calls[0][0], '/data/index.json')
    assert.deepEqual(Object.keys(calls[0][1]).sort(), ['credentials', 'referrerPolicy', 'signal'])
    assert.deepEqual([calls[0][1].credentials, calls[0][1].referrerPolicy], ['omit', 'no-referrer'])
  })

  it('retries a failure, but not a missing file', async () => {
    const flaky = answer(new Error('offline'), new Response('', { status: 503 }), new Response('ok'))
    assert.equal((await flaky.source.read('a')).ok, true)
    assert.equal(flaky.calls.length, 3)
    const down = answer(new Error('offline'))
    assert.deepEqual(await down.source.read('a'), { ok: false, reason: 'unavailable' })
    assert.equal(down.calls.length, 3)
    const missing = answer(new Response('', { status: 404 }))
    assert.deepEqual(await missing.source.read('a'), { ok: false, reason: 'missing' })
    assert.equal(missing.calls.length, 1)
  })

  it('gives up on a file that never arrives', async () => {
    const request = ((_: string, { signal }: RequestInit) =>
      new Promise((_resolve, reject) => { signal!.addEventListener('abort', () => reject(signal!.reason)) })) as typeof fetch
    // Node needs something else pending while the time limit runs.
    const keepAlive = setTimeout(() => {}, 5000)
    const source = createHttpSource({ baseUrl: '/data', request, timeoutMs: 5, tries: 2, retryDelayMs: 0 })
    assert.deepEqual(await source.read('a'), { ok: false, reason: 'unavailable' })
    clearTimeout(keepAlive)
  })
})

describe('access', () => {
  it('is for retailers only, also after signing in', () => {
    assert.equal(isPathAllowedForRole('/market/competitors', 'retailer'), true)
    assert.equal(isPathAllowedForRole('/market/competitors', 'investor'), false)
    assert.equal(resolveSafePostLoginPath('/market/competitors', 'retailer'), '/market/competitors')
    assert.equal(resolveSafePostLoginPath('/market/competitors', 'investor'), '/marketplace')
    assert.ok(!read('src/components/layout/InvestorHeader.tsx').includes('/market/competitors'))
  })

  it('connects Overpass provider and never imports test fixtures', async () => {
    const { marketProvider } = await import('../../src/lib/marketProvider.ts')
    assert.notEqual(marketProvider, unconnectedProvider)
    assert.ok(!/tests\/fixtures/.test(read('src/pages/CompetitorsPage.tsx')))
  })

  it('clears everything if the shop changes', () => {
    assert.match(read('src/pages/CompetitorsPage.tsx'), /key=\{business\?\.id \?\? 'none'\}/)
  })
})
