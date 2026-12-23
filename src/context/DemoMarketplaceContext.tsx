import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import {
  CURRENT_DEMO_INVESTOR,
  CURRENT_DEMO_RETAILER_PITCH_ID,
  INITIAL_INVESTOR_REQUESTS,
} from '../data/marketplaceData.ts'
import { useAuth } from '../hooks/useAuth.ts'
import type { UserRole } from '../types/auth.ts'
import type { InvestorInterestRequest } from '../types/marketplace.ts'
import { getShortDateLabel } from '../utils/dateLabels.ts'
import { formatInr } from '../utils/formatCurrency.ts'
import {
  DemoMarketplaceContext,
  type DemoMarketplaceContextValue,
  type ExpressInterestInput,
} from './marketplaceStore.ts'

const EMPTY_REQUESTS: readonly InvestorInterestRequest[] = []

const NOOP_BLOCKED_REQUEST: InvestorInterestRequest = {
  id: 'REQ-BLOCKED',
  targetPitchId: '',
  targetPitchTitle: '',
  investorAccountId: '',
  investorName: '',
  investorRole: '',
  investorFirm: '',
  investorCity: '',
  proposedAmountInr: 0,
  proposedTermsSummary: '',
  thesis: '',
  submittedAtLabel: '',
  status: 'rejected',
}

const UNAUTHENTICATED_MARKETPLACE_CONTEXT: DemoMarketplaceContextValue = {
  currentInvestor: CURRENT_DEMO_INVESTOR,
  currentRetailerPitchId: CURRENT_DEMO_RETAILER_PITCH_ID,
  investorSubmittedInterests: EMPTY_REQUESTS,
  retailerIncomingRequests: EMPTY_REQUESTS,
  getInterestForPitchByCurrentInvestor: () => undefined,
  expressInterest: () => NOOP_BLOCKED_REQUEST,
  approveRequestWithConsent: () => {},
  rejectRequest: () => {},
}

function formatSubmissionTimestamp(): string {
  const time = new Date().toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  })
  return `${getShortDateLabel()} • ${time} (Demo)`
}

interface DemoMarketplaceSessionScopeProps {
  role: UserRole
  children: ReactNode
}

function DemoMarketplaceSessionScope({
  role,
  children,
}: DemoMarketplaceSessionScopeProps) {
  const [requests, setRequests] = useState<readonly InvestorInterestRequest[]>(
    () => [...INITIAL_INVESTOR_REQUESTS],
  )
  const isMountedRef = useRef(true)

  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
    }
  }, [])

  const investorSubmittedInterests = useMemo(
    () =>
      role === 'investor'
        ? requests.filter(
            (req) => req.investorAccountId === CURRENT_DEMO_INVESTOR.id,
          )
        : EMPTY_REQUESTS,
    [requests, role],
  )

  const retailerIncomingRequests = useMemo(
    () =>
      role === 'retailer'
        ? requests.filter(
            (req) => req.targetPitchId === CURRENT_DEMO_RETAILER_PITCH_ID,
          )
        : EMPTY_REQUESTS,
    [requests, role],
  )

  const getInterestForPitchByCurrentInvestor = useCallback(
    (pitchId: string) => {
      if (role !== 'investor') {
        return undefined
      }
      return requests.find(
        (req) =>
          req.investorAccountId === CURRENT_DEMO_INVESTOR.id &&
          req.targetPitchId === pitchId,
      )
    },
    [requests, role],
  )

  const expressInterest = useCallback(
    ({ pitch, proposedAmountInr, thesis }: ExpressInterestInput) => {
      if (!isMountedRef.current || role !== 'investor') {
        return NOOP_BLOCKED_REQUEST
      }

      const existing = requests.find(
        (req) =>
          req.investorAccountId === CURRENT_DEMO_INVESTOR.id &&
          req.targetPitchId === pitch.id,
      )
      if (existing) {
        return existing
      }

      const nextSequence = 103 + Math.max(0, requests.length - 3)
      const created: InvestorInterestRequest = {
        id: `REQ-${nextSequence}`,
        targetPitchId: pitch.id,
        targetPitchTitle: pitch.sectorTitle,
        investorAccountId: CURRENT_DEMO_INVESTOR.id,
        investorName: CURRENT_DEMO_INVESTOR.contactName,
        investorRole: CURRENT_DEMO_INVESTOR.contactRole,
        investorFirm: CURRENT_DEMO_INVESTOR.firmName,
        investorCity: CURRENT_DEMO_INVESTOR.city,
        proposedAmountInr,
        proposedTermsSummary: `${formatInr(proposedAmountInr)} • ${pitch.raiseStructureLabel}`,
        thesis: thesis.trim(),
        submittedAtLabel: formatSubmissionTimestamp(),
        status: 'pending',
      }

      setRequests((prev) =>
        isMountedRef.current ? [created, ...prev] : prev,
      )
      return created
    },
    [requests, role],
  )

  const approveRequestWithConsent = useCallback(
    (requestId: string) => {
      if (!isMountedRef.current || role !== 'retailer') {
        return
      }
      setRequests((prev) => {
        if (!isMountedRef.current) return prev
        return prev.map((req) =>
          req.id === requestId &&
          req.targetPitchId === CURRENT_DEMO_RETAILER_PITCH_ID
            ? {
                ...req,
                status: 'approved_disclosure',
                consentRecordedDateLabel: `${getShortDateLabel()} (Demo)`,
              }
            : req,
        )
      })
    },
    [role],
  )

  const rejectRequest = useCallback(
    (requestId: string) => {
      if (!isMountedRef.current || role !== 'retailer') {
        return
      }
      setRequests((prev) => {
        if (!isMountedRef.current) return prev
        return prev.map((req) =>
          req.id === requestId &&
          req.targetPitchId === CURRENT_DEMO_RETAILER_PITCH_ID
            ? {
                ...req,
                status: 'rejected',
                consentRecordedDateLabel: undefined,
              }
            : req,
        )
      })
    },
    [role],
  )

  const value = useMemo<DemoMarketplaceContextValue>(
    () => ({
      currentInvestor: CURRENT_DEMO_INVESTOR,
      currentRetailerPitchId: CURRENT_DEMO_RETAILER_PITCH_ID,
      investorSubmittedInterests,
      retailerIncomingRequests,
      getInterestForPitchByCurrentInvestor,
      expressInterest,
      approveRequestWithConsent,
      rejectRequest,
    }),
    [
      investorSubmittedInterests,
      retailerIncomingRequests,
      getInterestForPitchByCurrentInvestor,
      expressInterest,
      approveRequestWithConsent,
      rejectRequest,
    ],
  )

  return (
    <DemoMarketplaceContext.Provider value={value}>
      {children}
    </DemoMarketplaceContext.Provider>
  )
}

export function DemoMarketplaceProvider({ children }: { children: ReactNode }) {
  const {
    user,
    profile,
    role,
    isLoading,
    isProfileLoading,
    isRecoveryMode,
    profileError,
  } = useAuth()

  const hasValidAuthenticatedSession =
    !isLoading &&
    !isProfileLoading &&
    !isRecoveryMode &&
    !profileError &&
    user !== null &&
    profile !== null &&
    role !== null &&
    profile.id === user.id

  if (!hasValidAuthenticatedSession || !user || !role) {
    return (
      <DemoMarketplaceContext.Provider
        value={UNAUTHENTICATED_MARKETPLACE_CONTEXT}
      >
        {children}
      </DemoMarketplaceContext.Provider>
    )
  }

  return (
    <DemoMarketplaceSessionScope key={`${user.id}:${role}`} role={role}>
      {children}
    </DemoMarketplaceSessionScope>
  )
}
