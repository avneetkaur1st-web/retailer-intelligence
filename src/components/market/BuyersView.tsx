import { useEffect, useState } from 'react'
import { useCompetitorSearch } from '../../hooks/useCompetitorSearch.ts'
import { COVERAGE_NOTICE, UNAVAILABLE_MESSAGES } from '../../marketIntelligence/messages.ts'
import { unconnectedProvider } from '../../marketIntelligence/provider.ts'
import type { MarketDataProvider, MarketPoint } from '../../marketIntelligence/types.ts'
import type { BusinessCategory } from '../../types/business.ts'
import { NO_SAVED_BUYERS } from '../../utils/buyerSaved.ts'
import { BUYER_MATCH_DISCLAIMER, defaultBuyerFilters, type BuyerFilters } from '../../utils/buyerSearch.ts'
import { formatPoint, sameFilters, toMarketQuery } from '../../utils/competitorSearch.ts'
import { Button } from '../ui/Button.tsx'
import { StatusBanner } from '../ui/StatusBanner.tsx'
import { BuyerFiltersPanel } from './BuyerFiltersPanel.tsx'
import { BuyerResults } from './BuyerResults.tsx'
import { MarketIntelligenceTabs } from './MarketIntelligenceTabs.tsx'
import { ShopLocationForm } from './ShopLocationForm.tsx'

export interface BuyersViewProps {
  readonly provider: MarketDataProvider
  readonly ownKind: BusinessCategory | undefined
  readonly hideTabs?: boolean
  readonly location?: MarketPoint | null
  readonly onLocationChange?: (point: MarketPoint | null) => void
}

export function BuyersView({
  provider,
  ownKind,
  hideTabs = false,
  location: controlledLocation,
  onLocationChange,
}: BuyersViewProps) {
  const start = defaultBuyerFilters(ownKind)
  const [localLocation, setLocalLocation] = useState<MarketPoint | null>(null)
  const location = controlledLocation !== undefined ? controlledLocation : localLocation
  const setLocation = onLocationChange ?? setLocalLocation

  const [isEditingLocation, setIsEditingLocation] = useState(false)
  const [filters, setFilters] = useState<BuyerFilters>(start)
  const [applied, setApplied] = useState<BuyerFilters>(start)
  const [savedBuyers, setSavedBuyers] = useState(NO_SAVED_BUYERS)
  const { state, search } = useCompetitorSearch(provider)

  const run = (center: MarketPoint, next: BuyerFilters) => {
    setFilters(next)
    setApplied(next)
    void search(toMarketQuery(center, next))
  }

  // If location was already confirmed on the Competitors tab, search immediately.
  useEffect(() => {
    if (provider !== unconnectedProvider && location && state.status === 'idle') {
      void search(toMarketQuery(location, applied))
    }
  }, [provider, location, state.status, applied, search])

  return (
    <div className="mi-glow-panel rounded-2xl border border-outline-variant/70 bg-surface-container-low/40 p-gutter-md sm:p-gutter-lg flex flex-col gap-gutter-md sm:gap-gutter-lg">
      <header className="flex flex-col gap-gutter-md">
        {hideTabs ? null : <MarketIntelligenceTabs active="buyers" />}
        <div>
          <h2 className="font-headline text-headline-lg-mobile sm:text-headline-lg font-extrabold text-on-surface mi-headline-sweep">
            Potential buyers
          </h2>
          <p className="mt-gutter-xs font-body text-body-md text-on-surface-variant">{BUYER_MATCH_DISCLAIMER}</p>
          <p className="mt-gutter-xs font-body text-body-sm text-on-surface-variant">{COVERAGE_NOTICE}</p>
        </div>
      </header>

      {provider === unconnectedProvider ? (
        <StatusBanner
          tone="warning"
          title={UNAVAILABLE_MESSAGES.not_connected}
          description="Potential buyers will appear here once a data source is connected. Nothing is needed from you."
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
          <BuyerFiltersPanel
            filters={filters}
            isChanged={!sameFilters(filters, applied)}
            canClear={!sameFilters(filters, start) || !sameFilters(applied, start)}
            isLoading={state.status === 'loading'}
            onChange={setFilters}
            onSearch={() => run(location, filters)}
            onClear={() => run(location, start)}
          />
          <BuyerResults
            state={state}
            applied={applied}
            center={location}
            ownKind={ownKind}
            savedBuyers={savedBuyers}
            onSavedBuyersChange={setSavedBuyers}
            onRetry={() => run(location, applied)}
          />
        </>
      )}
    </div>
  )
}
