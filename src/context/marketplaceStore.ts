import { createContext } from 'react'
import type { BusinessRecord } from '../types/business.ts'
import type {
  AnonymizedPitchProfile,
  InvestorAccountProfile,
  InvestorInterestRequest,
} from '../types/marketplace.ts'

export function deriveRetailerPitchId(businessId: string): string {
  return `RI-${businessId.replace(/-/g, '').slice(0, 8).toUpperCase()}`
}

export function buildRetailerPitchIdentity(
  business: BusinessRecord | null,
): RetailerPitchIdentity | null {
  if (!business) return null
  const cityState = [business.city, business.state].filter(Boolean).join(', ')
  const ownerAndCity = [business.ownerName, cityState].filter(Boolean).join(' • ')
  return {
    pitchId: deriveRetailerPitchId(business.id),
    businessId: business.id,
    storeName: business.storeName,
    legalName: business.legalName || business.storeName,
    ownerAndCity,
  }
}

export interface ExpressInterestInput {
  pitch: AnonymizedPitchProfile
  proposedAmountInr: number
  thesis: string
}

export interface RetailerPitchIdentity {
  readonly pitchId: string
  readonly businessId: string
  readonly storeName: string
  readonly legalName: string
  readonly ownerAndCity: string
}

export interface DemoMarketplaceContextValue {
  currentInvestor: InvestorAccountProfile
  currentRetailerPitchId: string
  currentRetailerIdentity: RetailerPitchIdentity | null
  /** Strictly filtered to interests submitted by the current demo investor account. */
  investorSubmittedInterests: readonly InvestorInterestRequest[]
  /** Strictly filtered to requests targeting the active authenticated retailer's pitch. */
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
