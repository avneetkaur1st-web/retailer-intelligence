import { CompetitorsView } from '../components/market/CompetitorsView.tsx'
import { MarketIntelligenceTabs } from '../components/market/MarketIntelligenceTabs.tsx'
import { useMarketLocation } from '../hooks/useMarketLocation.ts'
import { useBusiness } from '../hooks/useBusiness.ts'
import { marketProvider } from '../lib/marketProvider.ts'

export function CompetitorsPage() {
  const { business } = useBusiness()
  const { location, setLocation } = useMarketLocation()
  // The key clears the location, results and notes if the shop ever changes.
  return (
    <div className="flex flex-col gap-gutter-md sm:gap-gutter-lg">
      <MarketIntelligenceTabs active="competitors" />
      <CompetitorsView
        key={business?.id ?? 'none'}
        provider={marketProvider}
        ownKind={business?.businessCategory}
        hideTabs
        location={location}
        onLocationChange={setLocation}
      />
    </div>
  )
}
