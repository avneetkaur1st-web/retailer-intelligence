import { useEffect, useMemo, useRef, useState } from 'react'
import { ApprovalDetails } from '../components/approvals/ApprovalDetails.tsx'
import { APPROVAL_STATUS_LABELS } from '../components/approvals/approvalLabels.ts'
import { ApprovalRequestCard } from '../components/approvals/ApprovalRequestCard.tsx'
import { IdentityConsentModal } from '../components/approvals/IdentityConsentModal.tsx'
import { RetailerBlindPitchPanel } from '../components/approvals/RetailerBlindPitchPanel.tsx'
import { DisclosedIdentityModal } from '../components/marketplace/DisclosedIdentityModal.tsx'
import { CountTabs, EmptyPanel } from '../components/staff/StaffPageParts.tsx'
import { Button } from '../components/ui/Button.tsx'
import { Modal } from '../components/ui/Modal.tsx'
import { StatusBanner } from '../components/ui/StatusBanner.tsx'
import { buildRetailerPitchIdentity } from '../context/marketplaceStore.ts'
import { useBusiness } from '../hooks/useBusiness.ts'
import { useMediaQuery } from '../hooks/useMediaQuery.ts'
import { supabase } from '../lib/supabase.ts'
import {
  asMarketplaceClient,
  decidePitchInterest,
  fetchRetailerBlindPitch,
  fetchRetailerIncomingRequests,
} from '../services/marketplaceService.ts'
import type {
  InterestStatusFilter,
  PersistentInterestRequest,
  RetailerBlindPitch,
} from '../types/marketplace.ts'
import { formatInr } from '../utils/formatCurrency.ts'
import { countByStatus } from '../utils/marketplaceDisplay.ts'

export function OwnerApprovalsPage() {
  const { business } = useBusiness()
  const businessId = business?.id ?? null

  const resolvedIdentity = useMemo(
    () => buildRetailerPitchIdentity(business),
    [business],
  )

  const [pitch, setPitch] = useState<RetailerBlindPitch | null>(null)
  const [isPitchLoading, setIsPitchLoading] = useState(Boolean(businessId))
  const [pitchError, setPitchError] = useState<string | null>(null)
  const [pitchReloadTick, setPitchReloadTick] = useState(0)

  const [requests, setRequests] = useState<readonly PersistentInterestRequest[]>(
    [],
  )
  const [isRequestsLoading, setIsRequestsLoading] = useState(Boolean(businessId))
  const [requestsError, setRequestsError] = useState<string | null>(null)
  const [requestsReloadTick, setRequestsReloadTick] = useState(0)

  const [statusFilter, setStatusFilter] = useState<InterestStatusFilter>('all')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [isDetailsOpen, setIsDetailsOpen] = useState(false)
  const isWide = useMediaQuery('(min-width: 1280px)')

  const [consentTargetRequest, setConsentTargetRequest] =
    useState<PersistentInterestRequest | null>(null)
  const [consentModalError, setConsentModalError] = useState<string | null>(
    null,
  )
  const [disclosureTargetRequest, setDisclosureTargetRequest] =
    useState<PersistentInterestRequest | null>(null)
  const [isDeciding, setIsDeciding] = useState(false)
  const [actionFeedback, setActionFeedback] = useState<{
    tone: 'success' | 'info' | 'warning'
    title: string
    text: string
  } | null>(null)

  // Preserves the same decision idempotency key per (requestId, decision) across retries.
  const decisionKeysRef = useRef<Map<string, string>>(new Map())

  const getDecisionKey = (
    requestId: string,
    decision: 'approved_disclosure' | 'rejected',
  ): string => {
    const cacheKey = `${requestId}:${decision}`
    const existing = decisionKeysRef.current.get(cacheKey)
    if (existing) return existing
    const fresh = crypto.randomUUID()
    decisionKeysRef.current.set(cacheKey, fresh)
    return fresh
  }

  const clearDecisionKey = (
    requestId: string,
    decision: 'approved_disclosure' | 'rejected',
  ) => {
    decisionKeysRef.current.delete(`${requestId}:${decision}`)
  }

  const triggerPitchReload = () => {
    if (!businessId) return
    setIsPitchLoading(true)
    setPitchError(null)
    setPitchReloadTick((t) => t + 1)
  }

  const triggerRequestsReload = () => {
    if (!businessId) return
    setIsRequestsLoading(true)
    setRequestsError(null)
    setRequestsReloadTick((t) => t + 1)
  }

  useEffect(() => {
    if (!businessId) return
    let cancelled = false
    void fetchRetailerBlindPitch(
      asMarketplaceClient(supabase),
      businessId,
    ).then((result) => {
      if (cancelled) return
      if (result.ok) {
        setPitch(result.value)
        setPitchError(null)
      } else {
        setPitchError(result.error.message)
      }
      setIsPitchLoading(false)
    })
    return () => {
      cancelled = true
    }
  }, [businessId, pitchReloadTick])

  useEffect(() => {
    if (!businessId) return
    let cancelled = false
    void fetchRetailerIncomingRequests(
      asMarketplaceClient(supabase),
      businessId,
    ).then((result) => {
      if (cancelled) return
      if (result.ok) {
        setRequests(result.value)
        setRequestsError(null)
      } else {
        setRequestsError(result.error.message)
      }
      setIsRequestsLoading(false)
    })
    return () => {
      cancelled = true
    }
  }, [businessId, requestsReloadTick])

  const kpiStats = useMemo(() => {
    let pendingCount = 0
    let totalCapitalProposedInr = 0
    const approvedInvestorIds = new Set<string>()
    const nonRejectedInvestorIds = new Set<string>()

    for (const req of requests) {
      if (req.status === 'pending') {
        pendingCount += 1
        totalCapitalProposedInr += req.proposedAmountInr
        nonRejectedInvestorIds.add(req.investorUserId)
      } else if (req.status === 'approved_disclosure') {
        approvedInvestorIds.add(req.investorUserId)
        nonRejectedInvestorIds.add(req.investorUserId)
        totalCapitalProposedInr += req.proposedAmountInr
      }
    }

    return {
      pendingCount,
      approvedInvestorsCount: approvedInvestorIds.size,
      nonRejectedInvestorsCount: nonRejectedInvestorIds.size,
      totalCapitalProposedInr,
    }
  }, [requests])

  const filteredRequests = useMemo(
    () =>
      statusFilter === 'all'
        ? requests
        : requests.filter((req) => req.status === statusFilter),
    [requests, statusFilter],
  )

  const selected = filteredRequests.find((r) => r.id === selectedId) ?? null
  const shown = isWide ? (selected ?? filteredRequests[0] ?? null) : null

  const applyUpdatedRequest = (updated: PersistentInterestRequest) => {
    setRequests((prev) =>
      prev.map((item) => (item.id === updated.id ? updated : item)),
    )
  }

  const handleReject = async (request: PersistentInterestRequest) => {
    setIsDeciding(true)
    setActionFeedback(null)
    const idempotencyKey = getDecisionKey(request.id, 'rejected')
    const result = await decidePitchInterest(asMarketplaceClient(supabase), {
      idempotencyKey,
      requestId: request.id,
      decision: 'rejected',
      consentAccepted: false,
    })
    setIsDeciding(false)

    if (!result.ok) {
      if (result.error.kind !== 'unconfirmed') {
        clearDecisionKey(request.id, 'rejected')
      }
      setActionFeedback({
        tone: 'warning',
        title: 'Could not decline request',
        text: result.error.message,
      })
      if (result.error.kind === 'state_conflict') {
        triggerRequestsReload()
      }
      return
    }

    clearDecisionKey(request.id, 'rejected')
    applyUpdatedRequest(result.value)
    setIsDetailsOpen(false)
    setActionFeedback({
      tone: 'info',
      title: 'Request declined',
      text: `Declined ${request.investorFirm}'s request. Your store identity remains confidential.`,
    })
  }

  const handleConfirmConsent = async (request: PersistentInterestRequest) => {
    setIsDeciding(true)
    setConsentModalError(null)
    setActionFeedback(null)
    const idempotencyKey = getDecisionKey(request.id, 'approved_disclosure')
    const result = await decidePitchInterest(asMarketplaceClient(supabase), {
      idempotencyKey,
      requestId: request.id,
      decision: 'approved_disclosure',
      consentAccepted: true,
    })
    setIsDeciding(false)

    if (!result.ok) {
      if (result.error.kind !== 'unconfirmed') {
        clearDecisionKey(request.id, 'approved_disclosure')
      }
      setConsentModalError(result.error.message)
      if (result.error.kind === 'state_conflict') {
        triggerRequestsReload()
      }
      return
    }

    clearDecisionKey(request.id, 'approved_disclosure')
    applyUpdatedRequest(result.value)
    setConsentTargetRequest(null)
    setConsentModalError(null)
    setActionFeedback({
      tone: 'success',
      title: 'Disclosure consent recorded',
      text: `Approved ${request.investorFirm} and recorded your explicit consent. They can now view your verified business identity.`,
    })
  }

  const detailActions = {
    isDeciding,
    onReject: (request: PersistentInterestRequest) => {
      void handleReject(request)
    },
    onRequestConsent: (request: PersistentInterestRequest) => {
      setIsDetailsOpen(false)
      setConsentModalError(null)
      setConsentTargetRequest(request)
    },
    onViewDisclosure: (request: PersistentInterestRequest) => {
      setIsDetailsOpen(false)
      setDisclosureTargetRequest(request)
    },
  }

  const openDetails = (request: PersistentInterestRequest) => {
    setSelectedId(request.id)
    if (!isWide) setIsDetailsOpen(true)
  }

  return (
    <div className="flex flex-col gap-gutter-lg min-w-0">
      <header className="flex flex-col gap-gutter-xs">
        <h2 className="font-headline text-headline-lg-mobile sm:text-headline-lg text-on-surface">
          Investor requests
        </h2>
        <p className="max-w-2xl font-body text-body-md text-on-surface-variant">
          Manage your anonymized blind pitch and review incoming investor
          interest. Your shop name, owner details, and contacts stay hidden
          until you explicitly approve disclosure.
        </p>
      </header>

      {business ? (
        <RetailerBlindPitchPanel
          business={business}
          pitch={pitch}
          isLoading={isPitchLoading}
          loadError={pitchError}
          onRetryLoad={triggerPitchReload}
          onPitchUpdated={setPitch}
        />
      ) : null}

      <section
        aria-label="Approval summary metrics"
        className="grid grid-cols-1 md:grid-cols-3 gap-gutter-md"
      >
        <div className="rounded-xl bg-surface-container border border-outline-variant p-gutter-md flex flex-col gap-gutter-xs">
          <span className="font-label text-label-sm text-on-surface-variant">
            Pending requests
          </span>
          <span className="font-headline text-headline-md text-on-surface tabular-nums">
            {kpiStats.pendingCount}
          </span>
          <span className="font-body text-body-sm text-on-surface-variant">
            Awaiting your review
          </span>
        </div>
        <div className="rounded-xl bg-surface-container border border-outline-variant p-gutter-md flex flex-col gap-gutter-xs">
          <span className="font-label text-label-sm text-on-surface-variant">
            Approved disclosures
          </span>
          <span className="font-headline text-headline-md text-on-surface tabular-nums">
            {kpiStats.approvedInvestorsCount}
          </span>
          <span className="font-body text-body-sm text-on-surface-variant">
            Investors with recorded consent
          </span>
        </div>
        <div className="rounded-xl bg-surface-container border border-outline-variant p-gutter-md flex flex-col gap-gutter-xs">
          <span className="font-label text-label-sm text-on-surface-variant">
            Active proposed capital
          </span>
          <span className="font-headline text-headline-md text-on-surface tabular-nums">
            {formatInr(kpiStats.totalCapitalProposedInr)}
          </span>
          <span className="font-body text-body-sm text-on-surface-variant">
            Across {kpiStats.nonRejectedInvestorsCount} active investor
            {kpiStats.nonRejectedInvestorsCount === 1 ? '' : 's'}
          </span>
        </div>
      </section>

      {actionFeedback ? (
        <StatusBanner
          tone={actionFeedback.tone}
          title={actionFeedback.title}
          description={actionFeedback.text}
        />
      ) : null}

      {requestsError ? (
        <div className="rounded-xl bg-surface-container border border-outline-variant p-gutter-md flex flex-wrap items-center justify-between gap-gutter-sm">
          <p role="alert" className="font-body text-body-md text-error">
            {requestsError}
          </p>
          <Button variant="secondary" size="sm" onClick={triggerRequestsReload}>
            Retry
          </Button>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
        <CountTabs<InterestStatusFilter>
          ariaLabel="Filter investor interest requests by status"
          options={countByStatus(requests, APPROVAL_STATUS_LABELS)}
          value={statusFilter}
          onChange={setStatusFilter}
        />
        <Button
          variant="secondary"
          size="sm"
          disabled={isRequestsLoading}
          onClick={triggerRequestsReload}
        >
          {isRequestsLoading ? 'Refreshing…' : 'Refresh'}
        </Button>
      </div>

      {isRequestsLoading ? (
        <p className="font-body text-body-md text-on-surface-variant">
          Loading incoming investor requests…
        </p>
      ) : filteredRequests.length === 0 ? (
        <EmptyPanel title="No requests in this status">
          <p>
            {statusFilter !== 'all'
              ? 'Show every request again to review pending or completed decisions.'
              : pitch?.isPublished
                ? 'No investors have expressed interest in your published pitch yet.'
                : 'Publish your anonymized blind pitch above so verified investors can discover your shop and submit interest.'}
          </p>
          {statusFilter !== 'all' ? (
            <Button
              variant="secondary"
              onClick={() => setStatusFilter('all')}
            >
              Show all requests
            </Button>
          ) : null}
        </EmptyPanel>
      ) : (
        <section
          aria-label="Incoming investor interest requests"
          className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_28rem] gap-gutter-lg items-start"
        >
          <div className="min-w-0 flex flex-col gap-gutter-md">
            {filteredRequests.map((request) => (
              <ApprovalRequestCard
                key={request.id}
                request={request}
                isSelected={shown?.id === request.id}
                onOpen={openDetails}
              />
            ))}
          </div>

          {shown ? (
            <aside
              aria-label="Selected request details"
              className="hidden xl:block sticky top-gutter-lg"
            >
              <ApprovalDetails
                request={shown}
                pitch={pitch}
                {...detailActions}
              />
            </aside>
          ) : null}
        </section>
      )}

      {selected ? (
        <Modal
          isOpen={isDetailsOpen && !isWide}
          onClose={() => setIsDetailsOpen(false)}
          eyebrow={`Pitch ${selected.pitchCode}`}
          title={selected.investorFirm}
          subtitle={`${selected.investorName} · ${formatInr(selected.proposedAmountInr)}`}
          size="md"
          closeLabel="Close request details"
        >
          <ApprovalDetails
            request={selected}
            pitch={pitch}
            {...detailActions}
          />
        </Modal>
      ) : null}

      <IdentityConsentModal
        request={consentTargetRequest}
        retailerIdentity={resolvedIdentity}
        isSubmitting={isDeciding}
        errorMessage={consentModalError}
        onClose={() => {
          if (!isDeciding) {
            setConsentTargetRequest(null)
            setConsentModalError(null)
          }
        }}
        onConfirmConsent={(req) => void handleConfirmConsent(req)}
      />

      <DisclosedIdentityModal
        request={disclosureTargetRequest}
        viewerRole="retailer"
        onClose={() => setDisclosureTargetRequest(null)}
      />
    </div>
  )
}
