import { useEffect, useState } from 'react'
import { useCompetitorSearch } from '../../hooks/useCompetitorSearch.ts'
import { COVERAGE_NOTICE, UNAVAILABLE_MESSAGES } from '../../marketIntelligence/messages.ts'
import { unconnectedProvider } from '../../marketIntelligence/provider.ts'
import type { MarketDataProvider, MarketPoint } from '../../marketIntelligence/types.ts'
import type { BusinessCategory } from '../../types/business.ts'
import { NO_MARKS } from '../../utils/competitorMarks.ts'
import { defaultFilters, formatPoint, sameFilters, toMarketQuery, type CompetitorFilters } from '../../utils/competitorSearch.ts'
import { TextTabs } from '../shared/TextTabs.tsx'
import { Button } from '../ui/Button.tsx'
import { StatusBanner } from '../ui/StatusBanner.tsx'
import { CompetitorFiltersPanel } from './CompetitorFiltersPanel.tsx'
import { CompetitorResults } from './CompetitorResults.tsx'
import { ShopLocationForm } from './ShopLocationForm.tsx'

const TABS = [{ value: 'competitors', label: 'Competitors' }] as const

export interface CompetitorsViewProps {
  readonly provider: MarketDataProvider
  readonly ownKind: BusinessCategory | undefined
  readonly hideTabs?: boolean
  readonly location?: MarketPoint | null
  readonly onLocationChange?: (point: MarketPoint | null) => void
}

export function CompetitorsView({
  provider,
  ownKind,
  hideTabs = false,
  location: controlledLocation,
  onLocationChange,
}: CompetitorsViewProps) {
  const start = defaultFilters(ownKind)
  // The location and marks stay in this page's memory. They are never stored.
  const [localLocation, setLocalLocation] = useState<MarketPoint | null>(null)
  const location = controlledLocation !== undefined ? controlledLocation : localLocation
  const setLocation = onLocationChange ?? setLocalLocation
  const [isEditingLocation, setIsEditingLocation] = useState(false)
  const [filters, setFilters] = useState<CompetitorFilters>(start)
  const [applied, setApplied] = useState<CompetitorFilters>(start)
  const [marks, setMarks] = useState(NO_MARKS)
  const { state, search } = useCompetitorSearch(provider)

  const run = (center: MarketPoint, next: CompetitorFilters) => {
    setFilters(next)
    setApplied(next)
    void search(toMarketQuery(center, next))
  }

  // If location was already confirmed on Potential Buyers, search immediately.
  useEffect(() => {
    if (provider !== unconnectedProvider && location && state.status === 'idle') {
      void search(toMarketQuery(location, applied))
    }
  }, [provider, location, state.status, applied, search])

  return (
    <div className="mi-glow-panel rounded-2xl border border-outline-variant/70 bg-surface-container-low/40 p-gutter-md sm:p-gutter-lg flex flex-col gap-gutter-md sm:gap-gutter-lg">
      <header className="flex flex-col gap-gutter-md">
        {hideTabs ? null : (
          <TextTabs ariaLabel="Market Intelligence views" options={TABS} value="competitors" onChange={() => {}} />
        )}
        <div>
          <h2 className="font-headline text-headline-lg-mobile sm:text-headline-lg font-extrabold text-on-surface mi-headline-sweep">
            Potential competitors
          </h2>
          <p className="mt-gutter-xs font-body text-body-md text-on-surface-variant">{COVERAGE_NOTICE}</p>
        </div>
      </header>

      {provider === unconnectedProvider ? (
        <StatusBanner
          tone="warning"
          title={UNAVAILABLE_MESSAGES.not_connected}
          description="Competitors will appear here once a data source is connected. Nothing is needed from you."
        />
      ) : !location || isEditingLocation ? (
        <ShopLocationForm
          current={location}
          onConfirm={(point) => {
            setLocation(point)
            setIsEditingLocation(false)
            run(point, filters.categories.length ? filters : start)
          }}
          onCancel={location ? () => setIsEditingLocation(false) : undefined}
        />
      ) : (
        <>
          <section
            aria-label="Shop location"
            className="rounded-xl bg-surface-container px-gutter-md py-gutter-sm sm:px-gutter-lg flex flex-wrap items-center justify-between gap-gutter-sm"
          >
            <p className="font-body text-body-md text-on-surface">
              <span className="font-bold">Your shop:</span>{' '}
              <span className="tabular-nums">{formatPoint(location)}</span>
              <span className="block text-body-sm text-on-surface-variant">
                Not saved. It is sent through our server to public OpenStreetMap (Overpass)
                search servers to find nearby businesses.
              </span>
            </p>
            <Button variant="secondary" size="sm" onClick={() => setIsEditingLocation(true)}>
              Change location
            </Button>
          </section>
          <CompetitorFiltersPanel
            filters={filters}
            isChanged={!sameFilters(filters, applied)}
            canClear={!sameFilters(filters, start) || !sameFilters(applied, start)}
            isLoading={state.status === 'loading'}
            onChange={setFilters}
            onSearch={() => run(location, filters)}
            onClear={() => run(location, start)}
          />
          <CompetitorResults
            state={state}
            applied={applied}
            center={location}
            marks={marks}
            onMarksChange={setMarks}
            onRetry={() => run(location, applied)}
          />
        </>
      )}
    </div>
  )
}
