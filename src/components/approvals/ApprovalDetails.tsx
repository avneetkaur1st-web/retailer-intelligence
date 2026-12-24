import { ANONYMIZED_PITCH_PROFILES } from '../../data/marketplaceData.ts'
import type { InvestorInterestRequest } from '../../types/marketplace.ts'

const PANEL_BUTTON =
  'min-h-[42px] rounded px-gutter-md py-gutter-sm font-label text-label-lg cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cream focus-visible:ring-offset-2 focus-visible:ring-offset-chocolate'

/** The details that stay hidden until the owner gives consent. */
const PRIVATE_DETAILS = ['Shop name', 'Owner name and city', 'Tax reference']

export interface ApprovalDetailsProps {
  request: InvestorInterestRequest
  onReject: (request: InvestorInterestRequest) => void
  onRequestConsent: (request: InvestorInterestRequest) => void
  onViewDisclosure: (request: InvestorInterestRequest) => void
}

/** What one investor can see now, what stays hidden, and the owner's decision. */
export function ApprovalDetails({ request, onReject, onRequestConsent, onViewDisclosure }: ApprovalDetailsProps) {
  const pitch = ANONYMIZED_PITCH_PROFILES.find((p) => p.id === request.targetPitchId)
  const isShared = request.status === 'approved_disclosure'
  return (
    <div className="min-w-0 rounded-xl bg-chocolate text-cream p-gutter-md sm:p-gutter-lg flex flex-col gap-gutter-lg">
      <div>
        <h3 className="font-headline text-headline-md break-words">What {request.investorFirm} can see</h3>
        <p className="font-body text-body-sm">
          {request.id}, profile #{request.targetPitchId}
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
        <section aria-label="Already visible" className="min-w-0 rounded-lg bg-pink text-chocolate p-gutter-md">
          <h4 className="pb-gutter-sm font-title text-title-md">Already visible</h4>
          <ul className="divide-y divide-chocolate/20 border-t border-chocolate/20 font-body text-body-md">
            {(pitch
              ? [
                  pitch.sectorTitle,
                  pitch.coarseLocation,
                  `Yearly sales ${pitch.annualRevenueRange}`,
                  `EBITDA margin ${pitch.ebitdaMarginLabel}`,
                  `${pitch.raiseAmountLabel}, ${pitch.raiseStructureLabel}`,
                ]
              : [request.targetPitchTitle]
            ).map((fact) => (
              <li key={fact} className="py-gutter-xs break-words">{fact}</li>
            ))}
          </ul>
        </section>
        <section aria-label="Only if you approve" className="min-w-0 rounded-lg bg-cream/10 p-gutter-md">
          <h4 className="pb-gutter-sm font-title text-title-md">{isShared ? 'Shared after you approved' : 'Only if you approve'}</h4>
          <ul className="divide-y divide-cream/20 border-t border-cream/20 font-body text-body-md">
            {PRIVATE_DETAILS.map((detail) => (
              <li key={detail} className="py-gutter-xs flex justify-between gap-gutter-sm">
                {detail}
                <span className="font-label text-label-lg">{isShared ? 'Shared' : 'Hidden'}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>

      <section className="flex flex-col gap-gutter-xs">
        <h4 className="font-title text-title-md">Why they are interested</h4>
        <p className="font-body text-body-md">{request.thesis}</p>
        <p className="font-body text-body-md">Proposed terms: {request.proposedTermsSummary}</p>
      </section>

      {request.status === 'pending' ? (
        <div className="flex flex-col gap-gutter-sm">
          <button type="button" onClick={() => onRequestConsent(request)} className={`${PANEL_BUTTON} bg-golden text-chocolate hover:bg-apricot`}>
            Approve and share details
          </button>
          <button type="button" onClick={() => onReject(request)} className={`${PANEL_BUTTON} border border-cream/60 hover:bg-cream/10`}>
            Decline and stay hidden
          </button>
          <p className="font-body text-body-sm">Nothing is shared until you tick the consent box on the next step.</p>
        </div>
      ) : isShared ? (
        <div className="flex flex-col gap-gutter-sm">
          <p className="font-body text-body-md">
            Simulated disclosure granted {request.consentRecordedDateLabel ?? 'in demo'}. No binding NDA.
          </p>
          <button type="button" onClick={() => onViewDisclosure(request)} className={`${PANEL_BUTTON} bg-golden text-chocolate hover:bg-apricot`}>
            See what was shared
          </button>
        </div>
      ) : (
        <p className="font-body text-body-md">You declined this request. The shop identity was kept confidential.</p>
      )}
    </div>
  )
}
