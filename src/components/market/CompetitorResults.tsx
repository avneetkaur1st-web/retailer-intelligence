import { Loader2 } from 'lucide-react'
import { useState } from 'react'
import type { CompetitorSearchState } from '../../hooks/useCompetitorSearch.ts'
import { useMediaQuery } from '../../hooks/useMediaQuery.ts'
import { COVERAGE_NOTICE, resultMessages } from '../../marketIntelligence/messages.ts'
import type { MarketPoint } from '../../marketIntelligence/types.ts'
import { MARKS_NOTICE, markedBusinesses, type CompetitorMarks, type CompetitorView } from '../../utils/competitorMarks.ts'
import { describeCategories, resultHeading, type CompetitorFilters } from '../../utils/competitorSearch.ts'
import { Button } from '../ui/Button.tsx'
import { FilterPills } from '../ui/FilterPills.tsx'
import { SegmentedToggle } from '../ui/SegmentedToggle.tsx'
import { StatusBanner } from '../ui/StatusBanner.tsx'
import { CompetitorList } from './CompetitorList.tsx'
import { CompetitorMap } from './CompetitorMap.tsx'

const LAYOUTS = [
  { value: 'list', label: 'List' },
  { value: 'map', label: 'Map' },
] as const

export interface CompetitorResultsProps {
  readonly state: CompetitorSearchState
  readonly applied: CompetitorFilters
  readonly center: MarketPoint
  readonly marks: CompetitorMarks
  readonly onMarksChange: (marks: CompetitorMarks) => void
  readonly onRetry: () => void
}

export function CompetitorResults({ state, applied, center, marks, onMarksChange, onRetry }: CompetitorResultsProps) {
  const [layout, setLayout] = useState<'list' | 'map'>('list')
  const [view, setView] = useState<CompetitorView>('all')
  // Wide screens show both; smaller ones switch between them.
  const showsBoth = useMediaQuery('(min-width: 1280px)')

  if (state.status === 'idle') return null
  if (state.status === 'loading') {
    return (
      <p
        role="status"
        className="rounded-xl bg-surface-container p-gutter-lg flex items-center gap-gutter-sm font-body text-body-md text-on-surface-variant"
      >
        <Loader2 className="w-5 h-5 animate-spin text-accent shrink-0" aria-hidden="true" />
        Looking within {applied.radiusKm} km of your shop…
      </p>
    )
  }

  const { result, coverage } = state
  const found = result.status === 'unavailable' ? [] : result.businesses
  const tracked = markedBusinesses(marks, 'tracked', center)
  const dismissed = markedBusinesses(marks, 'not_competitor', center)
  const shown = view === 'tracked' ? tracked : view === 'not_competitor' ? dismissed : found
  const canRetry = result.status === 'incomplete' || (result.status === 'unavailable' && result.reason === 'data_unavailable')
  // The page always shows this notice under its heading.
  const messages = resultMessages(result, coverage).filter((message) => message.text !== COVERAGE_NOTICE)

  return (
    <section aria-label="Results" className="flex flex-col gap-gutter-md">
      <div className="flex flex-wrap items-end justify-between gap-gutter-sm">
        <div role="status" className="min-w-0">
          <h3 className="font-headline text-headline-sm font-extrabold text-on-surface tabular-nums">
            {resultHeading(result)}
          </h3>
          <p className="font-body text-body-md text-on-surface-variant">
            {describeCategories(applied)}, within {applied.radiusKm} km of your shop
          </p>
        </div>
        {showsBoth || !shown.length ? null : (
          <SegmentedToggle ariaLabel="Show results as" options={LAYOUTS} value={layout} onChange={setLayout} />
        )}
      </div>

      {messages.map((message, index) => (
        <StatusBanner
          key={message.text}
          tone={message.tone}
          description={message.text}
          actions={
            index === 0 && canRetry ? (
              <Button variant="secondary" size="sm" onClick={onRetry}>
                Try again
              </Button>
            ) : undefined
          }
        />
      ))}

      {found.length || marks.size ? (
        <>
          <div className="flex flex-col gap-gutter-xs">
            <FilterPills
              ariaLabel="Which businesses to show"
              value={view}
              onChange={setView}
              options={[
                { value: 'all', label: 'All results' },
                { value: 'tracked', label: 'Tracked', count: tracked.length },
                { value: 'not_competitor', label: 'Not competitors', count: dismissed.length },
              ]}
            />
            <p className="font-body text-body-sm text-on-surface-variant">{MARKS_NOTICE}</p>
          </div>
          {shown.length ? (
            <div className="grid gap-gutter-lg xl:grid-cols-[minmax(0,1fr)_minmax(0,420px)] items-start">
              {showsBoth || layout === 'list' ? (
                <CompetitorList businesses={shown} marks={marks} onMarksChange={onMarksChange} />
              ) : null}
              {showsBoth || layout === 'map' ? (
                <CompetitorMap businesses={shown} center={center} radiusKm={applied.radiusKm} />
              ) : null}
            </div>
          ) : view === 'all' ? null : (
            <p className="font-body text-body-md text-on-surface-variant">
              {view === 'tracked' ? 'You are not tracking any business yet.' : 'You have not marked any business as not a competitor.'}
            </p>
          )}
        </>
      ) : null}
    </section>
  )
}
