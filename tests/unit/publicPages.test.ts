import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { MARKETING_ANCHOR_LINKS } from '../../src/data/navigation.ts'

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')

describe('landing page', () => {
  const sections = read('src/components/landing/LandingShowcaseSections.tsx')
  const page = read('src/pages/LandingPage.tsx')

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
