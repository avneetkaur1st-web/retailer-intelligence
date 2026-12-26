import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { GOVERNMENT_SCHEMES } from '../../src/data/schemesData.ts'
import type { BusinessRecord } from '../../src/types/business.ts'
import type { CopilotLiveContext } from '../../src/types/copilot.ts'
import type { ProductRecord } from '../../src/types/inventory.ts'
import { generateCopilotReply } from '../../src/utils/copilotEngine.ts'
import {
  buildRetailerSchemeProfile,
  defaultSchemeFiltersForBusiness,
  evaluateSchemesForBusiness,
  hasActiveSchemeFilters,
} from '../../src/utils/schemeMatcher.ts'

const KARNATAKA_KIRANA: BusinessRecord = {
  id: '11111111-1111-4111-8111-111111111111',
  ownerUserId: '22222222-2222-4222-8222-222222222222',
  storeName: 'Kaveri Kirana & Foods (Demo)',
  legalName: 'Kaveri Kirana & Foods Pvt Ltd',
  ownerName: 'Kaveri Demo',
  businessCategory: 'fmcg_kirana',
  enterpriseStage: 'existing_unit',
  businessModel: 'manufacturing',
  city: 'Bengaluru',
  state: 'Karnataka',
  latitude: 12.9716,
  longitude: 77.5946,
  annualTurnoverBand: 'under_40l',
  nicCode: '4711',
  udyamRegistered: false,
  fssaiApplicable: true,
  contactEmail: null,
  contactPhone: null,
  defaultReorderThreshold: 15,
  deadStockMinDays: 60,
  healthyBarMultiplier: 4,
  isActive: true,
  archivedAt: null,
  createdAt: '2026-12-26T00:00:00Z',
  updatedAt: '2026-12-26T00:00:00Z',
}

const SAMPLE_DEAD_PRODUCT: ProductRecord = {
  id: 'prod-1',
  businessId: KARNATAKA_KIRANA.id,
  sku: 'SKU-DEAD-01',
  productName: 'Haldiram Mithai Gift Box',
  category: 'Packaged Foods',
  unitLabel: 'boxes',
  currentStock: 40,
  unitCost: 300,
  sellingPrice: 420,
  reorderThreshold: 10,
  unsoldDays: 92,
  importedUnsoldDays: 92,
  lastSaleAt: null,
  lastSoldDate: null,
  isActive: true,
  isSampleData: false,
  createdAt: '2026-09-01T00:00:00Z',
  updatedAt: '2026-12-26T00:00:00Z',
}

const LIVE_COPILOT_CTX: CopilotLiveContext = {
  businessId: KARNATAKA_KIRANA.id,
  storeName: KARNATAKA_KIRANA.storeName,
  products: [SAMPLE_DEAD_PRODUCT],
  thresholds: {
    defaultReorderThreshold: 15,
    deadStockMinDaysUnsold: 60,
    healthyBarMaxMultiplier: 4,
  },
  todaySalesStatus: 'ready',
  todaySalesError: null,
  todaySales: {
    istDate: '2026-12-26',
    saleCount: 2,
    totalRevenuePaise: 284000n,
    paidAmountPaise: 284000n,
    creditAmountPaise: 0n,
    grossProfitPaise: 51900n,
  },
}

describe('Priority 1 — Overpass server-side bounding and payload trimming', () => {
  it('bounds broad shop/multi-selector queries and trims unnamed or extra-tag elements', async () => {
    const proxy = await import('../../api/overpass.js')

    const broadShop = '[out:json][timeout:20];\n(\n  nw["shop"](12.79,77.41,13.15,77.77);\n);\nout center tags;'
    assert.match(proxy.boundBroadOverpassQuery(broadShop), /out center tags 450;$/)

    const narrow = '[out:json][timeout:20];\n(\n  nw["amenity"="cafe"](12.96,77.58,12.98,77.61);\n);\nout center tags;'
    assert.match(proxy.boundBroadOverpassQuery(narrow), /out center tags;$/)

    assert.equal(proxy.validateOverpassQuery('[out:json];\n(\n  nw["shop"](12,77,13,78);\n);\nout center tags 400;').ok, true)
    assert.equal(proxy.validateOverpassQuery('[out:json];\n(\n  nw["shop"](12,77,13,78);\n);\nout center tags 5000;').ok, false)

    const slim = proxy.trimOverpassPayload(
      {
        elements: [
          { type: 'node', id: 1, lat: 12.97, lon: 77.59, tags: { shop: 'convenience' } }, // unnamed -> dropped
          {
            type: 'node',
            id: 2,
            lat: 12.97,
            lon: 77.59,
            tags: { name: 'Kaveri Store', shop: 'convenience', phone: '+91-999', opening_hours: '9-9', 'addr:city': 'Bengaluru' },
          },
        ],
      },
      10,
    )
    assert.ok(slim)
    assert.equal(slim.elements.length, 1)
    assert.equal(slim.elements[0].tags.name, 'Kaveri Store')
    assert.equal(slim.elements[0].tags['addr:city'], 'Bengaluru')
    assert.equal(slim.elements[0].tags.phone, undefined)
    assert.equal(slim.elements[0].tags.opening_hours, undefined)
  })

  it('sorts elements by geographic proximity to bbox center and safely skips elements missing coordinates', async () => {
    const proxy = await import('../../api/overpass.js')
    const query = '[out:json][timeout:20];\n(\n  nw["shop"](12.90,77.50,13.10,77.70);\n);\nout center tags;'
    const center = proxy.extractBboxCenter(query)
    assert.deepEqual(center, { lat: 13.0, lon: 77.6 })

    const slim = proxy.trimOverpassPayload(
      {
        elements: [
          { type: 'node', id: 1, lat: 13.09, lon: 77.69, tags: { name: 'Far Old Shop', shop: 'convenience' } },
          { type: 'way', id: 2, tags: { name: 'Missing Center Way', shop: 'convenience' } },
          { type: 'node', id: 3, tags: { name: 'Missing Coords Node', shop: 'convenience' } },
          { type: 'way', id: 4, center: { lat: 13.005, lon: 77.605 }, tags: { name: 'Closest New Shop', shop: 'supermarket' } },
          { type: 'node', id: 5, lat: 13.03, lon: 77.63, tags: { name: 'Mid Shop', shop: 'grocery' } },
        ],
      },
      2,
      center,
    )
    assert.ok(slim)
    assert.equal(slim.elements.length, 2)
    assert.equal(slim.elements[0].tags.name, 'Closest New Shop')
    assert.equal(slim.elements[1].tags.name, 'Mid Shop')
    assert.equal(proxy.PER_MIRROR_TIMEOUT_MS, 4500)
    assert.equal(proxy.TOTAL_BUDGET_MS, 9000)
  })
})

describe('Priority 2 — AI Co-Pilot intent precedence & gross profit surfacing', () => {
  it('routes "best-selling" and "unsold" suggested questions (EN & HI) to their dedicated handlers', () => {
    const bestSelling = generateCopilotReply('Show me my best-selling products.', 'en', LIVE_COPILOT_CTX)
    assert.match(bestSelling.text, /Per-SKU unit sales rankings are not loaded/i)
    assert.doesNotMatch(bestSelling.text, /sold ₹2,840/i)

    const bestSellingHi = generateCopilotReply('मेरे सबसे ज्यादा बिकने वाले प्रोडक्ट दिखाएँ।', 'hi', LIVE_COPILOT_CTX)
    assert.match(bestSellingHi.text, /per-SKU|बिक्री रैंकिंग/i)
    assert.doesNotMatch(bestSellingHi.text, /2,840/)

    const unsold = generateCopilotReply('How much money is locked in unsold inventory?', 'en', LIVE_COPILOT_CTX)
    assert.match(unsold.text, /Haldiram Mithai Gift Box|locked|unsold|dead/i)
    assert.doesNotMatch(unsold.text, /sold ₹2,840/i)

    const unsoldHi = generateCopilotReply('बिना बिके स्टॉक में कितना पैसा फंसा है?', 'hi', LIVE_COPILOT_CTX)
    assert.match(unsoldHi.text, /बिना बिके|डेड स्टॉक|फंसी/i)
    assert.doesNotMatch(unsoldHi.text, /2,840/)
  })

  it('distinguishes "How much money did I sell today?" from locked-money dead-stock queries', () => {
    const moneyToday = generateCopilotReply('How much money did I sell today?', 'en', LIVE_COPILOT_CTX)
    assert.match(moneyToday.text, /sold ₹2,840 today/i)

    const moneyInStock = generateCopilotReply('How much money is in my unsold stock?', 'en', LIVE_COPILOT_CTX)
    assert.match(moneyInStock.text, /locked|unsold|dead/i)
  })

  it('surfaces verified gross profit in Today Sales (EN & HI) and handles null grossProfitPaise safely', () => {
    const enSales = generateCopilotReply('How much did I sell today?', 'en', LIVE_COPILOT_CTX)
    assert.match(enSales.text, /₹2,840/)
    assert.ok(enSales.bullets?.some((b) => b.includes('Verified gross profit') && b.includes('₹519')))
    assert.ok(enSales.metrics?.some((m) => m.label === 'Verified Gross Profit' && m.value === '₹519'))

    const hiSales = generateCopilotReply('आज मेरी कुल बिक्री कितनी हुई?', 'hi', LIVE_COPILOT_CTX)
    assert.match(hiSales.text, /₹2,840/)
    assert.ok(hiSales.bullets?.some((b) => b.includes('सत्यापित सकल लाभ') && b.includes('₹519')))

    const nullProfitCtx: CopilotLiveContext = {
      ...LIVE_COPILOT_CTX,
      todaySales: {
        ...LIVE_COPILOT_CTX.todaySales!,
        grossProfitPaise: null,
      },
    }
    const enNullProfit = generateCopilotReply('How much did I sell today?', 'en', nullProfitCtx)
    assert.match(enNullProfit.text, /₹2,840/)
    assert.equal(enNullProfit.bullets?.some((b) => b.includes('Verified gross profit')), false)
    assert.equal(enNullProfit.metrics?.some((m) => m.label === 'Verified Gross Profit'), false)
  })
})

describe('Priority 3 — Government Scheme Matcher accuracy, dynamic readiness & filters', () => {
  it('never promotes restricted PM SVANidhi or conditional ONDC to preliminary_match for brick-and-mortar kirana', () => {
    const evaluated = evaluateSchemesForBusiness(GOVERNMENT_SCHEMES, KARNATAKA_KIRANA)
    const svanidhi = evaluated.find((s) => s.id === 'pm-svanidhi')!
    const ondc = evaluated.find((s) => s.id === 'msme-team-ondc')!
    const udyam = evaluated.find((s) => s.id === 'udyam-retail-psl')!

    assert.equal(svanidhi.matchStatus, 'restricted_scope')
    assert.ok(svanidhi.requiredDocuments.every((d) => d.demoReadiness === 'not_applicable'))
    assert.match(svanidhi.shortSummary, /₹15,000 \/ ₹25,000 \/ ₹50,000/)

    assert.equal(ondc.matchStatus, 'conditional_verify')
    assert.match(ondc.matchRationale, /Udyam not yet marked registered/i)

    assert.equal(udyam.matchStatus, 'preliminary_match')
    assert.match(udyam.matchRationale, /NIC 4711/i)
    assert.ok(udyam.eligibilityConditions.some((c) => c.includes('₹2.5 Cr') && c.includes('₹10 Cr')))
    const nicDoc = udyam.requiredDocuments.find((d) => d.id === 'udyam-nic')!
    assert.equal(nicDoc.demoReadiness, 'illustrative_ready')
  })

  it('evaluates PMFME trading vs manufacturing, PM Mudra above_5cr, and keeps PM SVANidhi restricted on incomplete profiles', () => {
    const foodTrading: BusinessRecord = {
      ...KARNATAKA_KIRANA,
      businessCategory: 'food_cold_chain',
      businessModel: 'trading',
    }
    const foodMfg: BusinessRecord = {
      ...KARNATAKA_KIRANA,
      businessCategory: 'food_cold_chain',
      businessModel: 'manufacturing',
    }
    const highTurnover: BusinessRecord = {
      ...KARNATAKA_KIRANA,
      annualTurnoverBand: 'above_5cr',
    }
    const incomplete: BusinessRecord = {
      ...KARNATAKA_KIRANA,
      state: '',
    }

    assert.equal(
      evaluateSchemesForBusiness(GOVERNMENT_SCHEMES, foodTrading).find((s) => s.id === 'pmfme-food-processing')!.matchStatus,
      'conditional_verify',
    )
    assert.equal(
      evaluateSchemesForBusiness(GOVERNMENT_SCHEMES, foodMfg).find((s) => s.id === 'pmfme-food-processing')!.matchStatus,
      'preliminary_match',
    )
    assert.equal(
      evaluateSchemesForBusiness(GOVERNMENT_SCHEMES, highTurnover).find((s) => s.id === 'pm-mudra-yojana')!.matchStatus,
      'conditional_verify',
    )
    assert.equal(
      evaluateSchemesForBusiness(GOVERNMENT_SCHEMES, incomplete).find((s) => s.id === 'pm-svanidhi')!.matchStatus,
      'restricted_scope',
    )
    const cmegp = GOVERNMENT_SCHEMES.find((s) => s.id === 'maharashtra-cmegp')!
    assert.doesNotMatch(cmegp.matchRationale, /Shree Ganesh Supermart/)
  })

  it('maps DB turnover enum under_40l and does not mark default non-Maharashtra filters as modified', () => {
    const profile = buildRetailerSchemeProfile(KARNATAKA_KIRANA)
    assert.equal(profile.annualTurnoverBand, 'Under ₹40 Lakhs')

    const defaults = defaultSchemeFiltersForBusiness(KARNATAKA_KIRANA)
    assert.equal(defaults.location, 'pan_india_only')
    assert.equal(hasActiveSchemeFilters(defaults, defaults), false)
    assert.equal(hasActiveSchemeFilters({ ...defaults, location: 'all' }, defaults), true)
  })
})
