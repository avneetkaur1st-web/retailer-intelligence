import { Banknote, Clock, RotateCcw, ShieldCheck } from 'lucide-react'
import { useMemo, useState } from 'react'
import { ApprovalRequestCard } from '../components/approvals/ApprovalRequestCard.tsx'
import { IdentityConsentModal } from '../components/approvals/IdentityConsentModal.tsx'
import { SimulatedDisclosureModal } from '../components/marketplace/SimulatedDisclosureModal.tsx'
import { KpiCard } from '../components/shared/KpiCard.tsx'
import { Badge } from '../components/ui/Badge.tsx'
import { Button } from '../components/ui/Button.tsx'
import { FilterPills, type FilterOption } from '../components/ui/FilterPills.tsx'
import { StatusBanner } from '../components/ui/StatusBanner.tsx'
import {
  INTEREST_STATUS_FILTER_OPTIONS,
  OWNER_APPROVALS_DEMO_NOTICE,
} from '../data/marketplaceData.ts'
import { useDemoMarketplace } from '../hooks/useDemoMarketplace.ts'
import type {
  InterestStatusFilter,
  InvestorInterestRequest,
} from '../types/marketplace.ts'
import { formatInr } from '../utils/formatCurrency.ts'

export function OwnerApprovalsPage() {
  const {
    currentRetailerPitchId,
    retailerIncomingRequests,
    approveRequestWithConsent,
    rejectRequest,
  } = useDemoMarketplace()

  const [statusFilter, setStatusFilter] = useState<InterestStatusFilter>('all')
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

  const statusOptionsWithCounts: readonly FilterOption<InterestStatusFilter>[] =
    useMemo(
      () =>
        INTEREST_STATUS_FILTER_OPTIONS.map((option) => ({
          ...option,
          count:
            option.value === 'all'
              ? retailerIncomingRequests.length
              : retailerIncomingRequests.filter(
                  (req) => req.status === option.value,
                ).length,
        })),
      [retailerIncomingRequests],
    )

  const filteredRequests = useMemo(
    () =>
      statusFilter === 'all'
        ? retailerIncomingRequests
        : retailerIncomingRequests.filter((req) => req.status === statusFilter),
    [retailerIncomingRequests, statusFilter],
  )

  const handleReject = (request: InvestorInterestRequest) => {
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

  return (
    <div className="flex flex-col gap-gutter-lg min-w-0">
      <StatusBanner
        tone="privacy"
        icon={<ShieldCheck className="w-4 h-4 text-accent" />}
        description={OWNER_APPROVALS_DEMO_NOTICE}
        badge={
          <Badge variant="accent">
            PROFILE #{currentRetailerPitchId} • Demo Only
          </Badge>
        }
      />

      {actionFeedback ? (
        <StatusBanner
          tone={actionFeedback.tone}
          announce
          description={actionFeedback.text}
        />
      ) : null}

      {/* Summary KPI Strip */}
      <section
        aria-label="Owner approval summary KPIs"
        className="flex flex-col gap-gutter-xs"
      >
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-gutter-md">
          <KpiCard
            label="Pending Owner Review"
            value={`${kpiStats.pendingCount} ${kpiStats.pendingCount === 1 ? 'Request' : 'Requests'}`}
            delta="Identity Hidden"
            deltaTone="warning"
            valueTone="warning"
            icon={<Clock className="w-4 h-4" />}
            iconTone="warning"
            density="compact"
          />
          <KpiCard
            label="Owner Consent Granted"
            value={`${kpiStats.approvedInvestorsCount} ${kpiStats.approvedInvestorsCount === 1 ? 'Investor' : 'Investors'}`}
            delta="Simulated disclosure"
            deltaTone="success"
            valueTone="success"
            icon={<ShieldCheck className="w-4 h-4" />}
            iconTone="success"
            density="compact"
          />
          <KpiCard
            label="Total Capital Proposed"
            value={formatInr(kpiStats.totalCapitalProposedInr)}
            delta={`${kpiStats.nonRejectedInvestorsCount} ${kpiStats.nonRejectedInvestorsCount === 1 ? 'investor' : 'investors'}`}
            deltaTone="accent"
            valueTone="accent"
            icon={<Banknote className="w-4 h-4" />}
            iconTone="accent"
            density="compact"
          />
        </div>
        <p className="font-label text-label-sm text-on-surface-variant">
          Total Capital Proposed and active investor counts include distinct investors with pending or owner-consented requests targeting PROFILE #{currentRetailerPitchId}, excluding rejected requests.
        </p>
      </section>

      {/* Filter Bar */}
      <section
        aria-label="Filter incoming investor requests"
        className="rounded-md bg-surface-container border border-outline-variant p-gutter-md flex flex-wrap items-center justify-between gap-gutter-md"
      >
        <FilterPills<InterestStatusFilter>
          ariaLabel="Filter incoming requests by approval status"
          options={statusOptionsWithCounts}
          value={statusFilter}
          onChange={setStatusFilter}
          inactiveSurface="low"
        />
        <span className="font-label text-label-sm text-on-surface-variant tabular-nums">
          Showing {filteredRequests.length} of {retailerIncomingRequests.length}{' '}
          requests for PROFILE #{currentRetailerPitchId}
        </span>
      </section>

      {/* Incoming Requests List or Empty State */}
      {filteredRequests.length === 0 ? (
        <section
          aria-label="No matching approval requests"
          className="rounded-md bg-surface-container border border-outline-variant p-gutter-xl flex flex-col items-center text-center gap-gutter-md"
        >
          <p className="font-title text-title-lg text-on-surface">
            No investor requests in this status
          </p>
          <p className="font-body text-body-md text-on-surface-variant max-w-md">
            Switch back to All Requests to review pending or approved inquiries for PROFILE #{currentRetailerPitchId}.
          </p>
          <Button
            variant="primary"
            size="md"
            leftIcon={<RotateCcw className="w-4 h-4" />}
            onClick={() => setStatusFilter('all')}
          >
            Show All Requests
          </Button>
        </section>
      ) : (
        <section
          aria-label="Incoming investor interest requests"
          className="flex flex-col gap-gutter-md"
        >
          {filteredRequests.map((request) => (
            <ApprovalRequestCard
              key={request.id}
              request={request}
              onReject={handleReject}
              onRequestConsent={(item) => setConsentTargetRequest(item)}
              onViewDisclosure={(item) => setDisclosureTargetRequest(item)}
            />
          ))}
        </section>
      )}

      <IdentityConsentModal
        request={consentTargetRequest}
        onClose={() => setConsentTargetRequest(null)}
        onConfirmConsent={handleConfirmConsent}
      />

      <SimulatedDisclosureModal
        request={disclosureTargetRequest}
        viewerRole="retailer"
        onClose={() => setDisclosureTargetRequest(null)}
      />
    </div>
  )
}
