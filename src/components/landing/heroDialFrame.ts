import { SALES_SERIES_BY_RANGE } from '../../data/dashboardData.ts'
import type { SalesRange } from '../../types/dashboard.ts'

const PERIOD_NAMES: Record<SalesRange, string> = {
  '7D': 'days',
  '30D': 'weeks',
  '6M': 'months',
}

/**
 * What the sample dial shows for a range at one step of its animation.
 * Every range animates; only a reduced-motion preference keeps it still.
 */
export function heroDialFrame(range: SalesRange, step: number, prefersReducedMotion: boolean) {
  const series = SALES_SERIES_BY_RANGE[range]
  const points = series.data.flatMap((point) =>
    typeof point.actual === 'number'
      ? [{ label: point.label, value: point.actual }]
      : [],
  )
  const total = points.reduce((sum, point) => sum + point.value, 0)
  const totalInLakhs = series.unit === 'thousands' ? total / 100 : total
  const unitSuffix = series.unit === 'thousands' ? 'k' : 'L'
  const spokenPoints = points
    .map((point) => `${point.label} ₹${point.value}${unitSuffix}`)
    .join(', ')

  const isAnimated = !prefersReducedMotion && points.length > 0
  const activeIndex = isAnimated ? step % points.length : undefined
  const activePoint = activeIndex === undefined ? undefined : points[activeIndex]

  return {
    points,
    isAnimated,
    activeIndex,
    centreValue: activePoint
      ? `₹${activePoint.value}${unitSuffix}`
      : `₹${totalInLakhs.toFixed(2)}L`,
    centreLabel: activePoint
      ? `${activePoint.label} sample`
      : `in ${points.length} ${PERIOD_NAMES[range]}`,
    ariaLabel: `Sample shop sales, ₹${totalInLakhs.toFixed(2)} lakh in ${points.length} ${PERIOD_NAMES[range]}: ${spokenPoints}`,
  }
}
