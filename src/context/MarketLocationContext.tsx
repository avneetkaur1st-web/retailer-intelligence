import { useCallback, useState, type ReactNode } from 'react'
import { useBusiness } from '../hooks/useBusiness.ts'
import type { MarketPoint } from '../marketIntelligence/types.ts'
import { MarketLocationContext } from './marketLocationStore.ts'

function MarketLocationState({
  savedLocation,
  children,
}: {
  readonly savedLocation: MarketPoint | null
  readonly children: ReactNode
}) {
  const [overrideLocation, setOverrideLocation] = useState<MarketPoint | null | undefined>(undefined)
  const location = overrideLocation !== undefined ? overrideLocation : savedLocation
  const setLocation = useCallback((point: MarketPoint | null) => {
    setOverrideLocation(point)
  }, [])

  return (
    <MarketLocationContext.Provider value={{ location, setLocation }}>
      {children}
    </MarketLocationContext.Provider>
  )
}

/** Shares the retailer's saved shop coordinates (or session override) across Market Intelligence tabs. */
export function MarketLocationProvider({ children }: { readonly children: ReactNode }) {
  const { business } = useBusiness()
  const savedLocation: MarketPoint | null =
    business?.latitude != null && business?.longitude != null
      ? { lat: business.latitude, lon: business.longitude }
      : null
  return (
    <MarketLocationState key={business?.id ?? 'none'} savedLocation={savedLocation}>
      {children}
    </MarketLocationState>
  )
}
