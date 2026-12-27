import { Link } from 'react-router-dom'
import type {
  InvestorSubmittedInterestRecord,
  PublishedBlindPitch,
} from '../../types/marketplace.ts'
import { formatInr } from '../../utils/formatCurrency.ts'
import {
  PERSISTENT_SECTOR_LABELS,
  pitchColour,
  revenueBand,
} from '../../utils/marketplaceDisplay.ts'
import { Button } from '../ui/Button.tsx'
import { getButtonClasses } from '../ui/buttonStyles.ts'

export interface PitchProfileCardProps {
  pitch: PublishedBlindPitch
  scaleCrores: number
  submittedRequest?: InvestorSubmittedInterestRecord
  onExpressInterest: (pitch: PublishedBlindPitch) => void
}

export function PitchProfileCard({
  pitch,
  scaleCrores,
  submittedRequest,
  onExpressInterest,
}: PitchProfileCardProps) {
  const band = revenueBand(pitch.annualRevenueRange, scaleCrores)
  return (
    <article
      aria-label={`Pitch ${pitch.pitchCode}`}
      className="min-w-0 rounded-xl overflow-hidden bg-surface-container text-on-surface grid grid-cols-1 sm:grid-cols-[13.5rem_minmax(0,1fr)]"
    >
      <div
        className={`${pitchColour(pitch.pitchCode)} min-w-0 text-chocolate p-gutter-md sm:p-gutter-lg flex flex-col justify-between gap-gutter-md`}
      >
        <p className="font-mono text-mono-md font-bold">{pitch.pitchCode}</p>
        <div className="min-w-0">
          <p className="font-body text-body-md">Asking for</p>
          <p className="font-headline text-headline-lg-mobile leading-tight tabular-nums break-words">
            {formatInr(pitch.raiseAmountInr)}
          </p>
          <p className="font-body text-body-md">{pitch.raiseStructureLabel}</p>
        </div>
      </div>

      <div className="min-w-0 p-gutter-md sm:p-gutter-lg flex flex-col gap-gutter-md">
        <div>
          <h3 className="font-headline text-headline-sm break-words">
            {pitch.sectorTitle}
          </h3>
          <p className="font-body text-body-md text-on-surface-variant">
            {PERSISTENT_SECTOR_LABELS[pitch.sector]} · {pitch.coarseLocation}
          </p>
        </div>
        <dl className="flex flex-col gap-gutter-sm">
          <div>
            <div className="flex flex-wrap items-baseline justify-between gap-x-gutter-md">
              <dt className="font-body text-body-md">Annual revenue range</dt>
              <dd className="font-label text-label-lg font-bold tabular-nums">
                {pitch.annualRevenueRange}
              </dd>
            </div>
            {band ? (
              <div aria-hidden="true" className="pt-gutter-xs">
                <div className="relative h-2.5 rounded-full bg-outline-variant">
                  <div
                    className="absolute inset-y-0 rounded-full bg-orange"
                    style={{ left: `${band.left}%`, width: `${band.width}%` }}
                  />
                </div>
                <div className="flex justify-between font-body text-body-sm text-on-surface-variant tabular-nums">
                  <span>₹0</span>
                  <span>₹{scaleCrores}Cr</span>
                </div>
              </div>
            ) : null}
          </div>
          <div className="flex flex-wrap items-baseline justify-between gap-x-gutter-md">
            <dt className="font-body text-body-md">EBITDA margin</dt>
            <dd className="font-label text-label-lg font-bold tabular-nums">
              {pitch.ebitdaMarginLabel}
            </dd>
          </div>
        </dl>
        <p className="font-body text-body-md text-on-surface-variant">
          {pitch.growthOpportunity}
        </p>
        <div className="mt-auto flex flex-col gap-gutter-sm">
          <p className="font-body text-body-sm text-on-surface-variant">
            Verified anonymized listing · Identity stays hidden until owner
            consent
          </p>
          {submittedRequest ? (
            <Link
              to="/marketplace/interests"
              className={getButtonClasses({
                variant: 'secondary',
                fullWidth: true,
              })}
            >
              Interest submitted — view status
            </Link>
          ) : (
            <Button
              fullWidth
              aria-label={`Express interest in ${pitch.pitchCode}`}
              onClick={() => onExpressInterest(pitch)}
            >
              I am interested
            </Button>
          )}
        </div>
      </div>
    </article>
  )
}
