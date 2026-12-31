import { isDemoTab } from '../../demo/demoMode.ts'
import type {
  PersistentInterestRequest,
  RetailerBlindPitch,
} from '../../types/marketplace.ts'
import { formatInr } from '../../utils/formatCurrency.ts'
import { formatMarketplaceDate } from '../../utils/marketplaceDisplay.ts'

const PANEL_BUTTON =
  'min-h-[42px] rounded px-gutter-md py-gutter-sm font-label text-label-lg cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cream focus-visible:ring-offset-2 focus-visible:ring-offset-chocolate'

/** The details that stay hidden until the owner gives explicit consent. */
const PRIVATE_DETAILS = [
  'Shop & legal name',
  'Owner name & address',
  'Contact email & phone',
]

export interface ApprovalDetailsProps {
  request: PersistentInterestRequest
  pitch: RetailerBlindPitch | null
  isDeciding?: boolean
  onReject: (request: PersistentInterestRequest) => void
  onRequestConsent: (request: PersistentInterestRequest) => void
  onViewDisclosure: (request: PersistentInterestRequest) => void
}

/** What one investor can see now, what stays hidden, and the owner's decision. */
export function ApprovalDetails({
  request,
  pitch,
  isDeciding = false,
  onReject,
  onRequestConsent,
  onViewDisclosure,
}: ApprovalDetailsProps) {
  const isShared = request.status === 'approved_disclosure'
  const visibleFacts = pitch
    ? [
        pitch.sectorTitle,
        pitch.coarseLocation,
        `Annual revenue ${pitch.annualRevenueRange}`,
        `EBITDA margin ${pitch.ebitdaMarginLabel}`,
        `Raising ${formatInr(pitch.raiseAmountInr)}, ${pitch.raiseStructureLabel}`,
      ]
    : [request.targetPitchTitle]

  return (
    <div className="min-w-0 rounded-xl bg-chocolate text-cream p-gutter-md sm:p-gutter-lg flex flex-col gap-gutter-lg">
      <div>
        <h3 className="font-headline text-headline-md break-words">
          What {request.investorFirm} can see
        </h3>
        <p className="font-body text-body-sm">
          Pitch {request.pitchCode} · {request.investorName}
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
        <section
          aria-label="Already visible"
          className="min-w-0 rounded-lg bg-pink text-chocolate p-gutter-md"
        >
          <h4 className="pb-gutter-sm font-title text-title-md">
            Already visible
          </h4>
          <ul className="divide-y divide-chocolate/20 border-t border-chocolate/20 font-body text-body-md">
            {visibleFacts.map((fact) => (
              <li key={fact} className="py-gutter-xs break-words">
                {fact}
              </li>
            ))}
          </ul>
        </section>
        <section
          aria-label="Only if you approve"
          className="min-w-0 rounded-lg bg-cream/10 p-gutter-md"
        >
          <h4 className="pb-gutter-sm font-title text-title-md">
            {isShared ? 'Shared after your consent' : 'Only if you approve'}
          </h4>
          <ul className="divide-y divide-cream/20 border-t border-cream/20 font-body text-body-md">
            {PRIVATE_DETAILS.map((detail) => (
              <li
                key={detail}
                className="py-gutter-xs flex justify-between gap-gutter-sm"
              >
                {detail}
                <span className="font-label text-label-lg">
                  {isShared ? 'Shared' : 'Hidden'}
                </span>
              </li>
            ))}
          </ul>
        </section>
      </div>

      <section className="flex flex-col gap-gutter-xs">
        <h4 className="font-title text-title-md">Why they are interested</h4>
        <p className="font-body text-body-md">{request.thesis}</p>
        <p className="font-body text-body-md">
          Proposed terms: {request.proposedTermsSummary}
        </p>
      </section>

      {request.status === 'pending' ? (
        <div className="flex flex-col gap-gutter-sm">
          <button
            type="button"
            disabled={isDeciding || isDemoTab()}
            onClick={() => onRequestConsent(request)}
            className={`${PANEL_BUTTON} bg-golden text-chocolate hover:bg-apricot`}
          >
            Approve and share details
          </button>
          <button
            type="button"
            disabled={isDeciding || isDemoTab()}
            onClick={() => onReject(request)}
            className={`${PANEL_BUTTON} border border-cream/60 hover:bg-cream/10`}
          >
            {isDeciding ? 'Saving decision…' : 'Decline and stay hidden'}
          </button>
          <p className="font-body text-body-sm">
            Nothing is shared until you tick the explicit consent checkbox on
            the next step.
          </p>
        </div>
      ) : isShared ? (
        <div className="flex flex-col gap-gutter-sm">
          <p className="font-body text-body-md">
            Owner disclosure consent recorded on{' '}
            {formatMarketplaceDate(request.decidedAt)}.
          </p>
          <button
            type="button"
            onClick={() => onViewDisclosure(request)}
            className={`${PANEL_BUTTON} bg-golden text-chocolate hover:bg-apricot`}
          >
            See what was shared
          </button>
        </div>
      ) : (
        <p className="font-body text-body-md">
          You declined this request on{' '}
          {formatMarketplaceDate(request.decidedAt)}. Your shop identity remains
          confidential.
        </p>
      )}
    </div>
  )
}
