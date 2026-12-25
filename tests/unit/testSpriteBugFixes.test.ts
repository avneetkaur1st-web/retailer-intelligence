import '../fixtures/tsxLoader.ts'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { createWelcomeMessage } from '../../src/data/copilotData.ts'
import { INITIAL_INVESTOR_REQUESTS } from '../../src/data/marketplaceData.ts'
import { GOVERNMENT_SCHEMES } from '../../src/data/schemesData.ts'
import { OVERPASS_ENDPOINTS } from '../../src/lib/marketProvider.ts'
import {
  buildOverpassQuery,
  createOverpassProvider,
  normalizeCacheKey,
  type OverpassElement,
} from '../../src/marketIntelligence/overpassProvider.ts'
import type { BusinessRecord } from '../../src/types/business.ts'
import type { CopilotLiveContext } from '../../src/types/copilot.ts'
import type { InvestorInterestRequest } from '../../src/types/marketplace.ts'
import { toMarketQuery } from '../../src/utils/competitorSearch.ts'
import { generateCopilotReply } from '../../src/utils/copilotEngine.ts'
import {
  buildRetailerSchemeProfile,
  computeSchemeSummaryStats,
  defaultSchemeFiltersForBusiness,
  evaluateSchemesForBusiness,
} from '../../src/utils/schemeMatcher.ts'

import {
  buildRetailerPitchIdentity,
  deriveRetailerPitchId,
} from '../../src/context/marketplaceStore.ts'

const { IdentityConsentModal } = await import('../../src/components/approvals/IdentityConsentModal.tsx')
const { SchemeMatchSummary } = await import('../../src/components/schemes/SchemeMatchSummary.tsx')

function makeBusiness(overrides: Partial<BusinessRecord> = {}): BusinessRecord {
  return {
    id: '11111111-2222-3333-4444-555555555555',
    ownerUserId: 'owner-1',
    storeName: 'TestSprite Kirana',
    legalName: 'TestSprite Kirana Enterprises',
    ownerName: 'Asha Deshmukh',
    businessCategory: 'fmcg_kirana',
    enterpriseStage: 'existing_unit',
    businessModel: 'trading',
    city: 'Pune',
    state: 'Maharashtra',
    latitude: 18.5204,
    longitude: 73.8567,
    annualTurnoverBand: 'below_20_lakhs',
    nicCode: '4711',
    udyamRegistered: true,
    fssaiApplicable: true,
    contactEmail: null,
    contactPhone: null,
    defaultReorderThreshold: 10,
    deadStockMinDays: 60,
    healthyBarMultiplier: 3,
    isActive: true,
    archivedAt: null,
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
    ...overrides,
  }
}

describe('BUG 1 — AI-CO-PILOT-001 tenant isolation and today sales', () => {
  it('reports TestSprite Kirana’s ₹30 sale and never mentions Shree Ganesh Supermart', () => {
    const ctx: CopilotLiveContext = {
      businessId: '11111111-2222-3333-4444-555555555555',
      storeName: 'TestSprite Kirana',
      todaySalesStatus: 'ready',
      todaySales: {
        istDate: '2026-12-25',
        saleCount: 1,
        totalRevenuePaise: 3000n,
        paidAmountPaise: 3000n,
        creditAmountPaise: 0n,
        grossProfitPaise: 600n,
      },
      products: [],
    }

    const reply = generateCopilotReply('How much did I sell today?', 'en', ctx)
    assert.match(reply.text, /TestSprite Kirana/)
    assert.match(reply.text, /₹30/)
    assert.equal(reply.text.includes('Shree Ganesh Supermart'), false)

    const welcome = createWelcomeMessage('en', 'TestSprite Kirana')
    assert.match(welcome.text, /TestSprite Kirana/)
    assert.equal(welcome.text.includes('Shree Ganesh Supermart'), false)
  })

  it('reports honest ₹0 when today has zero sales and does not fabricate when unavailable', () => {
    const emptyCtx: CopilotLiveContext = {
      businessId: '11111111-2222-3333-4444-555555555555',
      storeName: 'TestSprite Kirana',
      todaySalesStatus: 'ready',
      todaySales: {
        istDate: '2026-12-25',
        saleCount: 0,
        totalRevenuePaise: 0n,
        paidAmountPaise: 0n,
        creditAmountPaise: 0n,
        grossProfitPaise: 0n,
      },
      products: [],
    }
    const zeroReply = generateCopilotReply('How much did I sell today?', 'en', emptyCtx)
    assert.match(zeroReply.text, /₹0/)
    assert.match(zeroReply.text, /0 verified bills/)

    const unavailableCtx: CopilotLiveContext = {
      ...emptyCtx,
      todaySalesStatus: 'unavailable',
      todaySales: null,
    }
    const unavailReply = generateCopilotReply('How much did I sell today?', 'en', unavailableCtx)
    assert.match(unavailReply.text, /unavailable/i)
    assert.equal(unavailReply.text.includes('Shree Ganesh Supermart'), false)
  })

  it('keys AiCopilotSession on businessId so switching businesses clears stale sales state', () => {
    const src = readFileSync('src/pages/AiCopilotPage.tsx', 'utf8')
    assert.match(src, /<AiCopilotSession[\s\S]*key=\{businessId \?\? 'none'\}/)
  })
})

describe('BUG 2 — GOVERNMENT-SCHEMES-001 profile isolation', () => {
  it('uses TestSprite Kirana’s actual profile and never leaks Shree Ganesh Supermart or ₹1.8–2.4 Cr', () => {
    const business = makeBusiness()
    const profile = buildRetailerSchemeProfile(business)
    const evaluated = evaluateSchemesForBusiness(GOVERNMENT_SCHEMES, business)
    const stats = computeSchemeSummaryStats(evaluated)

    assert.equal(profile.storeName, 'TestSprite Kirana')
    assert.equal(profile.annualTurnoverBand, 'Below ₹20 Lakhs')
    assert.equal(profile.isDemoData, false)

    const html = renderToStaticMarkup(
      h(SchemeMatchSummary, {
        profile,
        demoNotice: 'Store profile notice',
        stats,
      }),
    )
    assert.match(html, /TestSprite Kirana/)
    assert.match(html, /Below ₹20 Lakhs/)
    assert.equal(html.includes('Shree Ganesh Supermart'), false)
    assert.equal(html.includes('1.8'), false)
    assert.equal(html.includes('2.4 Cr'), false)
  })

  it('changes eligibility when business context changes and handles missing profile fields honestly', () => {
    const mhBiz = makeBusiness({ state: 'Maharashtra' })
    const kaBiz = makeBusiness({
      id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
      storeName: 'Bengaluru Mart',
      city: 'Bengaluru',
      state: 'Karnataka',
    })

    const mhFilters = defaultSchemeFiltersForBusiness(mhBiz)
    const kaFilters = defaultSchemeFiltersForBusiness(kaBiz)
    assert.equal(mhFilters.location, 'maharashtra')
    assert.equal(kaFilters.location, 'pan_india_only')

    const kaEvaluated = evaluateSchemesForBusiness(GOVERNMENT_SCHEMES, kaBiz)
    const mhOnlyScheme = kaEvaluated.find((s) => s.stateScope === 'Maharashtra')
    assert.ok(mhOnlyScheme)
    assert.equal(mhOnlyScheme.matchStatus, 'restricted_scope')

    const missingEvaluated = evaluateSchemesForBusiness(GOVERNMENT_SCHEMES, null)
    assert.equal(
      missingEvaluated.some((s) => s.matchStatus === 'preliminary_match'),
      false,
    )
  })
})

describe('BUG 3 — INVESTOR-APPROVALS-001 tenant isolation and consent identity', () => {
  it('derives a business-scoped pitch ID that never collides with RI-4821 and excludes other retailers', () => {
    const business = makeBusiness()
    const identity = buildRetailerPitchIdentity(business)
    assert.ok(identity)
    assert.equal(identity.pitchId, deriveRetailerPitchId(business.id))
    assert.notEqual(identity.pitchId, 'RI-4821')

    const leaked = INITIAL_INVESTOR_REQUESTS.filter(
      (req) => req.targetPitchId === identity.pitchId,
    )
    assert.equal(leaked.length, 0)
  })

  it('renders consent modal with the authenticated retailer’s store identity, never Shree Ganesh Supermart', () => {
    const business = makeBusiness()
    const identity = buildRetailerPitchIdentity(business)!
    const request: InvestorInterestRequest = {
      id: 'REQ-999',
      targetPitchId: identity.pitchId,
      targetPitchTitle: 'FMCG & Kirana',
      investorAccountId: 'INV-1',
      investorName: 'Arjun Mehta',
      investorRole: 'Partner',
      investorFirm: 'Bharat Kirana Ventures',
      investorCity: 'Mumbai',
      proposedAmountInr: 1500000,
      proposedTermsSummary: '₹15,00,000',
      thesis: 'Strong neighborhood velocity',
      submittedAtLabel: 'Today',
      status: 'pending',
    }

    const html = renderToStaticMarkup(
      h(
        MemoryRouter,
        null,
        h(IdentityConsentModal, {
          request,
          retailerIdentity: identity,
          onClose: () => {},
          onConfirmConsent: () => {},
        }),
      ),
    )
    assert.match(html, /TestSprite Kirana Enterprises/)
    assert.match(html, /Asha Deshmukh/)
    assert.equal(html.includes('Shree Ganesh Supermart'), false)
    assert.equal(html.includes('RI-4821'), false)
  })

  it('keys DemoMarketplaceSessionScope on user, role, and business id', () => {
    const src = readFileSync('src/context/DemoMarketplaceContext.tsx', 'utf8')
    assert.match(src, /key=\{`\$\{user\.id\}:\$\{role\}:\$\{business\?\.id \?\? 'none'\}`\}/)
  })
})

describe('BUG 4 — MARKET-INTELLIGENCE-001 Pune Overpass search & mirror fallback', () => {
  const PUNE = { lat: 18.5204, lon: 73.8567 }

  it('falls back to secondary free Overpass mirror when primary fails and parses Pune results', async () => {
    assert.ok(OVERPASS_ENDPOINTS.length >= 2)
    const elements: OverpassElement[] = [
      {
        type: 'node',
        id: 101,
        lat: 18.521,
        lon: 73.857,
        tags: { name: 'Pune Supermart', shop: 'supermarket', 'addr:city': 'Pune' },
      },
    ]

    const calledUrls: string[] = []
    const provider = createOverpassProvider({
      endpoints: ['https://primary.example/api', 'https://mirror.example/api'],
      fetchFn: (async (url: string) => {
        calledUrls.push(url)
        if (url.startsWith('https://primary.example/api')) {
          return { ok: false, status: 429, async json() { return {} } }
        }
        return { ok: true, status: 200, async json() { return { elements } } }
      }) as unknown as typeof fetch,
    })

    const res20 = await provider.search(
      toMarketQuery(PUNE, { radiusKm: 20, categories: ['shopping'], shopKind: 'all' }),
    )
    assert.equal(res20.status, 'complete')
    if (res20.status === 'complete') {
      assert.equal(res20.businesses.length, 1)
      assert.equal(res20.businesses[0].business.name, 'Pune Supermart')
    }
    assert.equal(calledUrls.length, 2)

    const q5 = toMarketQuery(PUNE, { radiusKm: 5, categories: ['shopping'], shopKind: 'all' })
    const res5 = await provider.search(q5)
    assert.equal(res5.status, 'complete')
    assert.notEqual(
      normalizeCacheKey(toMarketQuery(PUNE, { radiusKm: 20, categories: ['shopping'], shopKind: 'all' })),
      normalizeCacheKey(q5),
    )
    assert.notEqual(buildOverpassQuery(q5), buildOverpassQuery(toMarketQuery(PUNE, { radiusKm: 20, categories: ['shopping'], shopKind: 'all' })))
  })

  it('distinguishes empty results from provider errors/timeouts and rejects invalid coordinates', async () => {
    const emptyProvider = createOverpassProvider({
      endpoints: ['https://mirror.example/api'],
      fetchFn: (async () => ({
        ok: true,
        status: 200,
        async json() { return { elements: [] } },
      })) as unknown as typeof fetch,
    })
    const emptyRes = await emptyProvider.search(
      toMarketQuery(PUNE, { radiusKm: 5, categories: ['shopping'], shopKind: 'all' }),
    )
    assert.equal(emptyRes.status, 'complete')
    if (emptyRes.status === 'complete') {
      assert.equal(emptyRes.businesses.length, 0)
    }

    const failingProvider = createOverpassProvider({
      endpoints: ['https://mirror.example/api'],
      fetchFn: (async () => {
        throw new Error('AbortError')
      }) as unknown as typeof fetch,
    })
    const failRes = await failingProvider.search(
      toMarketQuery(PUNE, { radiusKm: 5, categories: ['shopping'], shopKind: 'all' }),
    )
    assert.equal(failRes.status, 'unavailable')

    const invalidRes = await emptyProvider.search({
      center: { lat: Number.NaN, lon: 73.8567 },
      radiusKm: 5,
      categories: ['shopping'],
    })
    assert.equal(invalidRes.status, 'unavailable')
    if (invalidRes.status === 'unavailable') {
      assert.equal(invalidRes.reason, 'outside_supported_area')
    }
  })
})
