import '../fixtures/tsxLoader.ts'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { MARKETING_ANCHOR_LINKS } from '../../src/data/navigation.ts'

const { SalesDial } = await import('../../src/components/landing/SalesDial.tsx')
const { HeroDashboardPreview } = await import('../../src/components/landing/HeroDashboardPreview.tsx')
const { LandingPage } = await import('../../src/pages/LandingPage.tsx')

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')

describe('landing page', () => {
  const sections = read('src/components/landing/LandingShowcaseSections.tsx')
  const page = read('src/pages/LandingPage.tsx')
  const css = read('src/index.css')

  it('has a section for every header link', () => {
    for (const link of MARKETING_ANCHOR_LINKS) {
      assert.ok(sections.includes(`id="${link.hash.slice(1)}"`), link.hash)
    }
  })

  it('labels its figures as samples and keeps the demo notice', () => {
    assert.ok(page.includes('{LANDING_DEMO_DISCLAIMER}'))
    assert.ok(read('src/components/landing/HeroDashboardPreview.tsx').includes('Sales in a sample shop'))
    assert.ok(sections.includes('This part is a simulation'))
  })

  it('does not copy the made-up numbers from the design file', () => {
    assert.doesNotMatch(page + sections + read('src/components/landing/HeroDashboardPreview.tsx'), /48,260|62 bills/)
  })

  it('renders staggered hero headline lines, supporting copy, and both CTA links with reduced-motion CSS', () => {
    const html = renderToStaticMarkup(h(MemoryRouter, null, h(LandingPage)))
    assert.match(html, /hero-fade-up hero-headline-sweep hero-delay-1[\s\S]*Know what sold,/)
    assert.match(html, /hero-fade-up hero-headline-sweep hero-delay-2[\s\S]*what is low and/)
    assert.match(html, /hero-fade-up hero-headline-sweep hero-delay-3[\s\S]*what to buy\./)
    assert.match(html, /hero-dial-stage[\s\S]*hero-dial-ambient/)
    assert.match(html, /hero-fade-up hero-delay-4/)
    assert.match(html, /hero-delay-5 hero-cta-feedback" href="\/auth\?mode=signup"[^>]*>Get started/)
    assert.match(html, /<button type="button" class="[^"]*hero-delay-6 hero-cta-feedback"[^>]*>See the demo<\/button>/)
    assert.match(css, /@media \(prefers-reduced-motion: reduce\)[\s\S]*\.hero-fade-up[\s\S]*animation:\s*none/)
  })

  it('advances the seven-day SalesDial clockwise without rotating weekday labels', () => {
    const previewHtml = renderToStaticMarkup(h(HeroDashboardPreview))
    assert.match(previewHtml, /Sales in a sample shop/)
    assert.match(previewHtml, /Mon sample/)

    const points = [
      { label: 'Mon', value: 52 },
      { label: 'Tue', value: 48 },
      { label: 'Wed', value: 64 },
      { label: 'Thu', value: 58 },
      { label: 'Fri', value: 72 },
      { label: 'Sat', value: 86 },
      { label: 'Sun', value: 80 },
    ]
    const dialHtml = renderToStaticMarkup(
      h(SalesDial, {
        points,
        centreValue: '₹64k',
        centreLabel: 'Wed sample',
        ariaLabel: 'Sample sales',
        activeIndex: 2,
      }),
    )
    const rects = [...dialHtml.matchAll(/<rect[^>]*class="([^"]*)"/g)].map((m) => m[1])
    assert.equal(rects.length, 7)
    assert.ok(rects[2].includes('fill-chocolate'))
    assert.ok(rects[0].includes('fill-orange'))
    assert.match(dialHtml, /₹64k/)
    assert.match(dialHtml, /Wed sample/)
    // Weekday labels remain upright (no rotate transform on <text>).
    assert.doesNotMatch(dialHtml, /<text[^>]*transform=/)
  })

  it('starts the AI chat preview with the reply hidden until typing completes and respects reduced motion', () => {
    const html = renderToStaticMarkup(h(MemoryRouter, null, h(LandingPage)))
    assert.match(html, /Sample question: Mere dead stock mein kitna paisa fasa hai\?/)
    assert.match(html, /copilot-reply-transition opacity-0 translate-y-2 pointer-events-none/)
    assert.match(css, /@media \(prefers-reduced-motion: reduce\)[\s\S]*\.copilot-cursor[\s\S]*\.copilot-reply-transition/)
  })

  it('adds scroll-reveal and hover classes to highlights, features, stock, marketplace, and final CTA while staying visible in SSR', () => {
    const html = renderToStaticMarkup(h(MemoryRouter, null, h(LandingPage)))
    assert.match(html, /landing-highlight-card/)
    assert.match(html, /landing-reveal landing-reveal-visible/)
    assert.match(html, /landing-pitch-card landing-reveal-visible/)
    assert.doesNotMatch(html, /landing-reveal-hidden|landing-reveal-card-hidden/)
    assert.match(css, /@media \(prefers-reduced-motion: reduce\)[\s\S]*\.landing-reveal[\s\S]*\.landing-highlight-card[\s\S]*\.landing-pitch-card/)
  })
})

describe('shop setup', () => {
  it('still offers every field that is saved', () => {
    const page = read('src/pages/BusinessSetupPage.tsx')
    for (const setter of [
      'setStoreName', 'setLegalName', 'setOwnerName', 'setBusinessCategory', 'setEnterpriseStage', 'setCity',
      'setStateName', 'setAnnualTurnoverBand', 'setNicCode', 'setContactEmail', 'setContactPhone',
      'setUdyamRegistered', 'setFssaiApplicable',
    ]) assert.match(page, new RegExp(`(onValueChange|onChange)=\\{${setter}\\}`), setter)
    assert.ok(page.includes('setBusinessModel(value'))
  })
})
