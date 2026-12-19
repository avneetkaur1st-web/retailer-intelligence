import { useContext } from 'react'
import { DemoMarketplaceContext } from '../context/marketplaceStore.ts'
import type { DemoMarketplaceContextValue } from '../context/marketplaceStore.ts'

export function useDemoMarketplace(): DemoMarketplaceContextValue {
  const ctx = useContext(DemoMarketplaceContext)
  if (!ctx) {
    throw new Error(
      'useDemoMarketplace must be used within a DemoMarketplaceProvider',
    )
  }
  return ctx
}
