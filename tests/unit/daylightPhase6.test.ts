// Daylight Phase 6: marketplace display helpers, and what an investor may see before consent.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import {
  ANONYMIZED_PITCH_PROFILES as PITCHES,
  DEMO_RETAILER_DISCLOSED_IDENTITIES as IDENTITIES,
  INITIAL_INVESTOR_REQUESTS as REQUESTS,
  MARKETPLACE_DEMO_NOTICE,
  MY_INTERESTS_DEMO_NOTICE,
} from '../../src/data/marketplaceData.ts'
import { INVESTOR_NAV_ITEMS, RETAILER_NAV_ITEMS } from '../../src/data/navigation.ts'
import { GOVERNMENT_SCHEMES } from '../../src/data/schemesData.ts'
import * as ui from '../../src/utils/marketplaceDisplay.ts'

const source = (path: string) => readFileSync(new URL(`../../src/${path}`, import.meta.url), 'utf8')

describe('marketplace figures', () => {
  it('reads a sales range in lakh and crore, and nothing else', () => {
    assert.deepEqual(ui.parseRevenueRange('₹95L – ₹1.4Cr'), { from: 9_500_000, to: 14_000_000 })
    for (const text of ['₹95L', 'Not shared', '₹2Cr – ₹1Cr', '₹1L – ₹2L – ₹3L']) assert.equal(ui.parseRevenueRange(text), null)
  })
  it('draws every profile inside one shared scale', () => {
    const scale = ui.revenueScaleCrores(PITCHES)
    assert.equal(scale, 7)
    assert.equal(ui.revenueScaleCrores([]), 1)
    for (const pitch of PITCHES) {
      const band = ui.revenueBand(pitch.annualRevenueRange, scale)
      assert.ok(band && band.left >= 0 && band.width > 0 && band.left + band.width <= 100, pitch.id)
    }
    assert.equal(ui.revenueBand('Not shared', scale), null)
  })
  it('shows the amount asked for as written, with one colour for each profile', () => {
    assert.deepEqual(PITCHES.map(ui.askingAmount), ['₹35L', '₹60L', '₹1.1Cr', '₹25L'])
    assert.equal(new Set(PITCHES.map((p) => ui.pitchColour(p.id, PITCHES))).size, PITCHES.length)
    assert.equal(ui.pitchColour('unknown', PITCHES), 'bg-golden')
  })
})

describe('requests', () => {
  it('counts them by status in the usual order', () => {
    const labels = { all: 'A', pending: 'P', approved_disclosure: 'O', rejected: 'R' }
    assert.deepEqual(ui.countByStatus(REQUESTS, labels).map((o) => [o.label, o.count]), [['A', 3], ['P', 2], ['O', 1], ['R', 0]])
  })
  it('reaches "Details shared" only after the owner agrees', () => {
    const last = (status: Parameters<typeof ui.interestSteps>[0]) => ui.interestSteps(status)[2]
    assert.deepEqual(last('pending'), { label: 'Details shared', state: 'waiting' })
    assert.deepEqual(last('approved_disclosure'), { label: 'Details shared', state: 'current' })
    assert.deepEqual(last('rejected'), { label: 'Declined', state: 'declined' })
    assert.equal(ui.interestSteps('pending')[1].state, 'current')
  })
})

describe('privacy and roles', () => {
  it('has no private shop details in anything shown before consent', () => {
    const shown = JSON.stringify([PITCHES, REQUESTS, MARKETPLACE_DEMO_NOTICE, MY_INTERESTS_DEMO_NOTICE])
    for (const identity of Object.values(IDENTITIES)) {
      const shop = identity.legalStoreName.replace(' (Demo Business)', '')
      const owner = identity.ownerAndCity.split(' • ')[0]
      for (const secret of [shop, owner, identity.sampleTaxReference]) assert.ok(!shown.includes(secret), secret)
    }
  })
  it('never looks up identities on the listing, and only after consent on the interests page', () => {
    for (const path of ['pages/BlindPitchMarketplacePage.tsx', 'components/marketplace/PitchProfileCard.tsx', 'components/marketplace/ExpressInterestModal.tsx']) {
      assert.ok(!source(path).includes('DISCLOSED_IDENTITIES'), path)
    }
    const interests = source('pages/MySubmittedInterestsPage.tsx')
    assert.equal(interests.split('DEMO_RETAILER_DISCLOSED_IDENTITIES[').length, 2)
    assert.match(interests, /request\.status === 'approved_disclosure'\s*\? DEMO_RETAILER_DISCLOSED_IDENTITIES\[/)
  })
  it('keeps the two menus and the two groups of routes apart', () => {
    const investor = INVESTOR_NAV_ITEMS.map((i) => i.to)
    const retailer = RETAILER_NAV_ITEMS.flatMap((e) => ('children' in e ? e.children.map((c) => c.to) : [e.to]))
    assert.ok(investor.every((path) => !retailer.includes(path)))
    const [retailerRoutes, investorRoutes] = source('App.tsx').split("allowedRoles={['retailer']}")[1].split("allowedRoles={['investor']}")
    for (const path of retailer) assert.ok(retailerRoutes.includes(`path="${path}"`) && !investorRoutes.includes(`path="${path}"`), path)
    for (const path of investor) assert.ok(investorRoutes.includes(`path="${path}"`) && !retailerRoutes.includes(`path="${path}"`), path)
  })
})

it('links every scheme to a secure government or public-body address', () => {
  for (const scheme of GOVERNMENT_SCHEMES) {
    const { protocol, hostname } = new URL(scheme.officialPortalUrl)
    assert.equal(protocol, 'https:')
    assert.equal(hostname.replace(/^www\./, ''), scheme.officialSourceDomain.replace(/^www\./, ''), scheme.id)
  }
})
