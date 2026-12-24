import { Loader2 } from 'lucide-react'
import { useState } from 'react'
import type { CompetitorSearchState } from '../../hooks/useCompetitorSearch.ts'
import { useMediaQuery } from '../../hooks/useMediaQuery.ts'
import { COVERAGE_NOTICE, resultMessages } from '../../marketIntelligence/messages.ts'
import type { MarketPoint } from '../../marketIntelligence/types.ts'
import type { BusinessCategory } from '../../types/business.ts'
import {
  SAVED_BUYERS_NOTICE, savedBuyerBusinesses, type BuyerResultsView, type SavedBuyersMap,
} from '../../utils/buyerSaved.ts'
import type { BuyerFilters } from '../../utils/buyerSearch.ts'
import { describeCategories, resultHeading } from '../../utils/competitorSearch.ts'
import { Button } from '../ui/Button.tsx'
import { FilterPills } from '../ui/FilterPills.tsx'
import { SegmentedToggle } from '../ui/SegmentedToggle.tsx'
import { StatusBanner } from '../ui/StatusBanner.tsx'
import { BuyerList } from './BuyerList.tsx'
import { CompetitorMap } from './CompetitorMap.tsx'

const LAYOUTS = [
  { value: 'list', label: 'List' },
  { value: 'map', label: 'Map' },
] as const

export interface BuyerResultsProps {
  readonly state: CompetitorSearchState
  readonly applied: BuyerFilters
  readonly center: MarketPoint
  readonly ownKind: BusinessCategory | undefined
  readonly savedBuyers: SavedBuyersMap
  readonly onSavedBuyersChange: (entries: SavedBuyersMap) => void
  readonly onRetry: () => void
}

export function BuyerResults({
  state, applied, center, ownKind, savedBuyers, onSavedBuyersChange, onRetry,
}: BuyerResultsProps) {
  const [layout, setLayout] = useState<'list' | 'map'>('list')
  const [view, setView] = useState<BuyerResultsView>('all')
  const isDesktop = useMediaQuery('(min-width: 1280px)')
  const isTablet = useMediaQuery('(min-width: 768px)')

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
  const saved = savedBuyerBusinesses(savedBuyers, center)
  const shown = view === 'saved' ? saved : found
  const canRetry = result.status === 'incomplete' || (result.status === 'unavailable' && result.reason === 'data_unavailable')
  const messages = resultMessages(result, coverage).filter((message) => message.text !== COVERAGE_NOTICE)

  const listNode = (
    <BuyerList
      businesses={shown}
      ownKind={ownKind}
      savedBuyers={savedBuyers}
      onSavedBuyersChange={onSavedBuyersChange}
    />
  )
  const mapNode = <CompetitorMap businesses={shown} center={center} radiusKm={applied.radiusKm} />

  return (
    <section aria-label="Potential buyer results" className="flex flex-col gap-gutter-md">
      <div className="flex flex-wrap items-end justify-between gap-gutter-sm">
        <div role="status" className="min-w-0">
          <h3 className="font-headline text-headline-sm font-extrabold text-on-surface tabular-nums">
            {resultHeading(result)}
          </h3>
          <p className="font-body text-body-md text-on-surface-variant">
            {describeCategories(applied)}, within {applied.radiusKm} km of your shop
          </p>
        </div>
        {isTablet || !shown.length ? null : (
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

      {found.length || saved.length ? (
        <>
          <div className="flex flex-col gap-gutter-xs">
            <FilterPills
              ariaLabel="Which potential buyers to show"
              value={view}
              onChange={setView}
              options={[
                { value: 'all', label: 'All results' },
                { value: 'saved', label: 'Saved buyers', count: saved.length },
              ]}
            />
            <p className="font-body text-body-sm text-on-surface-variant">{SAVED_BUYERS_NOTICE}</p>
          </div>
          {shown.length ? (
            isDesktop ? (
              <div className="grid gap-gutter-lg xl:grid-cols-[minmax(0,1fr)_minmax(0,420px)] items-start">
                {listNode}
                {mapNode}
              </div>
            ) : isTablet ? (
              <div className="flex flex-col gap-gutter-lg">
                {mapNode}
                {listNode}
              </div>
            ) : (
              <div>{layout === 'map' ? mapNode : listNode}</div>
            )
          ) : view === 'all' ? null : (
            <p className="font-body text-body-md text-on-surface-variant">
              You have not saved any potential buyers yet.
            </p>
          )}
        </>
      ) : null}
    </section>
  )
}
