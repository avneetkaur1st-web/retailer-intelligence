import { useMemo, useState } from 'react'
import { ApprovalDetails } from '../components/approvals/ApprovalDetails.tsx'
import { APPROVAL_STATUS_LABELS } from '../components/approvals/approvalLabels.ts'
import { ApprovalRequestCard } from '../components/approvals/ApprovalRequestCard.tsx'
import { IdentityConsentModal } from '../components/approvals/IdentityConsentModal.tsx'
import { SimulatedDisclosureModal } from '../components/marketplace/SimulatedDisclosureModal.tsx'
import { CountTabs, EmptyPanel } from '../components/staff/StaffPageParts.tsx'
import { Button } from '../components/ui/Button.tsx'
import { Modal } from '../components/ui/Modal.tsx'
import { StatusBanner } from '../components/ui/StatusBanner.tsx'
import { buildRetailerPitchIdentity } from '../context/marketplaceStore.ts'
import { useBusiness } from '../hooks/useBusiness.ts'
import { useDemoMarketplace } from '../hooks/useDemoMarketplace.ts'
import { useMediaQuery } from '../hooks/useMediaQuery.ts'
import type {
  InterestStatusFilter,
  InvestorInterestRequest,
} from '../types/marketplace.ts'
import { formatInr } from '../utils/formatCurrency.ts'
import { countByStatus } from '../utils/marketplaceDisplay.ts'

export function OwnerApprovalsPage() {
  const { business } = useBusiness()
  const {
    currentRetailerPitchId,
    currentRetailerIdentity,
    retailerIncomingRequests: contextIncomingRequests,
    approveRequestWithConsent,
    rejectRequest,
  } = useDemoMarketplace()

  const resolvedIdentity = useMemo(
    () => currentRetailerIdentity ?? buildRetailerPitchIdentity(business),
    [currentRetailerIdentity, business],
  )
  const resolvedPitchId = currentRetailerPitchId || resolvedIdentity?.pitchId || ''
  const retailerIncomingRequests = useMemo(
    () =>
      resolvedPitchId
        ? contextIncomingRequests.filter((req) => req.targetPitchId === resolvedPitchId)
        : [],
    [contextIncomingRequests, resolvedPitchId],
  )

  const [statusFilter, setStatusFilter] = useState<InterestStatusFilter>('all')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [isDetailsOpen, setIsDetailsOpen] = useState(false)
  const isWide = useMediaQuery('(min-width: 1280px)')
  const [consentTargetRequest, setConsentTargetRequest] =
    useState<InvestorInterestRequest | null>(null)
  const [disclosureTargetRequest, setDisclosureTargetRequest] =
    useState<InvestorInterestRequest | null>(null)
  const [actionFeedback, setActionFeedback] = useState<{
    tone: 'success' | 'info'
    text: string
  } | null>(null)

  const kpiStats = useMemo(() => {
    let pendingCount = 0
    let totalCapitalProposedInr = 0
    const approvedInvestorIds = new Set<string>()
    const nonRejectedInvestorIds = new Set<string>()

    for (const req of retailerIncomingRequests) {
      if (req.status === 'pending') {
        pendingCount += 1
        totalCapitalProposedInr += req.proposedAmountInr
        nonRejectedInvestorIds.add(req.investorAccountId)
      } else if (req.status === 'approved_disclosure') {
        approvedInvestorIds.add(req.investorAccountId)
        nonRejectedInvestorIds.add(req.investorAccountId)
        totalCapitalProposedInr += req.proposedAmountInr
      }
      // Explicitly exclude rejected requests from Total Capital Proposed and distinct investor counts
    }

    return {
      pendingCount,
      approvedInvestorsCount: approvedInvestorIds.size,
      nonRejectedInvestorsCount: nonRejectedInvestorIds.size,
      totalCapitalProposedInr,
    }
  }, [retailerIncomingRequests])

  const filteredRequests = useMemo(
    () =>
      statusFilter === 'all'
        ? retailerIncomingRequests
        : retailerIncomingRequests.filter((req) => req.status === statusFilter),
    [retailerIncomingRequests, statusFilter],
  )

  const selected = filteredRequests.find((r) => r.id === selectedId) ?? null
  // Beside the list there is always one open; in a dialog only after a click.
  const shown = isWide ? (selected ?? filteredRequests[0] ?? null) : null

  const handleReject = (request: InvestorInterestRequest) => {
    setIsDetailsOpen(false)
    rejectRequest(request.id)
    setActionFeedback({
      tone: 'info',
      text: `Declined ${request.id} (${request.investorFirm}) in local demo state. Store identity remains confidential.`,
    })
  }

  const handleConfirmConsent = (request: InvestorInterestRequest) => {
    approveRequestWithConsent(request.id)
    setConsentTargetRequest(null)
    setActionFeedback({
      tone: 'success',
      text: `Recorded simulated owner consent for ${request.id} (${request.investorFirm}). No legally binding NDA or real communication was sent.`,
    })
  }

  const detailActions = {
    onReject: handleReject,
    onRequestConsent: (request: InvestorInterestRequest) => {
      setIsDetailsOpen(false)
      setConsentTargetRequest(request)
    },
    onViewDisclosure: (request: InvestorInterestRequest) => {
      setIsDetailsOpen(false)
      setDisclosureTargetRequest(request)
    },
  }

  const consentGateNotice = resolvedIdentity
    ? `Owner Consent Gate (Profile #${resolvedPitchId} • ${resolvedIdentity.storeName}) — Shows only incoming requests targeting your store profile. Granting consent updates local browser state only and does NOT create a legally binding NDA.`
    : 'Owner Consent Gate — No active business profile selected. Only requests targeting your authenticated business profile appear here.'

  return (
    <div className="flex flex-col gap-gutter-lg min-w-0">
      <header>
        <h2 className="font-headline text-headline-sm text-on-surface">Nobody sees the shop’s name until you say yes</h2>
        <p className="font-body text-body-md text-on-surface-variant">
          {resolvedIdentity
            ? `Requests for ${resolvedIdentity.storeName} (profile #${resolvedPitchId})`
            : 'No active store profile selected'}
        </p>
      </header>

      <StatusBanner tone="privacy" title="Owner consent gate" description={consentGateNotice} />

      {actionFeedback ? (
        <StatusBanner
          tone={actionFeedback.tone}
          announce
          description={actionFeedback.text}
        />
      ) : null}

      <section
        aria-label="Owner approval summary"
        className="min-w-0 rounded-xl bg-surface-container p-gutter-md sm:p-gutter-lg flex flex-wrap items-center justify-between gap-gutter-md"
      >
        <div>
          <p className="font-title text-title-md text-on-surface">Total capital proposed</p>
          <p className="font-headline text-headline-lg-mobile sm:text-headline-lg tabular-nums text-on-surface">{formatInr(kpiStats.totalCapitalProposedInr)}</p>
        </div>
        <p className="min-w-0 flex-1 basis-64 max-w-xl font-body text-body-md text-on-surface-variant">
          From {kpiStats.nonRejectedInvestorsCount} {kpiStats.nonRejectedInvestorsCount === 1 ? 'investor' : 'investors'}: {kpiStats.pendingCount} waiting for you, {kpiStats.approvedInvestorsCount} approved. Declined requests are not counted.
        </p>
      </section>

      <CountTabs<InterestStatusFilter>
        ariaLabel="Filter incoming requests by approval status"
        options={countByStatus(retailerIncomingRequests, APPROVAL_STATUS_LABELS)}
        value={statusFilter}
        onChange={setStatusFilter}
      />

      {filteredRequests.length === 0 ? (
        <EmptyPanel title="No investor requests in this status">
          <p>
            {resolvedPitchId
              ? `Switch back to all requests for profile #${resolvedPitchId}.`
              : 'No active store profile selected.'}
          </p>
          <Button onClick={() => setStatusFilter('all')}>Show all requests</Button>
        </EmptyPanel>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-start gap-gutter-md">
          <section aria-label="Incoming investor interest requests" className="min-w-0 flex flex-col gap-gutter-sm">
            {filteredRequests.map((request) => (
              <ApprovalRequestCard
                key={request.id}
                request={request}
                isSelected={request.id === shown?.id}
                onOpen={(item) => {
                  setSelectedId(item.id)
                  setIsDetailsOpen(true)
                }}
              />
            ))}
          </section>
          {shown ? (
            <aside aria-label="Selected request" className="min-w-0 sticky top-20">
              <ApprovalDetails request={shown} {...detailActions} />
            </aside>
          ) : null}
        </div>
      )}

      {!isWide && isDetailsOpen && selected ? (
        <Modal
          isOpen
          onClose={() => setIsDetailsOpen(false)}
          title="Investor request"
          size="lg"
          borderTone="default"
          closeLabel="Close investor request"
        >
          <ApprovalDetails request={selected} {...detailActions} />
        </Modal>
      ) : null}

      <IdentityConsentModal
        request={consentTargetRequest}
        retailerIdentity={resolvedIdentity}
        onClose={() => setConsentTargetRequest(null)}
        onConfirmConsent={handleConfirmConsent}
      />

      <SimulatedDisclosureModal
        request={disclosureTargetRequest}
        viewerRole="retailer"
        retailerIdentity={resolvedIdentity}
        onClose={() => setDisclosureTargetRequest(null)}
      />
    </div>
  )
}
