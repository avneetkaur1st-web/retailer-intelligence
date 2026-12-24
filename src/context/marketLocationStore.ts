import { createContext } from 'react'
import type { MarketPoint } from '../marketIntelligence/types.ts'

export interface MarketLocationContextValue {
  readonly location: MarketPoint | null
  readonly setLocation: (point: MarketPoint | null) => void
}

export const MarketLocationContext = createContext<MarketLocationContextValue | null>(null)
