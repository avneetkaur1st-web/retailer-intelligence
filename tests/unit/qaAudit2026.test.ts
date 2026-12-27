// Regression tests for the 27 December 2026 end-to-end QA audit (RI-001 to
// RI-026) and its security notes (S-1 to S-3). Made-up data only; no network.

import '../fixtures/tsxLoader.ts'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import proxyHandler, * as proxy from '../../api/overpass.js'
import { GOVERNMENT_SCHEMES } from '../../src/data/schemesData.ts'
import { fetchSalesPage, isWalkInSearch, normalizeFilters } from '../../src/hooks/useSalesHistory.ts'
import { OVERPASS_RELEASE } from '../../src/marketIntelligence/overpassProvider.ts'
import { loadProductSales } from '../../src/services/copilotSalesService.ts'
import { fetchMlWeeklySalesHistoryWithClient } from '../../src/services/mlWeeklyHistoryService.ts'
import { SALE_TOTALS_SELECT_COLUMNS } from '../../src/services/salesService.ts'
import type { BusinessRecord } from '../../src/types/business.ts'
import type { CopilotLiveContext, CopilotPeriodSales } from '../../src/types/copilot.ts'
import type { ProductRecord } from '../../src/types/inventory.ts'
import { analyzeCopilotQuery, parseCopilotPeriod, requiredSalesPeriod } from '../../src/utils/copilotIntent.ts'
import { generateCopilotReply } from '../../src/utils/copilotEngine.ts'
import { operatingExpenseFieldErrors, positiveAmountError, productFieldErrors, profileFieldErrors } from '../../src/utils/formFieldErrors.ts'
import { computeSmartReorderRecommendations } from '../../src/utils/inventoryAnalytics.ts'
import { formatIstDateTime } from '../../src/utils/istTime.ts'
import { INSIGHTS_RADIUS_KM, marketSourceLabel } from '../../src/utils/marketInsights.ts'
import { operatingExpensesInPeriod, operatingExpenseMonths } from '../../src/utils/operatingExpenses.ts'
import { plural, singularUnit } from '../../src/utils/plural.ts'
import { cartLineProblem, restoreCart } from '../../src/utils/posCart.ts'
import { applicableSchemes, evaluateSchemesForBusiness, isSameState } from '../../src/utils/schemeMatcher.ts'
import { clearAllSessionState, readSessionState, writeSessionState, type SessionStore } from '../../src/utils/sessionState.ts'

const { DailySalesBars } = await import('../../src/components/dashboard/DailySalesBars.tsx')

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')
const BUSINESS = 'b0b0b0b0-0000-4000-8000-000000000001'
const TODAY = '2026-12-27'

const product = (over: Partial<ProductRecord> = {}): ProductRecord =>
  ({
    id: 'p1', businessId: BUSINESS, sku: 'SKU-1', productName: 'Test Rice', category: 'Grocery', unitLabel: 'units',
    currentStock: 2, unitCost: 100, sellingPrice: 130, reorderThreshold: 10, unsoldDays: 5, importedUnsoldDays: null,
    lastSaleAt: null, lastSoldDate: null, isActive: true, isSampleData: false,
    createdAt: '2026-09-01T00:00:00Z', updatedAt: '2026-12-26T00:00:00Z', ...over,
  }) as ProductRecord

const THRESHOLDS = { defaultReorderThreshold: 10, deadStockMinDaysUnsold: 60, healthyBarMaxMultiplier: 4 }

const context = (over: Partial<CopilotLiveContext> = {}): CopilotLiveContext => ({
  businessId: BUSINESS, storeName: 'Test Store', products: [product()], thresholds: THRESHOLDS,
  todaySalesStatus: 'ready', todayIst: TODAY,
  todaySales: {
    istDate: TODAY, saleCount: 9, totalRevenuePaise: 999900n, paidAmountPaise: 999900n,
    creditAmountPaise: 0n, grossProfitPaise: 111100n,
  },
  ...over,
})

const periodSales = (fromDate: string, toDate: string, over: object = {}): CopilotPeriodSales => ({
  fromDate, toDate, status: 'ready', saleCount: 2, totalRevenuePaise: 50000n, paidAmountPaise: 50000n,
  creditAmountPaise: 0n, grossProfitPaise: 12000n, products: null, ...over,
})

const ask = (question: string, over: Partial<CopilotLiveContext> = {}) =>
  generateCopilotReply(question, 'en', context(over))
const replyText = (reply: ReturnType<typeof ask>) => JSON.stringify(reply)

const business = (over: Partial<BusinessRecord> = {}): BusinessRecord =>
  ({
    id: BUSINESS, ownerUserId: 'owner', storeName: 'Test Store', businessCategory: 'fmcg_kirana',
    enterpriseStage: 'existing_unit', businessModel: 'trading', city: 'Jaipur', state: 'Rajasthan',
    annualTurnoverBand: 'under_40l', nicCode: '4711', udyamRegistered: false, fssaiApplicable: true,
    isActive: true, ...over,
  }) as BusinessRecord

function memoryStore(): SessionStore {
  const map = new Map<string, string>()
  return {
    get length() { return map.size },
    key: (i) => [...map.keys()][i] ?? null,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  }
}

describe('AI Co-Pilot', () => {
  it('RI-001 reads a past date and never answers it with today’s figures', () => {
    const analysis = analyzeCopilotQuery('What were my sales on 20 December 2026?', TODAY)
    assert.deepEqual(requiredSalesPeriod(analysis, TODAY)?.fromDate, '2026-12-20')
    const answered = ask('What were my sales on 20 December 2026?', { periodSales: periodSales('2026-12-20', '2026-12-20') })
    assert.match(replyText(answered), /500/)
    assert.doesNotMatch(replyText(answered), /9,999/)
    // Figures for other dates are not reused.
    assert.doesNotMatch(replyText(ask('What were my sales on 20 December 2026?')), /9,999/)
    for (const bad of ['Sales on 31 February 2026', 'Sales on 5 January 2027', 'Sales around Diwali']) {
      assert.equal(parseCopilotPeriod(bad, TODAY).kind, 'invalid', bad)
      assert.doesNotMatch(replyText(ask(bad)), /9,999/)
    }
  })

  it('RI-002 answers natural low-stock questions from this shop’s inventory', () => {
    for (const question of ['Which products are running low?', 'What is finishing soon in stock?', 'What should I order?']) {
      assert.match(replyText(ask(question)), /Test Rice/, question)
    }
  })

  it('RI-003 answers yesterday and history questions with a Sales History link for those dates', () => {
    const reply = ask('What did I sell yesterday?', { periodSales: periodSales('2026-12-26', '2026-12-26') })
    assert.equal(reply.actionLink?.to, '/sales')
    assert.match(reply.actionLink?.search ?? '', /from=2026-12-26&to=2026-12-26/)
  })

  it('RI-004 answers a monthly profit question with the gross profit amount', () => {
    const reply = ask('What is my profit this month?', { periodSales: periodSales('2026-12-01', TODAY) })
    assert.ok(reply.metrics?.some((m) => m.label === 'Gross profit' && m.value.includes('120')))
    assert.match(replyText(reply), /not net operating profit/i)
    const failed = ask('What is my profit this month?', {
      periodSales: { fromDate: '2026-12-01', toDate: TODAY, status: 'unavailable', error: 'Sales totals could not be loaded.' },
    })
    assert.equal(failed.metrics, undefined)
  })

  it('RI-005 ranks best sellers by units from sale lines, and scopes the read to the business', async () => {
    const filters: string[][] = []
    const query = {
      eq: (c: string, v: string) => (filters.push([c, v]), query),
      gte: () => query, lt: () => query, order: () => query, range: () => query,
      then: (resolve: (v: unknown) => void) =>
        resolve({
          error: null,
          data: [
            { id: '1', product_id: 'a', product_name_snapshot: 'Soap', unit_label_snapshot: 'units', quantity: '2' },
            { id: '2', product_id: 'b', product_name_snapshot: 'Atta', unit_label_snapshot: 'kg', quantity: '7' },
            { id: '3', product_id: 'a', product_name_snapshot: 'Soap', unit_label_snapshot: 'units', quantity: '1' },
          ],
        }),
    }
    const ranked = await loadProductSales({ from: () => ({ select: () => query }) } as never, BUSINESS, 'a', 'b')
    assert.deepEqual(ranked?.map((r) => [r.productName, r.quantityMilli]), [['Atta', 7000n], ['Soap', 3000n]])
    assert.deepEqual(filters, [['business_id', BUSINESS]])
    const reply = ask('What are my best-selling products?', {
      periodSales: periodSales('2026-11-28', TODAY, { products: ranked }),
    })
    assert.match(reply.text, /last 30 days/)
    assert.match(reply.bullets?.[0] ?? '', /^1\. Atta: 7 kg/)
  })

  it('RI-021 restores a conversation only for the same user and business', () => {
    const store = memoryStore()
    writeSessionState('copilot', 'user:shop-a', { language: 'hi' }, store)
    assert.deepEqual(readSessionState('copilot', 'user:shop-a', store), { language: 'hi' })
    assert.equal(readSessionState('copilot', 'user:shop-b', store), null)
    assert.equal(readSessionState('copilot', 'user:shop-a', store), null, 'another owner’s read drops it')
    writeSessionState('copilot', 'user:shop-a', 1, store)
    store.setItem('unrelated', 'kept')
    clearAllSessionState(store)
    assert.equal(store.length, 1)
    assert.match(read('src/pages/AiCopilotPage.tsx'), /readSessionState/)
    assert.match(read('src/context/AuthContext.tsx'), /clearAllSessionState\(\)/)
  })
})

describe('POS', () => {
  it('RI-006 warns when the quantity is more than the stock, and blocks submitting', () => {
    const stocked = { unitLabel: 'units', stockMilli: 3000n as never }
    assert.equal(cartLineProblem('3', stocked), null)
    assert.match(cartLineProblem('4', stocked) ?? '', /Only 3 units in stock/)
    assert.match(cartLineProblem('1', { unitLabel: 'units', stockMilli: 0n as never }) ?? '', /Out of stock/)
    assert.match(read('src/components/pos/PosCartPanel.tsx'), /hasCartLineProblem/)
  })

  it('RI-007 refuses fractions of counted items but keeps them for weight and volume', () => {
    for (const unitLabel of ['units', 'pcs', 'Packets', 'box']) {
      assert.match(cartLineProblem('1.5', { unitLabel, stockMilli: null }) ?? '', /whole number/, unitLabel)
    }
    for (const unitLabel of ['kg', 'litre', 'metre', 'g']) {
      assert.equal(cartLineProblem('1.5', { unitLabel, stockMilli: null }), null, unitLabel)
    }
  })

  it('RI-008 restores a saved cart and drops anything malformed', () => {
    const cart = restoreCart({ lines: [{ productId: BUSINESS, quantityInput: '2' }, { productId: 5 }, null] })
    assert.deepEqual(cart.lines.map((l) => [l.productId, l.quantityInput]), [[BUSINESS, '2']])
    assert.equal(restoreCart('junk').lines.length, 0)
    const page = read('src/pages/PosCheckoutPage.tsx')
    assert.match(page, /writeSessionState\(\s*CART_STATE_NAME/)
    assert.doesNotMatch(page, /localStorage\.setItem/)
  })
})

describe('Inventory', () => {
  it('RI-009 treats a missing weekly-history function as unsupported and asks only once', async () => {
    let calls = 0
    const client = { rpc: async () => (calls++, { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } }) }
    for (let i = 0; i < 3; i += 1) {
      assert.deepEqual(await fetchMlWeeklySalesHistoryWithClient(client as never, BUSINESS), { supported: false, buckets: [], error: null })
    }
    assert.equal(calls, 1)
  })

  it('RI-010 does not suggest a large order without demand to support it', () => {
    const suggest = (signal?: object) =>
      computeSmartReorderRecommendations([product()], [], THRESHOLDS, signal ? new Map([['p1', signal as never]]) : undefined)[0]
    const base = { predictedWeeklyDemand: 0, isPredictedDeadStock: false, isLikelyStockout: false, hasVerifiedSalesHistory: true }
    assert.equal(suggest(undefined).suggestedQuantity, 9)
    assert.equal(suggest(base).suggestedQuantity, 9)
    const dead = suggest({ ...base, predictedWeeklyDemand: 20, isPredictedDeadStock: true })
    assert.equal(dead.suggestedQuantity, 9)
    assert.match(dead.calculationBasis, /dead-stock risk/)
    assert.equal(suggest({ ...base, predictedWeeklyDemand: 5 }).suggestedQuantity, 28)
    assert.doesNotMatch(read('src/components/inventory/MlInventoryForecastPanel.tsx'), /Unsold: \{/)
  })
})

describe('Market Intelligence', () => {
  const shops = (n: number) => ({
    elements: Array.from({ length: n }, (_, i) => ({ type: 'node', id: i, lat: 13, lon: 77.6, tags: { name: `S${i}`, shop: 'x' } })),
  })

  it('RI-011 says when the list was cut, and states the radius', () => {
    assert.equal(proxy.trimOverpassPayload(shops(3), 2)?.truncated, true)
    assert.equal(proxy.trimOverpassPayload(shops(2), 2)?.truncated, false)
    assert.equal(INSIGHTS_RADIUS_KM, 10)
    assert.match(read('src/utils/marketInsights.ts'), /At least /)
    assert.match(read('src/components/market/InsightsView.tsx'), /INSIGHTS_RADIUS_KM/)
  })

  it('RI-012 names the source actually used', () => {
    assert.match(marketSourceLabel(OVERPASS_RELEASE), /OpenStreetMap/)
    assert.doesNotMatch(marketSourceLabel(OVERPASS_RELEASE), /Overture/)
  })

  it('RI-013 no longer filters Sample-tagged products out of Insights', () => {
    const source = read('src/utils/marketInsights.ts')
    assert.doesNotMatch(source, /!\s*\w+\.isSampleData/)
    assert.doesNotMatch(source, /excludedSampleCount/)
  })

  it('RI-014 shows Good match only beside a row that fits', () => {
    assert.match(read('src/components/market/BuyerRow.tsx'), /fit === 'possible_fit' \|\| label !== MATCH_LABELS\.good_match/)
  })
})

describe('Dashboard, expenses, schemes and sales', () => {
  it('RI-015 charts the selected period rather than a fixed 14 days', () => {
    const source = read('src/components/dashboard/DashboardLiveSalesSection.tsx')
    assert.doesNotMatch(source, /RECENT_DAYS/)
    const day = { date: '2026-12-01', totalPaise: 100n, count: 1 }
    const html = renderToStaticMarkup(h(DailySalesBars, { days: [day], today: TODAY }))
    assert.doesNotMatch(html, />Today</)
  })

  it('S-2 reads no customer details for totals (the RI-022 query count is in dashboardSalesQueries)', () => {
    assert.doesNotMatch(SALE_TOTALS_SELECT_COLUMNS, /customer|note/)
    assert.match(read('src/services/salesAnalyticsService.ts'), /omitCustomer: true/)
  })

  it('RI-017 filters expenses by month without changing the records', () => {
    const rows = [
      { expenseDate: '2026-12-05', isVoided: false, voidDate: null },
      { expenseDate: '2026-11-30', isVoided: false, voidDate: null },
    ] as never[]
    assert.equal(operatingExpensesInPeriod(rows, '2026-12').length, 1)
    assert.equal(operatingExpensesInPeriod(rows, 'all').length, 2)
    assert.equal(operatingExpensesInPeriod(rows, '2026-10').length, 0)
    assert.deepEqual(operatingExpenseMonths(rows, '2026-12'), ['2026-12', '2026-11'])
  })

  it('RI-016 does not call a Udyam-only scheme a match without Udyam', () => {
    const status = (udyamRegistered: boolean) =>
      evaluateSchemesForBusiness(GOVERNMENT_SCHEMES, business({ udyamRegistered }))
        .filter((s) => s.id === 'cgtmse-retail-credit' || s.id === 'msme-team-ondc')
    assert.equal(status(false).length, 2)
    for (const scheme of status(false)) assert.equal(scheme.matchBadgeLabel, 'Needs Udyam registration')
    for (const scheme of status(true)) assert.notEqual(scheme.matchBadgeLabel, 'Needs Udyam registration')
  })

  it('RI-018 hides other states’ and other categories’ schemes for every state', () => {
    for (const state of ['Rajasthan', 'Karnataka', 'Delhi', 'Jammu & Kashmir', 'Ladakh']) {
      const shown = applicableSchemes(evaluateSchemesForBusiness(GOVERNMENT_SCHEMES, business({ state })))
      assert.ok(shown.length > 0, state)
      for (const scheme of shown) {
        assert.doesNotMatch(scheme.id + scheme.matchBadgeLabel, /maharashtra only|food processing only/i)
        assert.doesNotMatch(scheme.id, /maha|pmfme/i)
      }
    }
    assert.ok(isSameState(' jammu and kashmir ', 'Jammu & Kashmir'))
    assert.ok(!isSameState('Goa', 'Gujarat'))
  })

  it('RI-019 finds walk-in bills by their label', async () => {
    for (const text of ['Walk', 'walk-in', 'Walk-in customer']) assert.ok(isWalkInSearch(text), text)
    for (const text of ['Wal', 'Walia', 'customer']) assert.ok(!isWalkInSearch(text), text)
    const filters = normalizeFilters({ search: { kind: 'customer', text: 'Walk' } })
    assert.ok(filters.ok && filters.value.includeWalkIn)
    const calls: unknown[][] = []
    const query: Record<string, unknown> = { then: (resolve: (v: unknown) => void) => resolve({ data: [], error: null }) }
    for (const name of ['select', 'eq', 'or', 'ilike', 'order', 'limit', 'gte', 'lt']) {
      query[name] = (...args: unknown[]) => (calls.push([name, ...args]), query)
    }
    if (filters.ok) await fetchSalesPage({ from: () => query } as never, BUSINESS, filters.value, null, 25)
    assert.ok(calls.some((c) => c[0] === 'eq' && c[1] === 'business_id' && c[2] === BUSINESS))
    assert.ok(calls.some((c) => c[0] === 'or' && String(c[1]).includes('customer_name.is.null')))
  })
})

describe('forms, bundle, mobile, time and copy', () => {
  it('RI-020 reports missing and invalid values field by field', () => {
    const blank = productFieldErrors(
      { sku: '', productName: '', category: '', unitLabel: 'units', unitCost: '', sellingPrice: '-1', initialStock: '', reorderThreshold: '1.5', costChangeReason: '' } as never,
      'create',
    )
    for (const field of ['sku', 'productName', 'category', 'unitCost', 'sellingPrice', 'initialStock', 'reorderThreshold'] as const) {
      assert.ok(blank[field], field)
    }
    assert.deepEqual(
      productFieldErrors(
        { sku: 'A', productName: 'B', category: 'C', unitLabel: 'u', unitCost: '0', sellingPrice: '0', initialStock: '0', reorderThreshold: '0', costChangeReason: '' } as never,
        'create',
      ),
      {},
      'zero stock and price stay valid',
    )
    for (const bad of ['', '0', '-5', 'abc']) assert.ok(positiveAmountError(bad), bad)
    assert.equal(positiveAmountError('1500.50'), undefined)
    const expense = operatingExpenseFieldErrors({ expenseDate: '', amountText: '100', payNow: true, initialPayText: '200' })
    assert.ok(expense.expenseDate && expense.initialPay)
    assert.deepEqual(Object.keys(profileFieldErrors({ storeName: '', city: '', state: '', nicCode: 'x' })).sort(), ['city', 'nicCode', 'state', 'storeName'])
    for (const path of [
      'src/components/inventory/ProductFormModal.tsx', 'src/components/staff/EmployeeDialogs.tsx',
      'src/components/expenses/OperatingExpenseDialogs.tsx', 'src/pages/ProfileSettingsPage.tsx',
    ]) assert.match(read(path), /FieldErrors|fieldError|invalidFields/i, path)
  })

  it('RI-023 loads pages and heavy libraries only when needed', () => {
    const app = read('src/App.tsx')
    assert.doesNotMatch(app, /^import \{ \w+Page \} from '\.\/pages\//m)
    assert.match(app, /lazy\(\(\) => import\('\.\/pages\/RetailerDashboardPage\.tsx'\)/)
    const inventory = read('src/pages/InventoryManagementPage.tsx')
    assert.doesNotMatch(inventory, /^import .*(inventorySpreadsheet|InventoryImportModal)/m)
    assert.doesNotMatch(read('src/components/inventory/InventoryIntelligenceSection.tsx'), /^import .*CategoryValuationChart/m)
  })

  it('RI-024 shows the three cut-off labels as visible text on phones', () => {
    assert.match(read('src/components/inventory/StockList.tsx'), /showText \? 'block/)
    assert.match(read('src/pages/StaffPayrollPage.tsx'), /block md:sr-only[^>]*>To pay /)
    assert.doesNotMatch(read('src/components/pos/PosCartPanel.tsx'), /sr-only">Estimated total/)
  })

  it('RI-025 shows India time whatever the device zone', () => {
    assert.match(formatIstDateTime('2026-12-26T20:00:00Z'), /27 Dec 2026.*1:30/)
    const files = (dir: string): string[] =>
      readdirSync(new URL(`../../${dir}/`, import.meta.url), { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? files(`${dir}/${e.name}`) : /\.tsx?$/.test(e.name) ? [`${dir}/${e.name}`] : [],
      )
    for (const path of files('src')) {
      // Every formatting call with date or time options must name a zone.
      for (const [call] of read(path).matchAll(/(?:toLocale(?:Date|Time)?String|Intl\.DateTimeFormat)\(\s*'en-(?:IN|US)',\s*\{[^}]*(?:day|month|year|hour|dateStyle|timeStyle)\b[^}]*\}/g)) {
        assert.match(call, /timeZone/, `${path}: ${call}`)
      }
    }
  })

  it('RI-026 uses the singular for exactly one', () => {
    assert.equal(plural(1, 'dead-stock product'), '1 dead-stock product')
    assert.equal(plural(2, 'business', 'businesses'), '2 businesses')
    assert.equal(plural(0, 'sale'), '0 sales')
    assert.equal(singularUnit('units'), 'unit')
    assert.equal(singularUnit('kg'), 'kg')
    const one = ask('Show dead stock', { products: [product({ unsoldDays: 90 })] })
    assert.doesNotMatch(replyText(one), /\b1 (dead-stock )?(products|SKUs)\b/)
  })
})

describe('security', () => {
  it('S-1 sends protective headers that still allow the app’s own services', () => {
    const [rule] = JSON.parse(read('vercel.json')).headers
    const headers = Object.fromEntries(rule.headers.map((x: { key: string; value: string }) => [x.key, x.value]))
    assert.equal(headers['X-Content-Type-Options'], 'nosniff')
    assert.equal(headers['X-Frame-Options'], 'DENY')
    assert.ok(headers['Referrer-Policy'])
    const csp = headers['Content-Security-Policy']
    for (const allowed of ['*.supabase.co', 'nominatim.openstreetmap.org', 'tile.openstreetmap.org']) assert.ok(csp.includes(allowed), allowed)
    assert.match(csp, /script-src 'self';/)
    assert.match(csp, /frame-ancestors 'none'/)
    // Voice input needs the microphone for this site only; nothing else is opened.
    assert.equal(headers['Permissions-Policy'], 'camera=(), microphone=(self), geolocation=(self)')
  })

  it('S-3 accepts only the app’s own query shape', () => {
    const q = (selector: string, extra = '') => `[out:json][timeout:20];\n(\n  ${selector}\n${extra});\nout center tags;`
    assert.equal(proxy.validateOverpassQuery(q('nw["shop"](12.90,77.50,13.10,77.70);')).ok, true)
    for (const bad of [
      q('nw["shop"](-90,-180,90,180);'),
      q('node(1);'),
      q('nw["highway"](12.9,77.5,13,77.6);'),
      q('nw["shop"](12.9,77.5,13,77.6);>;'),
      q('nw["shop"](12.9,77.5,13,77.6);', '  nw["shop"](12.9,77.5,13,77.6);\n'.repeat(30)),
      '[out:json][timeout:900];\n(\n  nw["shop"](12.9,77.5,13,77.6);\n);\nout center tags;',
    ]) assert.equal(proxy.validateOverpassQuery(bad).ok, false, bad.slice(0, 80))
  })

  it('S-3 limits one caller and refuses other websites', async () => {
    const t = 1_000_000
    for (let i = 0; i < proxy.RATE_LIMIT_MAX; i += 1) assert.equal(proxy.isRateLimited('a', t), false)
    assert.equal(proxy.isRateLimited('a', t), true)
    assert.equal(proxy.isRateLimited('b', t), false)
    assert.equal(proxy.isRateLimited('a', t + proxy.RATE_LIMIT_WINDOW_MS), false)
    let status = 0
    const res = { setHeader() {}, status(code: number) { status = code; return res }, json() { return res }, end() { return res } }
    await proxyHandler({ method: 'GET', headers: { 'sec-fetch-site': 'cross-site' }, query: {} } as never, res as never)
    assert.equal(status, 403)
  })
})
