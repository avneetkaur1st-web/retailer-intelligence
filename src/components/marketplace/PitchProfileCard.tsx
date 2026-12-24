import { Link } from 'react-router-dom'
import { ANONYMIZED_PITCH_PROFILES } from '../../data/marketplaceData.ts'
import type {
  AnonymizedPitchProfile,
  InvestorInterestRequest,
} from '../../types/marketplace.ts'
import { askingAmount, pitchColour, revenueBand, revenueScaleCrores } from '../../utils/marketplaceDisplay.ts'
import { Button } from '../ui/Button.tsx'
import { getButtonClasses } from '../ui/buttonStyles.ts'

export interface PitchProfileCardProps {
  pitch: AnonymizedPitchProfile
  submittedRequest?: InvestorInterestRequest
  onExpressInterest: (pitch: AnonymizedPitchProfile) => void
}

/** Every bar uses the same scale, so the shops can be compared. */
const SCALE_CRORES = revenueScaleCrores(ANONYMIZED_PITCH_PROFILES)

export function PitchProfileCard({
  pitch,
  submittedRequest,
  onExpressInterest,
}: PitchProfileCardProps) {
  const band = revenueBand(pitch.annualRevenueRange, SCALE_CRORES)
  return (
    <article aria-label={pitch.eyebrow} className="min-w-0 rounded-xl overflow-hidden bg-surface-container text-on-surface grid grid-cols-1 sm:grid-cols-[11rem_minmax(0,1fr)]">
      <div className={`${pitchColour(pitch.id, ANONYMIZED_PITCH_PROFILES)} text-chocolate p-gutter-md sm:p-gutter-lg flex flex-col justify-between gap-gutter-md`}>
        <p className="font-mono text-mono-md font-bold">{pitch.id}</p>
        <div>
          <p className="font-body text-body-md">Asking for</p>
          <p className="font-headline text-headline-lg-mobile tabular-nums">{askingAmount(pitch)}</p>
          <p className="font-body text-body-md">{pitch.raiseStructureLabel}</p>
        </div>
      </div>

      <div className="min-w-0 p-gutter-md sm:p-gutter-lg flex flex-col gap-gutter-md">
        <div>
          <h3 className="font-headline text-headline-sm break-words">{pitch.sectorTitle}</h3>
          <p className="font-body text-body-md text-on-surface-variant">{pitch.coarseLocation}</p>
        </div>
        <dl className="flex flex-col gap-gutter-sm">
          <div>
            <div className="flex flex-wrap items-baseline justify-between gap-x-gutter-md">
              <dt className="font-body text-body-md">Yearly sales (illustrative)</dt>
              <dd className="font-label text-label-lg font-bold tabular-nums">{pitch.annualRevenueRange}</dd>
            </div>
            {band ? (
              <div aria-hidden="true" className="pt-gutter-xs">
                <div className="relative h-2.5 rounded-full bg-outline-variant">
                  <div className="absolute inset-y-0 rounded-full bg-orange" style={{ left: `${band.left}%`, width: `${band.width}%` }} />
                </div>
                <div className="flex justify-between font-body text-body-sm text-on-surface-variant tabular-nums">
                  <span>₹0</span>
                  <span>₹{SCALE_CRORES}Cr</span>
                </div>
              </div>
            ) : null}
          </div>
          <div className="flex flex-wrap items-baseline justify-between gap-x-gutter-md">
            <dt className="font-body text-body-md">EBITDA margin (illustrative)</dt>
            <dd className="font-label text-label-lg font-bold tabular-nums">{pitch.ebitdaMarginLabel}</dd>
          </div>
        </dl>
        <p className="font-body text-body-md text-on-surface-variant">{pitch.growthOpportunity}</p>
        <div className="mt-auto flex flex-col gap-gutter-sm">
          <p className="font-body text-body-sm text-on-surface-variant">{pitch.trustBadgeLabel}</p>
          {submittedRequest ? (
            <Link to="/marketplace/interests" className={getButtonClasses({ variant: 'secondary', fullWidth: true })}>
              Sent, see my interests
            </Link>
          ) : (
            <Button fullWidth aria-label={`I am interested in ${pitch.eyebrow}`} onClick={() => onExpressInterest(pitch)}>
              I am interested
            </Button>
          )}
        </div>
      </div>
    </article>
  )
}
