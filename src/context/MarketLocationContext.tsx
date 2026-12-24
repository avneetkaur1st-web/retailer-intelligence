import { useState, type ReactNode } from 'react'
import { useBusiness } from '../hooks/useBusiness.ts'
import type { MarketPoint } from '../marketIntelligence/types.ts'
import { MarketLocationContext } from './marketLocationStore.ts'

function MarketLocationState({ children }: { readonly children: ReactNode }) {
  const [location, setLocation] = useState<MarketPoint | null>(null)
  return (
    <MarketLocationContext.Provider value={{ location, setLocation }}>
      {children}
    </MarketLocationContext.Provider>
  )
}

/** Shares the confirmed shop location across Market Intelligence tabs in memory only. */
export function MarketLocationProvider({ children }: { readonly children: ReactNode }) {
  const { business } = useBusiness()
  return <MarketLocationState key={business?.id ?? 'none'}>{children}</MarketLocationState>
}
