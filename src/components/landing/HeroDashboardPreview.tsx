import { useEffect, useState } from 'react'
import {
  SALES_RANGE_OPTIONS,
  SALES_SERIES_BY_RANGE,
} from '../../data/dashboardData.ts'
import type { SalesRange } from '../../types/dashboard.ts'
import { SegmentedToggle } from '../ui/SegmentedToggle.tsx'
import { SalesDial } from './SalesDial.tsx'

const PERIOD_NAMES: Record<SalesRange, string> = {
  '7D': 'days',
  '30D': 'weeks',
  '6M': 'months',
}

const HERO_CLOCK_INTERVAL_MS = 1800

function nextClockIndex(current: number, total: number): number {
  if (total <= 0) return 0
  return (current + 1) % total
}

/** Round chart built from the same sample sales the demo dashboard uses. */
export function HeroDashboardPreview() {
  const [range, setRange] = useState<SalesRange>('7D')
  const [activeDayIndex, setActiveDayIndex] = useState(0)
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

  const series = SALES_SERIES_BY_RANGE[range]
  const points = series.data.flatMap((point) =>
    typeof point.actual === 'number'
      ? [{ label: point.label, value: point.actual }]
      : [],
  )

  const isClockActive = range === '7D' && !prefersReducedMotion && points.length > 0

  useEffect(() => {
    if (!isClockActive) return
    const timer = window.setInterval(() => {
      setActiveDayIndex((prev) => nextClockIndex(prev, points.length))
    }, HERO_CLOCK_INTERVAL_MS)
    return () => window.clearInterval(timer)
  }, [isClockActive, points.length])

  const total = points.reduce((sum, point) => sum + point.value, 0)
  const totalInLakhs = series.unit === 'thousands' ? total / 100 : total
  const unitSuffix = series.unit === 'thousands' ? 'k' : 'L'
  const spokenPoints = points
    .map((point) => `${point.label} ₹${point.value}${unitSuffix}`)
    .join(', ')

  const activePoint = isClockActive ? points[activeDayIndex % points.length] : undefined
  const centreValue = activePoint
    ? `₹${activePoint.value}${unitSuffix}`
    : `₹${totalInLakhs.toFixed(2)}L`
  const centreLabel = activePoint
    ? `${activePoint.label} sample`
    : `in ${points.length} ${PERIOD_NAMES[range]}`

  return (
    <div className="mx-auto w-full max-w-[560px] flex flex-col gap-gutter-md">
      <div className="hero-dial-stage">
        <div aria-hidden="true" className="hero-dial-ambient" />
        <div className="relative">
          <SalesDial
            points={points}
            centreValue={centreValue}
            centreLabel={centreLabel}
            activeIndex={isClockActive ? activeDayIndex % points.length : undefined}
            ariaLabel={`Sample shop sales, ₹${totalInLakhs.toFixed(2)} lakh in ${points.length} ${PERIOD_NAMES[range]}: ${spokenPoints}`}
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
          onChange={setRange}
        />
      </div>
    </div>
  )
}
