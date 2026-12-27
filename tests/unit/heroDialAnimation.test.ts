// The landing page's sample dial must animate for 7D, 30D and 6M, not only 7D.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { heroDialFrame } from '../../src/components/landing/heroDialFrame.ts'
import { SALES_SERIES_BY_RANGE } from '../../src/data/dashboardData.ts'

const RANGES = ['7D', '30D', '6M'] as const
const expected = { '7D': 7, '30D': 4, '6M': 6 }

describe('landing sample dial', () => {
  for (const range of RANGES) {
    it(`${range} steps through its own bars and wraps round`, () => {
      const actual = SALES_SERIES_BY_RANGE[range].data.filter((p) => typeof p.actual === 'number')
      assert.equal(actual.length, expected[range])
      const frames = actual.map((_, step) => heroDialFrame(range, step, false))
      assert.deepEqual(frames.map((f) => f.activeIndex), actual.map((_, i) => i))
      assert.deepEqual(frames.map((f) => f.centreLabel), actual.map((p) => `${p.label} sample`))
      const suffix = range === '7D' ? 'k' : 'L'
      assert.deepEqual(frames.map((f) => f.centreValue), actual.map((p) => `₹${p.actual}${suffix}`))
      assert.equal(heroDialFrame(range, actual.length, false).activeIndex, 0)
    })

    it(`${range} stays still and shows the total when motion is reduced`, () => {
      const frame = heroDialFrame(range, 3, true)
      assert.equal(frame.isAnimated, false)
      assert.equal(frame.activeIndex, undefined)
      assert.match(frame.centreLabel, /^in \d+ (days|weeks|months)$/)
    })
  }

  it('starts again from the first bar on a new range, not on a repeat click', () => {
    const source = readFileSync(new URL('../../src/components/landing/HeroDashboardPreview.tsx', import.meta.url), 'utf8')
    assert.match(source, /if \(next === range\) return\s+setRange\(next\)\s+setStep\(0\)/)
    assert.match(source, /\}, \[isAnimated, range\]\)/)
  })
})
