import { unconnectedProvider } from '../marketIntelligence/provider.ts'
import type { MarketDataProvider } from '../marketIntelligence/types.ts'

// The one place that decides where market data comes from. No host is
// connected yet, so the app says that market data is not available.
export const marketProvider: MarketDataProvider = unconnectedProvider
