import { useEffect, useState } from 'react'
import { SALES_RANGE_OPTIONS } from '../../data/dashboardData.ts'
import type { SalesRange } from '../../types/dashboard.ts'
import { SegmentedToggle } from '../ui/SegmentedToggle.tsx'
import { heroDialFrame } from './heroDialFrame.ts'
import { SalesDial } from './SalesDial.tsx'

const HERO_CLOCK_INTERVAL_MS = 1800

/** Round chart built from the same sample sales the demo dashboard uses. */
export function HeroDashboardPreview() {
  const [range, setRange] = useState<SalesRange>('7D')
  const [step, setStep] = useState(0)
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false,
  )

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return
    }
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    const onChange = (event: MediaQueryListEvent) => {
      setPrefersReducedMotion(event.matches)
    }
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])

  const frame = heroDialFrame(range, step, prefersReducedMotion)
  const { isAnimated } = frame

  // Restarts for each range, so a new range gets a full interval on its first bar.
  useEffect(() => {
    if (!isAnimated) return
    const timer = window.setInterval(() => setStep((prev) => prev + 1), HERO_CLOCK_INTERVAL_MS)
    return () => window.clearInterval(timer)
  }, [isAnimated, range])

  const selectRange = (next: SalesRange) => {
    if (next === range) return
    setRange(next)
    setStep(0)
  }

  return (
    <div className="mx-auto w-full max-w-[560px] flex flex-col gap-gutter-md">
      <div className="hero-dial-stage">
        <div aria-hidden="true" className="hero-dial-ambient" />
        <div className="relative">
          <SalesDial
            points={frame.points}
            centreValue={frame.centreValue}
            centreLabel={frame.centreLabel}
            activeIndex={frame.activeIndex}
            ariaLabel={frame.ariaLabel}
          />
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-center gap-x-gutter-md gap-y-gutter-sm">
        <span className="font-label text-label-md text-on-surface-variant">
          Sales in a sample shop
        </span>
        <SegmentedToggle<SalesRange>
          ariaLabel="Sample sales period"
          options={SALES_RANGE_OPTIONS}
          value={range}
          onChange={selectRange}
        />
      </div>
    </div>
  )
}
