import { BuyersView } from '../components/market/BuyersView.tsx'
import { MarketIntelligenceTabs } from '../components/market/MarketIntelligenceTabs.tsx'
import { useMarketLocation } from '../hooks/useMarketLocation.ts'
import { useBusiness } from '../hooks/useBusiness.ts'
import { marketProvider } from '../lib/marketProvider.ts'

export function BuyersPage() {
  const { business } = useBusiness()
  const { location, setLocation } = useMarketLocation()
  return (
    <div className="flex flex-col gap-gutter-md sm:gap-gutter-lg">
      <MarketIntelligenceTabs active="buyers" />
      <BuyersView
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
