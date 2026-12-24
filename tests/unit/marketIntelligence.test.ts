// Market Intelligence foundation (MI-1). Made-up data only; no network.

import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { DATASET_GROUPS, mapDatasetGroup, MARKET_CATEGORIES, marketCategoryLabel } from '../../src/marketIntelligence/categories.ts'
import { assessCoverage, PROVISIONAL_COVERAGE_RULE } from '../../src/marketIntelligence/coverage.ts'
import { distanceKm, squareTouchesCircle } from '../../src/marketIntelligence/geo.ts'
import { displayLabels, matchFromDataset } from '../../src/marketIntelligence/labels.ts'
import {
  COVERAGE_NOTICE, INCOMPLETE_MESSAGE, LIMITED_DATA_MESSAGE, NO_RESULTS_MESSAGE, resultMessages, UNAVAILABLE_MESSAGES,
} from '../../src/marketIntelligence/messages.ts'
import { checkPublicationRow, hasContactDetails, PUBLISHED_COLUMNS } from '../../src/marketIntelligence/privacy.ts'
import {
  createPartitionedProvider, unconnectedProvider, type PartitionedProviderOptions,
} from '../../src/marketIntelligence/provider.ts'
import {
  DATA_FLAGS, type DataFlag, type MarketQuery, type MarketSearchResult, type PublicBusiness,
} from '../../src/marketIntelligence/types.ts'
import {
  blockPath, buildRelease, COLUMNS, dataPath, flagBits, FLAGS, memorySource, TEST_CENTER, TEST_RELEASE, testRow,
  type ReleaseChanges, type TestRow,
} from '../fixtures/marketRelease.ts'

const root = new URL('../../', import.meta.url)
const read = (path: string) => readFileSync(new URL(path, root), 'utf8')
const MODULE = 'src/marketIntelligence/'

const check = (row: TestRow) => checkPublicationRow(row, String(row[4]), DATA_FLAGS)
function safe(row: TestRow): PublicBusiness {
  const result = check(row)
  assert.equal(result.outcome, 'safe')
  return (result as { business: PublicBusiness }).business
}

const EVERYTHING = MARKET_CATEGORIES.map((item) => item.value)
const query = (changes: Partial<MarketQuery> = {}): MarketQuery => ({
  center: TEST_CENTER, radiusKm: 5, categories: EVERYTHING, ...changes,
})
const provider = (files: ReadonlyMap<string, Uint8Array>, options: Partial<PartitionedProviderOptions> = {}, failing?: Set<string>) =>
  createPartitionedProvider({
    source: memorySource(files, failing).source,
    approvals: [{ release: TEST_RELEASE, reviewedOn: '2000-01-02' }],
    removals: async () => new Set(),
    ...options,
  })
const search = (rows: readonly TestRow[], changes?: Partial<MarketQuery>, release?: ReleaseChanges) =>
  provider(buildRelease(rows, release)).search(query(changes))
const names = (result: MarketSearchResult) =>
  result.status === 'unavailable' ? [] : result.businesses.map((item) => item.business.name)
const problems = (result: MarketSearchResult) =>
  result.status === 'complete' ? [] : result.problems.map((item) => item.kind)
const texts = (result: MarketSearchResult, coverage?: 'limited' | 'not_flagged') =>
  resultMessages(result, coverage).map((item) => item.text)

const THREE_SHOPS = [
  testRow('Phone Shop', 'electronics', 1),
  testRow('Clothes Shop', 'apparel', 2),
  testRow('Cafe', 'b_restaurant', 3),
]

describe('business categories', () => {
  it('are the eleven agreed ones', () => {
    assert.deepEqual(MARKET_CATEGORIES.map((item) => item.label), [
      'Shopping and retail', 'Food and restaurants', 'Hotels and accommodation', 'Health businesses', 'Education',
      'Offices and professional services', 'Travel', 'Salons and personal services', 'Gyms and fitness',
      'Vehicle repair and fuel', 'Unclear',
    ])
  })

  it('map every group of the dataset', () => {
    assert.deepEqual(DATASET_GROUPS.map((group) => [group, mapDatasetGroup(group)!.category]), [
      ['fmcg_kirana', 'shopping'], ['pharmacy_wellness', 'shopping'], ['electronics', 'shopping'], ['apparel', 'shopping'],
      ['food_cold_chain', 'shopping'], ['other', 'shopping'], ['b_restaurant', 'food'], ['b_hotel', 'accommodation'],
      ['b_health', 'health'], ['b_school', 'education'], ['b_office', 'offices'], ['s_travel', 'travel'],
      ['s_beauty', 'personal_services'], ['s_fitness', 'fitness'], ['s_vehicle', 'vehicle'], ['unclear', 'unclear'],
    ])
    for (const { value, label } of MARKET_CATEGORIES) {
      assert.ok(DATASET_GROUPS.some((group) => mapDatasetGroup(group)!.category === value), value)
      assert.equal(marketCategoryLabel(value), label)
    }
  })

  it('keep the kind of shop, and only for shops', () => {
    for (const group of DATASET_GROUPS) {
      const { category, shopKind } = mapDatasetGroup(group)!
      assert.equal(shopKind, category === 'shopping' ? group : null)
    }
  })

  it('never guess for a group they do not know', () => {
    for (const group of ['', 'temple', 'Electronics', 'constructor', '__proto__']) assert.equal(mapDatasetGroup(group), null)
  })
})

describe('labels', () => {
  it('follow the numbers in the dataset', () => {
    assert.deepEqual([0, 1, 2].map(matchFromDataset), ['good_match', 'likely', 'needs_checking'])
    for (const value of [3, -1, 0.5, '0', null, undefined]) assert.equal(matchFromDataset(value), null)
  })

  it('show the match, and possible duplicates beside it', () => {
    const labels = (label: number, flags = 0) => displayLabels(safe(testRow('Shop', 'other', 1, { label, flags })))
    assert.deepEqual(labels(0), ['Good match'])
    assert.deepEqual(labels(1), ['Likely'])
    assert.deepEqual(labels(2), ['Needs checking'])
    assert.deepEqual(labels(2, flagBits('possible_duplicate')), ['Needs checking', 'Possible duplicate'])
    assert.deepEqual(labels(0, flagBits('low_confidence', 'closed')), ['Good match'])
  })

  it('keep uncertain records and duplicates in the results, after surer ones', async () => {
    const twin = { flags: flagBits('possible_duplicate') }
    const result = await search([
      testRow('Unsure', 'unclear', 0.1, { label: 2, flags: flagBits('low_confidence', 'no_category') }),
      testRow('Twin', 'other', 2, twin), testRow('Twin', 'other', 2, twin),
      testRow('Maybe', 'other', 0.2, { label: 1 }),
    ])
    assert.equal(result.status, 'complete')
    assert.deepEqual(names(result), ['TEST Twin', 'TEST Twin', 'TEST Maybe', 'TEST Unsure'])
  })
})

describe('privacy check', () => {
  const outcome = (changes: Record<string, unknown>) => check(testRow('Shop', 'other', 1, changes)).outcome

  it('finds contact details however they are written', () => {
    // Made-up numbers: an impossible 99999 or 00000 block in each.
    for (const text of [
      'Shop 9999900000', 'Shop +91 99999 00000', 'Shop 99999-00000', '9 9 9 9 9 0 0 0 0 0', 'Shop ९९९९९०००००', 'Shop ৯৯৯৯৯০০০০০',
      'Shop 999990\u200b0000', 'Ph 011-00000000', '1800 000 0000', 'test@example.com', 'test @ example . com', 'test@upi',
      'https://example.com', 'www.example.com', 'wa.me/test', 'facebook.com/test',
    ]) assert.equal(hasContactDetails(text), true, text)
  })

  it('leaves ordinary names and addresses alone', () => {
    for (const text of [
      'Shop No 05, Ground Floor', '23/C, MG Road, 100001', 'Sector 62, Plot 1234', 'दुकान नं. १२, मेन रोड', '24x7 Store', 'Cafe @ Home', '1947 Club',
    ]) assert.equal(hasContactDetails(text), false, text)
  })

  it('withholds a record with contact details or a social page', () => {
    assert.equal(outcome({ name: 'TEST 9999900000' }), 'unsafe')
    assert.equal(outcome({ address: 'TEST Road, Ph 9999900000' }), 'unsafe')
    for (const site of ['facebook.com', 'instagram.com', 'wa.me', 'x.com', 'test@example.com']) assert.equal(outcome({ site }), 'unsafe', site)
    assert.equal(outcome({ site: 'example.com', flags: flagBits('contact_withheld') }), 'unsafe')
  })

  it('keeps the business but drops a PIN or website it cannot use', () => {
    assert.equal(safe(testRow('Shop', 'other', 1, { site: 'example.com' })).website, 'example.com')
    for (const site of ['example.c', 'example.com/page', `${'a'.repeat(56)}.com`]) {
      assert.equal(safe(testRow('Shop', 'other', 1, { site })).website, null, site)
    }
    for (const pin of ['०१', '12', null]) assert.equal(safe(testRow('Shop', 'other', 1, { pin })).pin, null)
  })

  it('refuses rows that are not in the agreed format', () => {
    for (const changes of [
      { key: 'short' }, { name: ' ' }, { name: null }, { lat: '22' }, { lon: NaN }, { label: 3 }, { flags: -1 },
      { flags: 2 ** FLAGS.length }, { type: 'a b' }, { address: 5 }, { site: 5 }, { pin: 100001 },
    ]) assert.equal(outcome(changes), 'malformed', JSON.stringify(changes))
    const row = testRow('Shop', 'other', 1)
    for (const bad of [[...row, '9999900000'], row.slice(1), null, {}, 'row']) {
      assert.equal(checkPublicationRow(bad, 'other', DATA_FLAGS).outcome, 'malformed')
    }
    assert.equal(checkPublicationRow(row, 'electronics', DATA_FLAGS).outcome, 'malformed')
  })

  it('gives records no place for personal contact details', () => {
    assert.deepEqual(Object.keys(safe(testRow('Shop', 'other', 1))).sort(), [
      'address', 'category', 'flags', 'key', 'match', 'name', 'pin', 'position', 'possibleDuplicate', 'shopKind', 'sourceType', 'website',
    ])
    assert.ok(!/phone|mail|contact|social|owner|person/i.test(PUBLISHED_COLUMNS.join()))
  })

  it('does not claim that a name is safe: people’s names need the review and removal list', async () => {
    const row = testRow('Example Person', 'other', 1)
    assert.equal(check(row).outcome, 'safe')
    const files = buildRelease([row, ...THREE_SHOPS])
    const removed = await provider(files, { removals: async () => new Set([String(row[0])]) }).search(query())
    assert.equal(removed.status, 'complete')
    assert.deepEqual(names(removed), ['TEST Phone Shop', 'TEST Clothes Shop', 'TEST Cafe'])
  })

  it('shows nothing without a privacy review or a removal list', async () => {
    const files = buildRelease(THREE_SHOPS)
    for (const approvals of [[], [{ release: '2000-02-01.0', reviewedOn: '2000-02-02' }]]) {
      assert.deepEqual(await provider(files, { approvals }).search(query()), {
        status: 'unavailable', reason: 'release_not_approved', problems: [],
      })
    }
    const removals = async () => { throw new Error('offline') }
    assert.equal(((await provider(files, { removals }).search(query())) as { reason: string }).reason, 'removal_list_unavailable')
  })
})

describe('searches', () => {
  it('measure distance and never skip a map square at the edge', () => {
    assert.ok(Math.abs(distanceKm({ lat: 22, lon: 79 }, { lat: 23, lon: 79 }) - 111.2) < 0.1)
    for (const radiusKm of [2, 25]) for (let angle = 0; angle < 360; angle += 5) {
      const turn = (angle * Math.PI) / 180
      const lat = TEST_CENTER.lat + (radiusKm * 0.999 * Math.cos(turn)) / 111.2
      const lon = TEST_CENTER.lon + (radiusKm * 0.999 * Math.sin(turn)) / (111.2 * Math.cos((TEST_CENTER.lat * Math.PI) / 180))
      const size = 2 ** 12
      const y = ((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * size
      const square = { zoom: 12, x: Math.floor(((lon + 180) / 360) * size), y: Math.floor(y) }
      assert.equal(squareTouchesCircle(square, TEST_CENTER, radiusKm), true, `${radiusKm} km, ${angle}`)
      assert.equal(squareTouchesCircle({ ...square, x: square.x + 40 }, TEST_CENTER, radiusKm), false)
    }
  })

  it('use the location, distance, category, kind of shop and release', async () => {
    assert.deepEqual(names(await search(THREE_SHOPS)), ['TEST Phone Shop', 'TEST Clothes Shop', 'TEST Cafe'])
    assert.deepEqual(names(await search(THREE_SHOPS, { radiusKm: 2 })).length, 2)
    assert.deepEqual(names(await search(THREE_SHOPS, { categories: ['food'] })), ['TEST Cafe'])
    assert.deepEqual(names(await search(THREE_SHOPS, { categories: ['shopping'], shopKinds: ['apparel'] })), ['TEST Clothes Shop'])
    assert.deepEqual(names(await search(THREE_SHOPS, { center: { lat: 10, lon: 78 } })), [])
    const known = await search(THREE_SHOPS, { release: TEST_RELEASE })
    assert.equal(known.status === 'complete' && known.release, TEST_RELEASE)
    assert.equal(((await search(THREE_SHOPS, { release: '1999-01-01.0' })) as { reason: string }).reason, 'release_not_available')
  })

  it('read only the files they need, and tell the source nothing but file names', async () => {
    const { source, asked } = memorySource(buildRelease(THREE_SHOPS))
    await provider(new Map(), { source }).search(query({ categories: ['food'] }))
    assert.deepEqual(asked, [['index.json'], [blockPath], [dataPath('b_restaurant')]])
  })

  it('refuse a search that makes no sense', async () => {
    const reason = async (changes: object) => ((await search(THREE_SHOPS, changes)) as { reason?: string }).reason
    for (const changes of [
      { center: { lat: NaN, lon: 79 } }, { radiusKm: 7 }, { categories: [] }, { categories: ['temple'] }, { shopKinds: [] },
      { shopKinds: ['b_hotel'] },
    ]) assert.equal(await reason(changes), 'invalid_query', JSON.stringify(changes))
    assert.equal(await reason({ center: { lat: 51.5, lon: 0 } }), 'outside_supported_area')
  })
})

describe('files that are missing, damaged or incomplete', () => {
  const FILE = dataPath('electronics')
  const without = (change: (files: Map<string, Uint8Array>) => void, failing?: Set<string>) => {
    const files = buildRelease(THREE_SHOPS)
    change(files)
    return provider(files, {}, failing).search(query())
  }
  const partial = (result: MarketSearchResult, kind: string) => {
    assert.equal(result.status, 'incomplete')
    assert.deepEqual(problems(result), [kind])
    assert.deepEqual(names(result), ['TEST Clothes Shop', 'TEST Cafe'])
  }

  it('make the result incomplete and name the file', async () => {
    const missing = await without((files) => files.delete(FILE))
    partial(missing, 'missing_file')
    assert.deepEqual(missing.status === 'incomplete' && missing.problems, [{ kind: 'missing_file', file: FILE }])
    partial(await without(() => {}, new Set([FILE])), 'unavailable_file')
    partial(await without((files) => files.set(FILE, files.get(FILE)!.slice(0, -20))), 'invalid_file')
    partial(await without((files) => files.set(FILE, new TextEncoder().encode('<html>'))), 'invalid_file')
    partial(await without((files) => files.set(FILE, new Uint8Array())), 'invalid_file')
    // Readable and well formed, but not the file the index lists.
    const other = buildRelease([testRow('Changed', 'electronics', 1)]).get(FILE)!
    partial(await without((files) => files.set(FILE, other)), 'invalid_file')
  })

  it('are refused even when their fingerprint is right', async () => {
    const row = testRow('Phone Shop', 'electronics', 1)
    for (const file of [
      { cols: [...COLUMNS, 'phone'], rows: [[...row, 'x']] },
      { cols: [...COLUMNS].reverse() },
      { rel: '1999-01-01.0' }, { v: 2 }, { rows: [] }, { rows: [row.slice(1)] }, { rows: null },
    ]) partial(await search(THREE_SHOPS, {}, { file: { electronics: file } }), 'invalid_file')
  })

  it('report withheld records inside the search area only', async () => {
    const near = await search([...THREE_SHOPS, testRow('Bad 9999900000', 'other', 1)])
    assert.deepEqual(near.status === 'incomplete' && near.problems, [{ kind: 'unsafe_records', file: dataPath('other'), records: 1 }])
    assert.equal(names(near).length, 3)
    assert.equal((await search([...THREE_SHOPS, testRow('Bad 9999900000', 'other', 20)])).status, 'complete')
  })

  it('report a kind of business this app does not know', async () => {
    const result = await search([...THREE_SHOPS, testRow('New', 'brand_new_kind', 1)])
    assert.deepEqual([result.status, problems(result), names(result).length], ['incomplete', ['unknown_category'], 3])
  })

  it('leave nothing to show when nothing could be read', async () => {
    const all = new Set(['electronics', 'apparel', 'b_restaurant'].map(dataPath))
    for (const [failing, count] of [[new Set(['index.json']), 1], [new Set([blockPath]), 1], [all, 3]] as const) {
      const result = await without(() => {}, new Set<string>(failing))
      assert.equal(result.status === 'unavailable' && result.reason, 'data_unavailable')
      assert.deepEqual(problems(result), Array(count).fill('unavailable_file'))
    }
    assert.deepEqual(problems(await without((files) => files.delete('index.json'))), ['missing_file'])
    for (const change of [{ v: 2 }, { rel: 'latest' }, { flags: [] }, { flags: [...FLAGS, 'new'] }, { blocks: {} }, { blocks: { a: 1 } }]) {
      assert.deepEqual(problems(await search(THREE_SHOPS, {}, { root: change })), ['invalid_file'], JSON.stringify(change))
    }
  })
})

describe('coverage and messages', () => {
  const rule = { radiusKm: 5, minimumShops: 2 }
  const shops = query({ categories: ['shopping'] })
  const judge = async (rows: TestRow[], asked = shops, using = rule) =>
    assessCoverage(asked, await provider(buildRelease(rows)).search(asked), using)

  it('flag an area with few shops, by a rule that can be changed', async () => {
    assert.deepEqual(PROVISIONAL_COVERAGE_RULE, { radiusKm: 5, minimumShops: 500 })
    assert.equal(await judge(THREE_SHOPS), 'not_flagged')
    assert.equal(await judge(THREE_SHOPS, shops, { ...rule, minimumShops: 3 }), 'limited')
    assert.equal(await judge(THREE_SHOPS, shops, PROVISIONAL_COVERAGE_RULE), 'limited')
    assert.equal(await judge([THREE_SHOPS[0], testRow('Unsure', 'other', 1, { label: 2 })]), 'limited')
    assert.equal(await judge([THREE_SHOPS[0], testRow('Far', 'other', 8)], query({ radiusKm: 10 })), 'limited')
  })

  it('do not judge from too little', async () => {
    assert.equal(await judge(THREE_SHOPS, query({ categories: ['food'] })), 'unknown')
    assert.equal(await judge(THREE_SHOPS, { ...shops, shopKinds: ['apparel'] }), 'unknown')
    assert.equal(await judge(THREE_SHOPS, { ...shops, radiusKm: 2 }), 'unknown')
    assert.equal(assessCoverage(shops, await unconnectedProvider.search(shops), rule), 'unknown')
    const files = buildRelease([...THREE_SHOPS, testRow('More', 'other', 1)])
    files.delete(dataPath('other'))
    const result = await provider(files).search(shops)
    assert.equal(assessCoverage(shops, result, { ...rule, minimumShops: 3 }), 'unknown')
    assert.equal(assessCoverage(shops, result, rule), 'not_flagged')
  })

  it('always say that the list does not include every business', async () => {
    const missing = buildRelease(THREE_SHOPS)
    missing.delete(dataPath('electronics'))
    for (const result of [await search(THREE_SHOPS), await provider(missing).search(query()), await unconnectedProvider.search(query())]) {
      assert.equal(texts(result).at(-1), COVERAGE_NOTICE)
    }
    assert.deepEqual(texts(await search(THREE_SHOPS), 'limited'), [LIMITED_DATA_MESSAGE, COVERAGE_NOTICE])
  })

  it('never turn missing data into "no businesses"', async () => {
    assert.match(NO_RESULTS_MESSAGE, /does not mean there are none/)
    assert.deepEqual(texts(await search(THREE_SHOPS, { categories: ['travel'] })), [NO_RESULTS_MESSAGE, COVERAGE_NOTICE])
    const files = buildRelease([THREE_SHOPS[0], testRow('Far', 'other', 20)])
    files.delete(dataPath('electronics'))
    assert.deepEqual(texts(await provider(files).search(query())), [INCOMPLETE_MESSAGE, COVERAGE_NOTICE])
  })

  it('explain an unconnected or unavailable provider plainly', async () => {
    const result = await unconnectedProvider.search(query())
    assert.deepEqual(result, { status: 'unavailable', reason: 'not_connected', problems: [] })
    assert.deepEqual(texts(result), ['Market data is not available yet.', COVERAGE_NOTICE])
    for (const text of Object.values(UNAVAILABLE_MESSAGES)) assert.ok(!/no businesses|pay|upgrade|subscri/i.test(text), text)
  })
})

describe('boundaries', () => {
  const files = readdirSync(new URL(MODULE, root)).filter((name) => name.endsWith('.ts'))
  const source = (names: string[]) => names.map((name) => read(MODULE + name).replace(/^\s*(\/\/|\/?\*).*$/gm, '')).join('\n')
  const code = source(files)

  it('keep the module away from accounts, the database, the network and paid services', () => {
    assert.ok(files.length >= 9)
    const imports = [...code.matchAll(/from '([^']+)'/g)].map((match) => match[1])
    assert.deepEqual([...new Set(imports.filter((path) => !path.startsWith('./')))], ['../types/business.ts'])
    assert.ok(!/XMLHttpRequest|supabase|localStorage|import\.meta|api[_-]?key|'https?:\/\//i.test(code))
    // Only the file source may use the network, at an address it is given.
    assert.ok(!/\bfetch\(/.test(source(files.filter((name) => name !== 'httpSource.ts'))))
  })

  it('stay behind the retailer checks', () => {
    const app = read('src/App.tsx')
    const retailer = app.indexOf("<ProtectedRoute allowedRoles={['retailer']} />")
    const setup = app.indexOf('<RequireBusinessSetup />')
    const investor = app.indexOf("<ProtectedRoute allowedRoles={['investor']} />")
    assert.ok(retailer > 0 && retailer < setup && setup < app.indexOf('path="/dashboard"') && app.indexOf('path="/approvals"') < investor)
    const page = app.indexOf('path="/market/competitors"')
    assert.ok(setup < page && page < investor)
  })

  it('keep test data out of the app and clearly marked', () => {
    const sources = readdirSync(new URL('src/', root), { recursive: true, encoding: 'utf8' }).filter((name) => /\.tsx?$/.test(name))
    for (const name of sources) assert.ok(!/tests\/fixtures|marketRelease/.test(read(`src/${name}`)), name)
    for (const row of THREE_SHOPS) assert.match(String(row[1]), /^TEST /)
    assert.match(read('tests/fixtures/marketRelease.ts'), /TEST DATA ONLY/)
  })

  it('let only the privacy check create a record, and force screens to handle each outcome', () => {
    const plain = { key: 'test0001' }
    // @ts-expect-error a plain object is not a checked record
    const unchecked: PublicBusiness = plain
    // @ts-expect-error only the tested distances are allowed
    const radius: MarketQuery['radiusKm'] = 7
    // @ts-expect-error an unknown flag
    const flag: DataFlag = 'phone'
    // @ts-expect-error an unavailable result has no businesses
    const read = (result: MarketSearchResult) => result.businesses
    assert.deepEqual([unchecked, radius, flag, typeof read], [plain, 7, 'phone', 'function'])
  })
})
