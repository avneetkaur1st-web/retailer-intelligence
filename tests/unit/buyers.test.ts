// Potential Buyers (MI-3): buyer matching, search rules, saved buyers,
// privacy-safe rendering, and responsive layout. Made-up data only; no network.

import '../fixtures/tsxLoader.ts'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { type CompetitorSearchState } from '../../src/hooks/useCompetitorSearch.ts'
import { COVERAGE_NOTICE, INCOMPLETE_MESSAGE, NO_RESULTS_MESSAGE } from '../../src/marketIntelligence/messages.ts'
import { createPartitionedProvider, unconnectedProvider, type MarketFileSource } from '../../src/marketIntelligence/provider.ts'
import type { MarketDataProvider, MarketSearchResult, NearbyBusiness, PublicBusiness } from '../../src/marketIntelligence/types.ts'
import { isPathAllowedForRole, resolveSafePostLoginPath } from '../../src/utils/authValidation.ts'
import {
  assessBuyerMatch, defaultBuyerCategories, OUTSIDE_FIT_LABEL, POSSIBLE_FIT_LABEL, UNCERTAIN_FIT_LABEL,
} from '../../src/utils/buyerMatching.ts'
import {
  BUYER_NOTE_LIMIT, NO_SAVED_BUYERS, removeSavedBuyer, SAVED_BUYERS_NOTICE, savedBuyerBusinesses,
  setBuyerNote, toggleSavedBuyer, type SavedBuyersMap,
} from '../../src/utils/buyerSaved.ts'
import { BUYER_MATCH_DISCLAIMER, defaultBuyerFilters, toggleBuyerCategory, type BuyerFilters } from '../../src/utils/buyerSearch.ts'
import { RADIUS_OPTIONS, radiusFromOption, toMarketQuery } from '../../src/utils/competitorSearch.ts'
import {
  buildRelease, dataPath, flagBits, memorySource, TEST_CENTER, TEST_RELEASE, testRow, type TestRow,
} from '../fixtures/marketRelease.ts'

const { BuyersView } = await import('../../src/components/market/BuyersView.tsx')
const { BuyerResults } = await import('../../src/components/market/BuyerResults.tsx')
const { BuyerFiltersPanel } = await import('../../src/components/market/BuyerFiltersPanel.tsx')
const { MarketIntelligenceTabs } = await import('../../src/components/market/MarketIntelligenceTabs.tsx')

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')
const START = defaultBuyerFilters('fmcg_kirana')

const providerFor = (source: MarketFileSource): MarketDataProvider =>
  createPartitionedProvider({
    source, approvals: [{ release: TEST_RELEASE, reviewedOn: '2000-01-02' }], removals: async () => new Set(),
  })

const ROWS: TestRow[] = [
  testRow('Spice Cafe', 'b_restaurant', 1),
  testRow('Corner Kirana', 'fmcg_kirana', 3, { label: 1, flags: flagBits('possible_duplicate') }),
  testRow('Grand Stay', 'b_hotel', 7, { label: 2, address: '', pin: null }),
  testRow('Far Diner', 'b_restaurant', 20),
  testRow('Fashion Hub', 'apparel', 2),
  testRow('Mystery Place', 'unclear', 4, { label: 2 }),
  testRow('Auto Garage', 's_vehicle', 2),
]

const provider = providerFor(memorySource(buildRelease(ROWS)).source)
const search = (filters: BuyerFilters, from = provider) => from.search(toMarketQuery(TEST_CENTER, filters))
const found = (result: MarketSearchResult): readonly NearbyBusiness[] => (result.status === 'unavailable' ? [] : result.businesses)
const names = (result: MarketSearchResult) => found(result).map((item) => item.business.name.replace('TEST ', ''))

const renderResults = (
  result: MarketSearchResult,
  { savedBuyers = NO_SAVED_BUYERS as SavedBuyersMap, applied = START, ownKind = 'fmcg_kirana' as const } = {},
) =>
  renderToStaticMarkup(h(BuyerResults, {
    state: { status: 'done', query: toMarketQuery(TEST_CENTER, applied), result, coverage: 'unknown' },
    applied,
    center: TEST_CENTER,
    ownKind,
    savedBuyers,
    onSavedBuyersChange: () => {},
    onRetry: () => {},
  }))

const rowsOf = (html: string): string[] => html.match(/<li class="py-gutter-md.*?<\/li>/gs) ?? []

describe('buyer matching', () => {
  it('maps retailer categories to relevant potential buyer categories', () => {
    assert.deepEqual(defaultBuyerCategories('fmcg_kirana'), ['food', 'accommodation', 'shopping'])
    assert.deepEqual(defaultBuyerCategories('apparel'), ['shopping', 'personal_services'])
    assert.deepEqual(defaultBuyerCategories('electronics'), ['shopping', 'offices', 'education'])
    assert.deepEqual(defaultBuyerCategories('pharmacy_wellness'), ['health', 'shopping', 'fitness', 'personal_services'])
    assert.deepEqual(defaultBuyerCategories('food_cold_chain'), ['food', 'accommodation', 'shopping'])
    assert.deepEqual(defaultBuyerCategories('other'), ['shopping', 'offices', 'accommodation', 'education'])
  })

  it('distinguishes relevant and irrelevant category matches with explanations', async () => {
    const all = await search({ ...START, categories: ['food', 'shopping', 'vehicle'] })
    const items = found(all).map((entry) => entry.business)
    const cafe = items.find((b) => b.name === 'TEST Spice Cafe')!
    const garage = items.find((b) => b.name === 'TEST Auto Garage')!

    const cafeFit = assessBuyerMatch('fmcg_kirana', cafe)
    assert.equal(cafeFit.fit, 'possible_fit')
    assert.equal(cafeFit.label, POSSIBLE_FIT_LABEL)
    assert.match(cafeFit.reason, /Restaurants and cafés/)

    const garageFit = assessBuyerMatch('fmcg_kirana', garage)
    assert.equal(garageFit.fit, 'outside_typical')
    assert.equal(garageFit.label, OUTSIDE_FIT_LABEL)
    assert.match(garageFit.reason, /outside the typical buyer categories/)
  })

  it('labels uncertain matches clearly', async () => {
    const all = await search({ ...START, categories: ['accommodation', 'unclear'] })
    const items = found(all).map((entry) => entry.business)
    const hotel = items.find((b) => b.name === 'TEST Grand Stay')!
    const unclear = items.find((b) => b.name === 'TEST Mystery Place')!

    const hotelFit = assessBuyerMatch('fmcg_kirana', hotel)
    assert.equal(hotelFit.fit, 'uncertain_fit')
    assert.equal(hotelFit.isUncertain, true)
    assert.match(hotelFit.reason, /needs checking/)

    const unclearFit = assessBuyerMatch('fmcg_kirana', unclear)
    assert.equal(unclearFit.fit, 'uncertain_fit')
    assert.equal(unclearFit.label, UNCERTAIN_FIT_LABEL)
    assert.equal(unclearFit.isUncertain, true)
  })
})

describe('buyer search and filtering', () => {
  it('defaults to 20 km and supports 2, 5, 10, 20, and 25 km radii', async () => {
    assert.equal(START.radiusKm, 20)
    assert.deepEqual(RADIUS_OPTIONS.map((o) => o.label), ['2 km', '5 km', '10 km', '20 km', '25 km'])
    const counts = []
    for (const { value } of RADIUS_OPTIONS) {
      counts.push(names(await search({ ...START, radiusKm: radiusFromOption(value) })).length)
    }
    assert.deepEqual(counts, [2, 3, 4, 5, 5])
  })

  it('filters by category and toggles categories consistently', async () => {
    const foodOnly = toggleBuyerCategory(toggleBuyerCategory(START, 'accommodation'), 'shopping')
    assert.deepEqual(foodOnly.categories, ['food'])
    assert.deepEqual(names(await search(foodOnly)), ['Spice Cafe', 'Far Diner'])
  })

  it('shows distance, duplicate, confidence labels, and matching explanation in results', async () => {
    const html = renderResults(await search(START))
    const rows = rowsOf(html)
    assert.equal(rows.length, 5)
    const [cafe, fashion, , kirana, hotel] = rows as [string, string, string, string, string]

    assert.ok(cafe.includes('TEST Spice Cafe'))
    assert.ok(cafe.includes('1.0 km'))
    assert.ok(cafe.includes(POSSIBLE_FIT_LABEL))
    assert.ok(cafe.includes('Good match'))

    assert.ok(fashion.includes('TEST Fashion Hub') && fashion.includes(OUTSIDE_FIT_LABEL))
    assert.ok(kirana.includes('Likely') && kirana.includes('Possible duplicate'))
    assert.ok(hotel.includes('Needs checking') && hotel.includes('No address in our data'))
  })

  it('renders disclaimers, empty, incomplete, loading, and no-host-connected states', async () => {
    const disconnectedHtml = renderToStaticMarkup(
      h(MemoryRouter, null, h(BuyersView, { provider: unconnectedProvider, ownKind: 'fmcg_kirana' })),
    )
    assert.ok(disconnectedHtml.includes('Market data is not available yet.'))
    assert.ok(disconnectedHtml.includes(BUYER_MATCH_DISCLAIMER))
    assert.ok(disconnectedHtml.includes(COVERAGE_NOTICE))
    assert.ok(!disconnectedHtml.includes('<input'))

    const empty = await search({ ...START, categories: ['education'] })
    const emptyHtml = renderResults(empty)
    assert.ok(emptyHtml.includes(NO_RESULTS_MESSAGE) && !emptyHtml.includes(INCOMPLETE_MESSAGE))

    const files = buildRelease(ROWS)
    files.delete(dataPath('b_hotel'))
    const partial = await search(START, providerFor(memorySource(files).source))
    const partialHtml = renderResults(partial)
    assert.ok(partialHtml.includes(INCOMPLETE_MESSAGE) && partialHtml.includes('Try again'))

    const loadingState: CompetitorSearchState = { status: 'loading', query: toMarketQuery(TEST_CENTER, START) }
    const loadingHtml = renderToStaticMarkup(
      h(BuyerResults, {
        state: loadingState,
        applied: START,
        center: TEST_CENTER,
        ownKind: 'fmcg_kirana',
        savedBuyers: NO_SAVED_BUYERS,
        onSavedBuyersChange: () => {},
        onRetry: () => {},
      }),
    )
    assert.match(loadingHtml, /role="status".*Looking within 20 km of your shop/)
  })

  it('renders filter controls and disables search when no category is chosen', () => {
    const html = renderToStaticMarkup(
      h(BuyerFiltersPanel, {
        filters: { ...START, categories: [] },
        isChanged: true,
        canClear: true,
        isLoading: false,
        onChange: () => {},
        onSearch: () => {},
        onClear: () => {},
      }),
    )
    assert.ok(html.includes('Choose at least one kind of business.'))
    assert.ok(html.includes('Clear filters'))
  })
})

describe('temporary saved buyers and notes', () => {
  it('saves, adds private notes, and removes saved buyers in memory only', async () => {
    const [a, b] = found(await search(START)).map((item) => item.business) as [PublicBusiness, PublicBusiness]
    let saved = toggleSavedBuyer(NO_SAVED_BUYERS, a)
    assert.equal(saved.get(a.key)?.saved, true)
    assert.equal(savedBuyerBusinesses(saved, TEST_CENTER).length, 1)

    saved = setBuyerNote(saved, a, '  TEST buyer note ')
    assert.equal(saved.get(a.key)?.note, 'TEST buyer note')
    assert.equal(setBuyerNote(saved, b, 'x'.repeat(900)).get(b.key)?.note.length, BUYER_NOTE_LIMIT)

    saved = removeSavedBuyer(saved, a.key)
    assert.equal(saved.get(a.key)?.saved, false)
    assert.equal(savedBuyerBusinesses(saved, TEST_CENTER).length, 0)

    const removedWithoutNote = removeSavedBuyer(toggleSavedBuyer(NO_SAVED_BUYERS, b), b.key)
    assert.equal(removedWithoutNote.size, 0)
  })

  it('displays saved buyer badge, note, and temporary notice', async () => {
    const result = await search(START)
    const [a] = found(result).map((item) => item.business)
    const saved = setBuyerNote(toggleSavedBuyer(NO_SAVED_BUYERS, a), a, 'TEST private note')
    const html = renderResults(result, { savedBuyers: saved })
    assert.ok(html.includes('Saved buyers (1)'))
    assert.ok(html.includes('Saved buyer'))
    assert.ok(html.includes('TEST private note'))
    assert.ok(html.includes(SAVED_BUYERS_NOTICE))
  })
})

describe('privacy, access, and responsive layout', () => {
  it('never renders contact details or stores buyer notes/location persistently', async () => {
    const bad = [
      ROWS[0],
      testRow('Cafe 9999900000', 'b_restaurant', 1),
      testRow('Social Cafe', 'b_restaurant', 1, { site: 'facebook.com' }),
      testRow('Mail Cafe', 'b_restaurant', 1, { address: 'test@example.com' }),
    ]
    const html = renderResults(await search(START, providerFor(memorySource(buildRelease(bad)).source)))
    assert.equal(rowsOf(html).length, 1)
    assert.ok(!/9999900000|example\.com|facebook|tel:|mailto:|href=/.test(html))

    const marketFiles = readdirSync(new URL('../../src/components/market/', import.meta.url)).map((n) => `src/components/market/${n}`)
    for (const path of [
      ...marketFiles,
      'src/utils/buyerMatching.ts',
      'src/utils/buyerSaved.ts',
      'src/utils/buyerSearch.ts',
      'src/context/MarketLocationContext.tsx',
      'src/pages/BuyersPage.tsx',
    ]) {
      assert.ok(!/localStorage|sessionStorage|indexedDB|supabase|fetch\(|document\.cookie|console\./i.test(read(path)), path)
    }
  })

  it('restricts /market/buyers to retailers only and provides both Market Intelligence tabs', () => {
    assert.equal(isPathAllowedForRole('/market/buyers', 'retailer'), true)
    assert.equal(isPathAllowedForRole('/market/buyers', 'investor'), false)
    assert.equal(resolveSafePostLoginPath('/market/buyers', 'retailer'), '/market/buyers')
    assert.equal(resolveSafePostLoginPath('/market/buyers', 'investor'), '/marketplace')
    assert.ok(!read('src/components/layout/InvestorHeader.tsx').includes('/market/buyers'))

    const app = read('src/App.tsx')
    const retailer = app.indexOf("<ProtectedRoute allowedRoles={['retailer']} />")
    const setup = app.indexOf('<RequireBusinessSetup />')
    const investor = app.indexOf("<ProtectedRoute allowedRoles={['investor']} />")
    const buyersRoute = app.indexOf('path="/market/buyers"')
    assert.ok(retailer > 0 && setup > retailer && buyersRoute > setup && buyersRoute < investor)

    const tabsHtml = renderToStaticMarkup(h(MemoryRouter, null, h(MarketIntelligenceTabs, { active: 'buyers' })))
    assert.ok(tabsHtml.includes('Potential Buyers') && tabsHtml.includes('Potential Competitors'))
    assert.ok(tabsHtml.includes('href="/market/buyers"') && tabsHtml.includes('href="/market/competitors"'))
  })

  it('starts with list view and List/Map switch on mobile', async () => {
    const html = renderResults(await search(START))
    assert.match(html, /aria-label="Show results as".*aria-pressed="true"[^>]*>List<.*>Map</s)
    assert.ok(!html.includes('<canvas') && rowsOf(html).length === 5)
  })
})
