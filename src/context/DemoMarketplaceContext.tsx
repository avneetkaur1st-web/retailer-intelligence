import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import {
  CURRENT_DEMO_INVESTOR,
  INITIAL_INVESTOR_REQUESTS,
} from '../data/marketplaceData.ts'
import { useAuth } from '../hooks/useAuth.ts'
import { BusinessContext } from './businessStore.ts'
import type { UserRole } from '../types/auth.ts'
import type { InvestorInterestRequest } from '../types/marketplace.ts'
import { getShortDateLabel } from '../utils/dateLabels.ts'
import { formatInr } from '../utils/formatCurrency.ts'
import {
  buildRetailerPitchIdentity,
  DemoMarketplaceContext,
  type DemoMarketplaceContextValue,
  type ExpressInterestInput,
  type RetailerPitchIdentity,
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
  currentRetailerPitchId: '',
  currentRetailerIdentity: null,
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
    timeZone: 'Asia/Kolkata',
  })
  return `${getShortDateLabel()}, ${time} (Demo)`
}

interface DemoMarketplaceSessionScopeProps {
  role: UserRole
  retailerIdentity: RetailerPitchIdentity | null
  children: ReactNode
}

function DemoMarketplaceSessionScope({
  role,
  retailerIdentity,
  children,
}: DemoMarketplaceSessionScopeProps) {
  const currentRetailerPitchId = retailerIdentity?.pitchId ?? ''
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
      role === 'retailer' && currentRetailerPitchId
        ? requests.filter(
            (req) => req.targetPitchId === currentRetailerPitchId,
          )
        : EMPTY_REQUESTS,
    [requests, role, currentRetailerPitchId],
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
        proposedTermsSummary: `${formatInr(proposedAmountInr)}, ${pitch.raiseStructureLabel}`,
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
      if (!isMountedRef.current || role !== 'retailer' || !currentRetailerPitchId) {
        return
      }
      setRequests((prev) => {
        if (!isMountedRef.current) return prev
        return prev.map((req) =>
          req.id === requestId &&
          req.targetPitchId === currentRetailerPitchId
            ? {
                ...req,
                status: 'approved_disclosure',
                consentRecordedDateLabel: `${getShortDateLabel()} (Demo)`,
              }
            : req,
        )
      })
    },
    [role, currentRetailerPitchId],
  )

  const rejectRequest = useCallback(
    (requestId: string) => {
      if (!isMountedRef.current || role !== 'retailer' || !currentRetailerPitchId) {
        return
      }
      setRequests((prev) => {
        if (!isMountedRef.current) return prev
        return prev.map((req) =>
          req.id === requestId &&
          req.targetPitchId === currentRetailerPitchId
            ? {
                ...req,
                status: 'rejected',
                consentRecordedDateLabel: undefined,
              }
            : req,
        )
      })
    },
    [role, currentRetailerPitchId],
  )

  const value = useMemo<DemoMarketplaceContextValue>(
    () => ({
      currentInvestor: CURRENT_DEMO_INVESTOR,
      currentRetailerPitchId,
      currentRetailerIdentity: retailerIdentity,
      investorSubmittedInterests,
      retailerIncomingRequests,
      getInterestForPitchByCurrentInvestor,
      expressInterest,
      approveRequestWithConsent,
      rejectRequest,
    }),
    [
      currentRetailerPitchId,
      retailerIdentity,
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
  const businessCtx = useContext(BusinessContext)
  const business = businessCtx?.business ?? null

  const hasValidAuthenticatedSession =
    !isLoading &&
    !isProfileLoading &&
    !isRecoveryMode &&
    !profileError &&
    user !== null &&
    profile !== null &&
    role !== null &&
    profile.id === user.id

  const retailerIdentity = useMemo(
    () => (role === 'retailer' ? buildRetailerPitchIdentity(business) : null),
    [role, business],
  )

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
    <DemoMarketplaceSessionScope
      key={`${user.id}:${role}:${business?.id ?? 'none'}`}
      role={role}
      retailerIdentity={retailerIdentity}
    >
      {children}
    </DemoMarketplaceSessionScope>
  )
}
