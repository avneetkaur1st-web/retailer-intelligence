import '../fixtures/tsxLoader.ts'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { RETAILER_SHELL_CONFIG } from '../../src/data/navigation.ts'
import type { PublishedBlindPitch } from '../../src/types/marketplace.ts'

import { getAuthEmailPlaceholder } from '../../src/utils/authValidation.ts'

const { TopHeader } = await import(
  '../../src/components/layout/TopHeader.tsx'
)
const { PitchProfileCard } = await import(
  '../../src/components/marketplace/PitchProfileCard.tsx'
)

describe('Phase 4C Final Polish — D-1 through D-4 regression tests', () => {
  it('D-1: defers secondary fiscal/status pills to xl: while keeping account identity and Retailer Dashboard heading readable at 768px tablet', () => {
    const html = renderToStaticMarkup(
      h(
        MemoryRouter,
        null,
        h(TopHeader, {
          pageTitle: 'Retailer Dashboard',
          config: RETAILER_SHELL_CONFIG,
          account: {
            initials: 'KR',
            displayName: 'Kaveri Demo Retailer',
            email: 'demo.retailer@example.com',
            roleLabel: 'Retailer',
            organizationName: 'Kaveri Kirana & Foods (Demo)',
            storeLocation: 'Bengaluru, Karnataka',
          },
          isMobileMenuOpen: false,
          drawerId: 'mobile-nav',
          onOpenMobileMenu: () => {},
          onSignOut: () => {},
        }),
      ),
    )

    assert.match(html, /<h1[^>]*>Retailer Dashboard<\/h1>/)
    assert.match(html, /Kaveri Demo Retailer/)
    assert.match(html, /Sign out/)
    assert.match(html, /hidden xl:inline-flex[^>]*>[^<]*FY /)
    assert.match(html, /hidden xl:inline-flex[^>]*>.*POS Live/)
  })

  it('D-2: replaces "Open Simulated Co-Pilot" with "Open AI Co-Pilot" linking to /copilot', () => {
    const src = readFileSync(
      'src/components/dashboard/DashboardLiveInventorySection.tsx',
      'utf8',
    )
    assert.equal(src.includes('Open Simulated Co-Pilot'), false)
    assert.match(src, /<Link to="\/copilot"[^>]*>\s*Open AI Co-Pilot\s*<\/Link>/)
  })

  it('D-3: widens PitchProfileCard raise-amount column and prevents currency overflow while preserving ₹15,00,000 formatting', () => {
    const pitch: PublishedBlindPitch = {
      id: 'pitch-1',
      pitchCode: 'RI-68954DD4',
      sector: 'fmcg_kirana',
      sectorTitle: 'Neighborhood Kirana & Dairy Cold-Chain Expansion',
      coarseLocation: 'Bengaluru South, Karnataka',
      raiseAmountInr: 1_500_000,
      raiseStructureLabel: 'Working capital revenue share',
      annualRevenueRange: '₹60L – ₹95L',
      ebitdaMarginLabel: '14% – 18%',
      growthOpportunity: 'Cold-chain expansion across neighborhood routes.',
      publishedAt: '2026-12-26T00:00:00Z',
      updatedAt: '2026-12-26T00:00:00Z',
    }

    const html = renderToStaticMarkup(
      h(
        MemoryRouter,
        null,
        h(PitchProfileCard, {
          pitch,
          scaleCrores: 2,
          onExpressInterest: () => {},
        }),
      ),
    )

    assert.match(html, /₹15,00,000/)
    assert.match(html, /sm:grid-cols-\[13\.5rem_minmax\(0,1fr\)\]/)
    assert.match(html, /break-words/)
  })

  it('D-4: derives AuthPage email placeholder by mode so Investor signup selection never leaks into Log-in or Forgot modes', () => {
    assert.equal(getAuthEmailPlaceholder('signup', 'retailer'), 'you@store.in')
    assert.equal(getAuthEmailPlaceholder('signup', 'investor'), 'you@fund.in')
    assert.equal(getAuthEmailPlaceholder('signup', null), 'you@store.in')
    assert.equal(getAuthEmailPlaceholder('login', 'investor'), 'you@example.com')
    assert.equal(getAuthEmailPlaceholder('login', 'retailer'), 'you@example.com')
    assert.equal(getAuthEmailPlaceholder('forgot', 'investor'), 'you@example.com')
    assert.equal(getAuthEmailPlaceholder('forgot', 'retailer'), 'you@example.com')
  })
})
