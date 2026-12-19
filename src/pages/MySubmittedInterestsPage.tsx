import {
  ArrowRight,
  Clock,
  EyeOff,
  Lock,
  RotateCcw,
  Send,
  ShieldCheck,
  XCircle,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { SimulatedDisclosureModal } from '../components/marketplace/SimulatedDisclosureModal.tsx'
import { ActionCard } from '../components/shared/ActionCard.tsx'
import { KpiCard } from '../components/shared/KpiCard.tsx'
import { Badge, type BadgeVariant } from '../components/ui/Badge.tsx'
import { Button } from '../components/ui/Button.tsx'
import { FilterPills, type FilterOption } from '../components/ui/FilterPills.tsx'
import { StatusBanner } from '../components/ui/StatusBanner.tsx'
import { getButtonClasses } from '../components/ui/buttonStyles.ts'
import {
  DEMO_RETAILER_DISCLOSED_IDENTITIES,
  INTEREST_STATUS_FILTER_OPTIONS,
  MY_INTERESTS_DEMO_NOTICE,
} from '../data/marketplaceData.ts'
import { useDemoMarketplace } from '../hooks/useDemoMarketplace.ts'
import type {
  InterestRequestStatus,
  InterestStatusFilter,
  InvestorInterestRequest,
} from '../types/marketplace.ts'
import { formatInr } from '../utils/formatCurrency.ts'

const INVESTOR_STATUS_BADGE: Record<
  InterestRequestStatus,
  { label: string; variant: BadgeVariant }
> = {
  pending: { label: 'Pending Owner Review', variant: 'warning' },
  approved_disclosure: {
    label: 'Owner Consent • Demo Disclosure',
    variant: 'success',
  },
  rejected: { label: 'Declined • Confidential', variant: 'error' },
}

export function MySubmittedInterestsPage() {
  const { currentInvestor, investorSubmittedInterests } = useDemoMarketplace()
  const [statusFilter, setStatusFilter] = useState<InterestStatusFilter>('all')
  const [selectedDisclosureRequest, setSelectedDisclosureRequest] =
    useState<InvestorInterestRequest | null>(null)

  const statusOptionsWithCounts: readonly FilterOption<InterestStatusFilter>[] =
    useMemo(
      () =>
        INTEREST_STATUS_FILTER_OPTIONS.map((option) => ({
          ...option,
          count:
            option.value === 'all'
              ? investorSubmittedInterests.length
              : investorSubmittedInterests.filter(
                  (item) => item.status === option.value,
                ).length,
        })),
      [investorSubmittedInterests],
    )

  const kpiStats = useMemo(() => {
    let pending = 0
    let approved = 0
    for (const item of investorSubmittedInterests) {
      if (item.status === 'pending') pending += 1
      if (item.status === 'approved_disclosure') approved += 1
    }
    return {
      total: investorSubmittedInterests.length,
      pending,
      approved,
    }
  }, [investorSubmittedInterests])

  const filteredInterests = useMemo(
    () =>
      statusFilter === 'all'
        ? investorSubmittedInterests
        : investorSubmittedInterests.filter(
            (item) => item.status === statusFilter,
          ),
    [investorSubmittedInterests, statusFilter],
  )

  return (
    <div className="flex flex-col gap-gutter-lg min-w-0">
      <StatusBanner
        tone="privacy"
        icon={<Lock className="w-4 h-4 text-accent" />}
        description={MY_INTERESTS_DEMO_NOTICE}
        badge={<Badge variant="accent">Investor-Only Demo View</Badge>}
      />

      {/* Summary KPIs for current investor account only */}
      <section
        aria-label="Submitted interests summary"
        className="grid grid-cols-1 sm:grid-cols-3 gap-gutter-md"
      >
        <KpiCard
          label="My Submitted Interests"
          value={String(kpiStats.total)}
          delta={currentInvestor.firmName}
          deltaTone="accent"
          icon={<Send className="w-4 h-4" />}
          iconTone="accent"
          density="compact"
        />
        <KpiCard
          label="Pending Owner Review"
          value={String(kpiStats.pending)}
          delta="Identity Hidden"
          deltaTone="warning"
          valueTone="warning"
          icon={<Clock className="w-4 h-4" />}
          iconTone="warning"
          density="compact"
        />
        <KpiCard
          label="Owner Consent Granted"
          value={String(kpiStats.approved)}
          delta="Simulated disclosure"
          deltaTone="success"
          valueTone="success"
          icon={<ShieldCheck className="w-4 h-4" />}
          iconTone="success"
          density="compact"
        />
      </section>

      {/* Filter Bar */}
      <section
        aria-label="Filter submitted interests"
        className="rounded-md bg-surface-container border border-outline-variant p-gutter-md flex flex-wrap items-center justify-between gap-gutter-md"
      >
        <FilterPills<InterestStatusFilter>
          ariaLabel="Filter my submitted interests by status"
          options={statusOptionsWithCounts}
          value={statusFilter}
          onChange={setStatusFilter}
          inactiveSurface="low"
        />

        <Link
          to="/marketplace"
          className={getButtonClasses({ variant: 'secondary', size: 'sm' })}
        >
          <span>Browse Blind Pitches</span>
          <ArrowRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        </Link>
      </section>

      {/* Submitted Interests List */}
      {filteredInterests.length === 0 ? (
        <section
          aria-label="No matching submitted interests"
          className="rounded-md bg-surface-container border border-outline-variant p-gutter-xl flex flex-col items-center text-center gap-gutter-md"
        >
          <EyeOff
            className="w-8 h-8 text-on-surface-variant"
            aria-hidden="true"
          />
          <div className="max-w-md flex flex-col gap-gutter-xs">
            <h2 className="font-title text-title-lg text-on-surface">
              No submitted interests in this status
            </h2>
            <p className="font-body text-body-md text-on-surface-variant">
              Reset the status filter or explore anonymized businesses in the Blind Pitch Marketplace.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-gutter-sm">
            {statusFilter !== 'all' ? (
              <Button
                variant="secondary"
                size="md"
                leftIcon={<RotateCcw className="w-4 h-4" />}
                onClick={() => setStatusFilter('all')}
              >
                Show All Submitted Interests
              </Button>
            ) : null}
            <Link
              to="/marketplace"
              className={getButtonClasses({ variant: 'primary', size: 'md' })}
            >
              Go to Blind Pitch Marketplace
            </Link>
          </div>
        </section>
      ) : (
        <section
          aria-label="My submitted interest requests"
          className="flex flex-col gap-gutter-md"
        >
          {filteredInterests.map((request) => {
            const badge = INVESTOR_STATUS_BADGE[request.status]
            const disclosed =
              request.status === 'approved_disclosure'
                ? DEMO_RETAILER_DISCLOSED_IDENTITIES[request.targetPitchId]
                : undefined

            return (
              <ActionCard
                key={request.id}
                eyebrow={`${request.id} • PROFILE #${request.targetPitchId}`}
                title={request.targetPitchTitle}
                subtitle={`Submitted ${request.submittedAtLabel}`}
                headerMeta={formatInr(request.proposedAmountInr)}
                statusBadge={<Badge variant={badge.variant}>{badge.label}</Badge>}
                footerLeft={
                  request.status === 'approved_disclosure' ? (
                    <span className="font-label text-label-sm text-success flex items-center gap-gutter-xs">
                      <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span>
                        Simulated consent granted{' '}
                        {request.consentRecordedDateLabel ?? '(Demo)'} — No binding NDA
                      </span>
                    </span>
                  ) : request.status === 'rejected' ? (
                    <span className="font-label text-label-sm text-error flex items-center gap-gutter-xs">
                      <XCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span>Request declined • Business identity kept confidential</span>
                    </span>
                  ) : (
                    <span className="font-label text-label-sm text-on-surface-variant flex items-center gap-gutter-xs">
                      <Lock className="w-3.5 h-3.5 text-warning shrink-0" aria-hidden="true" />
                      <span>Awaiting owner review • Business identity hidden</span>
                    </span>
                  )
                }
                footerActions={
                  request.status === 'approved_disclosure' ? (
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => setSelectedDisclosureRequest(request)}
                    >
                      View Simulated Disclosure
                    </Button>
                  ) : null
                }
              >
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-md">
                  <div className="lg:col-span-7 rounded bg-surface-container-low border border-outline-variant p-gutter-md flex flex-col gap-gutter-xs">
                    <span className="font-label text-label-sm text-on-surface-variant">
                      MY SUBMITTED THESIS &amp; TERMS
                    </span>
                    <p className="font-label text-label-md text-accent tabular-nums">
                      {request.proposedTermsSummary}
                    </p>
                    <p className="font-body text-body-md text-on-surface-variant">
                      {request.thesis}
                    </p>
                  </div>

                  <div className="lg:col-span-5 rounded bg-surface-container-low border border-outline-variant p-gutter-md flex flex-col justify-center gap-gutter-xs">
                    {disclosed ? (
                      <>
                        <span className="font-label text-label-sm text-success">
                          DISCLOSED DEMO IDENTITY (SIMULATED)
                        </span>
                        <p className="font-title text-title-md text-on-surface">
                          {disclosed.legalStoreName}
                        </p>
                        <p className="font-body text-body-md text-on-surface-variant">
                          {disclosed.ownerAndCity}
                        </p>
                      </>
                    ) : (
                      <>
                        <span className="font-label text-label-sm text-on-surface-variant flex items-center gap-gutter-xs">
                          <EyeOff className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span>IDENTITY PROTECTION ACTIVE (DEMO)</span>
                        </span>
                        <p className="font-body text-body-md text-on-surface-variant">
                          Retailer name, owner contact details, and tax identifiers remain concealed unless the business owner grants explicit consent.
                        </p>
                      </>
                    )}
                  </div>
                </div>
              </ActionCard>
            )
          })}
        </section>
      )}

      <SimulatedDisclosureModal
        request={selectedDisclosureRequest}
        viewerRole="investor"
        onClose={() => setSelectedDisclosureRequest(null)}
      />
    </div>
  )
}
