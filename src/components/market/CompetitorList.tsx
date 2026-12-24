import { useState } from 'react'
import type { NearbyBusiness } from '../../marketIntelligence/types.ts'
import type { CompetitorMarks } from '../../utils/competitorMarks.ts'
import { Button } from '../ui/Button.tsx'
import { CompetitorRow } from './CompetitorRow.tsx'

const PAGE = 50

export interface CompetitorListProps {
  readonly businesses: readonly NearbyBusiness[]
  readonly marks: CompetitorMarks
  readonly onMarksChange: (marks: CompetitorMarks) => void
}

export function CompetitorList({ businesses, marks, onMarksChange }: CompetitorListProps) {
  const [limit, setLimit] = useState(PAGE)
  const shown = businesses.slice(0, limit)
  return (
    <div className="min-w-0 flex flex-col gap-gutter-md">
      <ul aria-label="Businesses" className="rounded-xl bg-surface-container px-gutter-md sm:px-gutter-lg divide-y divide-outline-variant">
        {shown.map((item) => (
          <CompetitorRow
            key={item.business.key}
            item={item}
            marks={marks}
            onMarksChange={onMarksChange}
          />
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-gutter-md">
        <p className="font-body text-body-sm text-on-surface-variant tabular-nums">
          Showing {shown.length.toLocaleString('en-IN')} of {businesses.length.toLocaleString('en-IN')}. Surest matches first, then nearest.
        </p>
        {shown.length < businesses.length ? (
          <Button variant="secondary" size="sm" onClick={() => setLimit(limit + PAGE)}>
            Show more
          </Button>
        ) : null}
      </div>
    </div>
  )
}
