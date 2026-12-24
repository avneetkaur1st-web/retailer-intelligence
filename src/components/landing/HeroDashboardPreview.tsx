import { useState } from 'react'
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

/** Round chart built from the same sample sales the demo dashboard uses. */
export function HeroDashboardPreview() {
  const [range, setRange] = useState<SalesRange>('7D')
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
  const centreLabel = `in ${points.length} ${PERIOD_NAMES[range]}`

  return (
    <div className="mx-auto w-full max-w-[560px] flex flex-col gap-gutter-md">
      <SalesDial
        points={points}
        centreValue={`₹${totalInLakhs.toFixed(2)}L`}
        centreLabel={centreLabel}
        ariaLabel={`Sample shop sales, ₹${totalInLakhs.toFixed(2)} lakh ${centreLabel}: ${spokenPoints}`}
      />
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
