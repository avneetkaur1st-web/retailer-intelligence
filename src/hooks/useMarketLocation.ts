import { useContext } from 'react'
import { MarketLocationContext, type MarketLocationContextValue } from '../context/marketLocationStore.ts'

export function useMarketLocation(): MarketLocationContextValue {
  const value = useContext(MarketLocationContext)
  if (!value) {
    throw new Error('useMarketLocation must be used within MarketLocationProvider')
  }
  return value
}
