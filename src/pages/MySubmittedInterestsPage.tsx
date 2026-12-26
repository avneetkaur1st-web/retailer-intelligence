import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { DisclosedIdentityModal } from '../components/marketplace/DisclosedIdentityModal.tsx'
import { CountTabs, EmptyPanel } from '../components/staff/StaffPageParts.tsx'
import { Button } from '../components/ui/Button.tsx'
import { StatusBanner } from '../components/ui/StatusBanner.tsx'
import { getButtonClasses } from '../components/ui/buttonStyles.ts'
import { useAuth } from '../hooks/useAuth.ts'
import { supabase } from '../lib/supabase.ts'
import {
  asMarketplaceClient,
  fetchInvestorInterestRequests,
} from '../services/marketplaceService.ts'
import type {
  InterestStatusFilter,
  InvestorSubmittedInterestRecord,
} from '../types/marketplace.ts'
import { formatInr } from '../utils/formatCurrency.ts'
import {
  countByStatus,
  formatMarketplaceDate,
  interestSteps,
  pitchColour,
  type InterestStep,
} from '../utils/marketplaceDisplay.ts'

/** Words for the investor. The shop owner's page has its own. */
const STATUS_LABELS: Readonly<Record<InterestStatusFilter, string>> = {
  all: 'All',
  pending: 'Owner deciding',
  approved_disclosure: 'Details shared',
  rejected: 'Declined',
}

export function MySubmittedInterestsPage() {
  const { profile } = useAuth()
  const investorFirm =
    profile?.organizationName?.trim() || 'Independent Investor'

  const [interests, setInterests] = useState<
    readonly InvestorSubmittedInterestRecord[]
  >([])
  const [isLoading, setIsLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [statusFilter, setStatusFilter] = useState<InterestStatusFilter>('all')
  const [selectedDisclosureRequest, setSelectedDisclosureRequest] =
    useState<InvestorSubmittedInterestRecord | null>(null)

  const [reloadTick, setReloadTick] = useState(0)

  const triggerReload = () => {
    setIsLoading(true)
    setLoadError(null)
    setReloadTick((t) => t + 1)
  }

  useEffect(() => {
    let cancelled = false
    void fetchInvestorInterestRequests(asMarketplaceClient(supabase)).then(
      (result) => {
        if (cancelled) return
        if (result.ok) {
          setInterests(result.value)
          setLoadError(null)
        } else {
          setLoadError(result.error.message)
        }
        setIsLoading(false)
      },
    )
    return () => {
      cancelled = true
    }
  }, [reloadTick])

  const filteredInterests = useMemo(
    () =>
      statusFilter === 'all'
        ? interests
        : interests.filter((item) => item.status === statusFilter),
    [interests, statusFilter],
  )

  return (
    <div className="flex flex-col gap-gutter-lg min-w-0">
      <header className="flex flex-wrap items-center justify-between gap-gutter-md">
        <div className="min-w-0">
          <h2 className="font-headline text-headline-lg-mobile sm:text-headline-lg text-on-surface">
            My interests
          </h2>
          <p className="font-body text-body-md text-on-surface-variant">
            Submitted by {investorFirm}, newest first
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-gutter-sm">
          <Button
            variant="secondary"
            size="sm"
            disabled={isLoading}
            onClick={triggerReload}
          >
            {isLoading ? 'Refreshing…' : 'Refresh'}
          </Button>
          <Link to="/marketplace" className={getButtonClasses()}>
            Find more shops
          </Link>
        </div>
      </header>

      <StatusBanner
        tone="privacy"
        title="Consent-gated identity disclosure"
        description="Retailer business identities remain hidden until the shop owner explicitly approves your request and records consent."
      />

      {loadError ? (
        <div className="rounded-xl bg-surface-container border border-outline-variant p-gutter-md flex flex-wrap items-center justify-between gap-gutter-sm">
          <p role="alert" className="font-body text-body-md text-error">
            {loadError}
          </p>
          <Button variant="secondary" size="sm" onClick={triggerReload}>
            Retry
          </Button>
        </div>
      ) : null}

      <CountTabs<InterestStatusFilter>
        ariaLabel="Filter my submitted interests by status"
        options={countByStatus(interests, STATUS_LABELS)}
        value={statusFilter}
        onChange={setStatusFilter}
      />

      {isLoading ? (
        <p className="font-body text-body-md text-on-surface-variant">
          Loading your submitted interests…
        </p>
      ) : filteredInterests.length === 0 ? (
        <EmptyPanel title="No submitted interests in this status">
          <p>
            {statusFilter !== 'all'
              ? 'Show every request again, or explore more anonymized shops.'
              : 'You have not expressed interest in any published shops yet.'}
          </p>
          {statusFilter !== 'all' ? (
            <Button
              variant="secondary"
              onClick={() => setStatusFilter('all')}
            >
              Show all my interests
            </Button>
          ) : (
            <Link to="/marketplace" className={getButtonClasses()}>
              Browse Blind Pitch Marketplace
            </Link>
          )}
        </EmptyPanel>
      ) : (
        <section
          aria-label="My submitted interest requests"
          className="flex flex-col gap-gutter-md"
        >
          {filteredInterests.map((request) => (
            <InterestRow
              key={request.id}
              request={request}
              onViewDisclosure={setSelectedDisclosureRequest}
            />
          ))}
        </section>
      )}

      <DisclosedIdentityModal
        request={selectedDisclosureRequest}
        viewerRole="investor"
        onClose={() => setSelectedDisclosureRequest(null)}
      />
    </div>
  )
}

function InterestRow({
  request,
  onViewDisclosure,
}: {
  request: InvestorSubmittedInterestRecord
  onViewDisclosure: (request: InvestorSubmittedInterestRecord) => void
}) {
  const isApproved = request.status === 'approved_disclosure'

  return (
    <article
      aria-label={`Interest for ${request.pitchCode}`}
      className="min-w-0 rounded-xl overflow-hidden bg-surface-container text-on-surface grid grid-cols-1 md:grid-cols-[13rem_minmax(0,1fr)]"
    >
      <div
        className={`${pitchColour(request.pitchCode)} text-chocolate p-gutter-md sm:p-gutter-lg flex flex-col justify-between gap-gutter-md`}
      >
        <p className="font-mono text-mono-md font-bold">{request.pitchCode}</p>
        <div>
          <p className="font-headline text-headline-sm tabular-nums whitespace-nowrap">
            {formatInr(request.proposedAmountInr)}
          </p>
          <p className="font-body text-body-sm">
            Sent {formatMarketplaceDate(request.createdAt)}
          </p>
        </div>
      </div>

      <div className="min-w-0 p-gutter-md sm:p-gutter-lg flex flex-col gap-gutter-md">
        <div className="flex flex-wrap items-start justify-between gap-gutter-sm">
          <div className="min-w-0">
            <h3 className="font-headline text-headline-sm break-words">
              {request.targetPitchTitle}
            </h3>
            <p className="font-body text-body-sm text-on-surface-variant">
              {request.proposedTermsSummary}
            </p>
          </div>
          {isApproved ? (
            <Button
              size="sm"
              variant="primary"
              onClick={() => onViewDisclosure(request)}
            >
              View disclosed identity
            </Button>
          ) : null}
        </div>

        <p className="font-body text-body-md text-on-surface-variant">
          {request.thesis}
        </p>

        <ol
          aria-label="Request progress"
          className="flex flex-wrap items-center gap-gutter-sm border-t border-outline-variant pt-gutter-sm"
        >
          {interestSteps(request.status).map((step, index) => (
            <StepChip key={step.label} index={index + 1} step={step} />
          ))}
        </ol>
      </div>
    </article>
  )
}

function StepChip({
  index,
  step,
}: {
  index: number
  step: { label: string; state: InterestStep }
}) {
  const tone =
    step.state === 'done'
      ? 'bg-success-container text-on-success-container'
      : step.state === 'current'
        ? 'bg-golden text-chocolate'
        : step.state === 'declined'
          ? 'bg-error-container text-on-error-container'
          : 'bg-surface-container-highest text-on-surface-variant'

  return (
    <li
      className={`rounded-full px-gutter-sm py-gutter-xs font-label text-label-sm ${tone}`}
    >
      {index}. {step.label}
    </li>
  )
}
