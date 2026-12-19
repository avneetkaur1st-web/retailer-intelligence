import { createContext } from 'react'
import type {
  AnonymizedPitchProfile,
  InvestorAccountProfile,
  InvestorInterestRequest,
} from '../types/marketplace.ts'

export interface ExpressInterestInput {
  pitch: AnonymizedPitchProfile
  proposedAmountInr: number
  thesis: string
}

export interface DemoMarketplaceContextValue {
  currentInvestor: InvestorAccountProfile
  currentRetailerPitchId: string
  /** Strictly filtered to interests submitted by the current demo investor account. */
  investorSubmittedInterests: readonly InvestorInterestRequest[]
  /** Strictly filtered to requests targeting the current demo retailer pitch (RI-4821). */
  retailerIncomingRequests: readonly InvestorInterestRequest[]
  getInterestForPitchByCurrentInvestor: (
    pitchId: string,
  ) => InvestorInterestRequest | undefined
  expressInterest: (input: ExpressInterestInput) => InvestorInterestRequest
  approveRequestWithConsent: (requestId: string) => void
  rejectRequest: (requestId: string) => void
}

export const DemoMarketplaceContext =
  createContext<DemoMarketplaceContextValue | null>(null)
