import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { SimulatedDisclosureModal } from '../components/marketplace/SimulatedDisclosureModal.tsx'
import { CountTabs, EmptyPanel } from '../components/staff/StaffPageParts.tsx'
import { Button } from '../components/ui/Button.tsx'
import { StatusBanner } from '../components/ui/StatusBanner.tsx'
import { getButtonClasses } from '../components/ui/buttonStyles.ts'
import {
  ANONYMIZED_PITCH_PROFILES,
  DEMO_RETAILER_DISCLOSED_IDENTITIES,
  MY_INTERESTS_DEMO_NOTICE,
} from '../data/marketplaceData.ts'
import { useDemoMarketplace } from '../hooks/useDemoMarketplace.ts'
import type {
  InterestStatusFilter,
  InvestorInterestRequest,
} from '../types/marketplace.ts'
import { formatInr } from '../utils/formatCurrency.ts'
import { countByStatus, interestSteps, pitchColour, type InterestStep } from '../utils/marketplaceDisplay.ts'

/** Words for the investor. The shop owner's page has its own. */
const STATUS_LABELS: Readonly<Record<InterestStatusFilter, string>> = {
  all: 'All',
  pending: 'Owner deciding',
  approved_disclosure: 'Details shared',
  rejected: 'Declined',
}

export function MySubmittedInterestsPage() {
  const { currentInvestor, investorSubmittedInterests } = useDemoMarketplace()
  const [statusFilter, setStatusFilter] = useState<InterestStatusFilter>('all')
  const [selectedDisclosureRequest, setSelectedDisclosureRequest] =
    useState<InvestorInterestRequest | null>(null)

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
      <header className="flex flex-wrap items-center justify-between gap-gutter-md">
        <div className="min-w-0">
          <h2 className="font-headline text-headline-lg-mobile sm:text-headline-lg text-on-surface">My interests</h2>
          <p className="font-body text-body-md text-on-surface-variant">
            Sent by the demo account {currentInvestor.firmName}, newest first
          </p>
        </div>
        <Link to="/marketplace" className={getButtonClasses()}>
          Find more shops
        </Link>
      </header>

      <StatusBanner tone="privacy" title="Investor-only demo view" description={MY_INTERESTS_DEMO_NOTICE} />

      <CountTabs<InterestStatusFilter>
        ariaLabel="Filter my submitted interests by status"
        options={countByStatus(investorSubmittedInterests, STATUS_LABELS)}
        value={statusFilter}
        onChange={setStatusFilter}
      />

      {filteredInterests.length === 0 ? (
        <EmptyPanel title="No submitted interests in this status">
          <p>Show every request again, or look for more anonymized shops.</p>
          {statusFilter !== 'all' ? (
            <Button variant="secondary" onClick={() => setStatusFilter('all')}>
              Show all my interests
            </Button>
          ) : null}
        </EmptyPanel>
      ) : (
        <section aria-label="My submitted interest requests" className="flex flex-col gap-gutter-md">
          {filteredInterests.map((request) => (
            <InterestRow key={request.id} request={request} onViewDisclosure={setSelectedDisclosureRequest} />
          ))}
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

function InterestRow({ request, onViewDisclosure }: {
  request: InvestorInterestRequest
  onViewDisclosure: (request: InvestorInterestRequest) => void
}) {
  // The identity is looked up only after the owner's consent.
  const disclosed =
    request.status === 'approved_disclosure'
      ? DEMO_RETAILER_DISCLOSED_IDENTITIES[request.targetPitchId]
      : undefined

  return (
    <article aria-label={`${request.id}, profile ${request.targetPitchId}`} className="min-w-0 rounded-xl overflow-hidden bg-surface-container text-on-surface grid grid-cols-1 md:grid-cols-[13rem_minmax(0,1fr)]">
      <div className={`${pitchColour(request.targetPitchId, ANONYMIZED_PITCH_PROFILES)} text-chocolate p-gutter-md sm:p-gutter-lg flex flex-col justify-between gap-gutter-md`}>
        <p className="font-mono text-mono-md font-bold">{request.targetPitchId}</p>
        <div>
          <p className="font-headline text-headline-sm tabular-nums whitespace-nowrap">{formatInr(request.proposedAmountInr)}</p>
          <p className="font-body text-body-sm">Sent {request.submittedAtLabel}</p>
        </div>
      </div>

      <div className="min-w-0 p-gutter-md sm:p-gutter-lg flex flex-col gap-gutter-md">
        <div className="flex flex-wrap items-start justify-between gap-gutter-sm">
          <div className="min-w-0">
            <h3 className="font-headline text-headline-sm break-words">{request.targetPitchTitle}</h3>
            <p className="font-body text-body-sm text-on-surface-variant">{request.id}</p>
          </div>
          {disclosed ? (
            <Button size="sm" onClick={() => onViewDisclosure(request)}>See shop details</Button>
          ) : (
            <p className="font-body text-body-md text-on-surface-variant">
              {request.status === 'pending' ? 'Nothing to do yet' : 'Closed'}
            </p>
          )}
        </div>

        <Steps request={request} />

        <p className="font-body text-body-md text-on-surface">
          {disclosed
            ? `The owner agreed ${request.consentRecordedDateLabel ?? '(demo)'}: ${disclosed.legalStoreName}, ${disclosed.ownerAndCity}. Simulated consent, no binding NDA.`
            : request.status === 'rejected'
              ? 'The owner declined. Their details stay private.'
              : 'The owner is deciding. The shop name, owner contact details and tax identifiers are still hidden.'}
        </p>

        <details className="border-t border-outline-variant pt-gutter-sm">
          <summary className="cursor-pointer rounded font-label text-label-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">My message and terms</summary>
          <p className="pt-gutter-sm font-label text-label-lg">{request.proposedTermsSummary}</p>
          <p className="font-body text-body-md text-on-surface-variant break-words">{request.thesis}</p>
        </details>
      </div>
    </article>
  )
}

const DOT_CLASSES: Record<InterestStep, string> = {
  done: 'bg-orange',
  current: 'bg-orange ring-4 ring-golden',
  waiting: 'bg-outline-variant',
  declined: 'bg-error ring-4 ring-golden',
}

function Steps({ request }: { request: InvestorInterestRequest }) {
  const steps = interestSteps(request.status)
  return (
    <ol className="grid grid-cols-3 pt-1">
      {steps.map(({ label, state }, i) => {
        const next = steps[i + 1]
        return (
          <li key={label} aria-current={state === 'current' || state === 'declined' ? 'step' : undefined} className="relative min-w-0 pl-1 pr-gutter-xs">
            {next ? (
              <span aria-hidden="true" className={`absolute left-3 right-0 top-[7px] h-0.5 -mr-3 ${next.state === 'waiting' ? 'bg-outline-variant' : next.state === 'declined' ? 'bg-error' : 'bg-orange'}`} />
            ) : null}
            <span aria-hidden="true" className={`relative block w-4 h-4 rounded-full ${DOT_CLASSES[state]}`} />
            <span className={`block pt-gutter-sm font-body text-body-md break-words ${state === 'current' || state === 'declined' ? 'font-bold text-on-surface' : 'text-on-surface-variant'}`}>
              {label}
            </span>
          </li>
        )
      })}
    </ol>
  )
}
