import { ArrowRight, Check, Lock } from 'lucide-react'
import { Link } from 'react-router-dom'
import type {
  AnonymizedPitchProfile,
  InvestorInterestRequest,
} from '../../types/marketplace.ts'
import { ActionCard } from '../shared/ActionCard.tsx'
import { Badge } from '../ui/Badge.tsx'
import { Button } from '../ui/Button.tsx'
import { getButtonClasses } from '../ui/buttonStyles.ts'

export interface PitchProfileCardProps {
  pitch: AnonymizedPitchProfile
  submittedRequest?: InvestorInterestRequest
  onExpressInterest: (pitch: AnonymizedPitchProfile) => void
}

export function PitchProfileCard({
  pitch,
  submittedRequest,
  onExpressInterest,
}: PitchProfileCardProps) {
  return (
    <ActionCard
      eyebrow={pitch.eyebrow}
      title={pitch.sectorTitle}
      subtitle={pitch.coarseLocation}
      statusBadge={
        <Badge variant={pitch.trustBadgeVariant}>
          {pitch.trustBadgeLabel}
        </Badge>
      }
      metrics={[
        {
          label: 'Illustrative Annual Revenue',
          value: pitch.annualRevenueRange,
          tone: 'default',
        },
        {
          label: 'Illustrative EBITDA Margin',
          value: pitch.ebitdaMarginLabel,
          tone: 'success',
        },
      ]}
      footerLeft={
        <div className="flex flex-col gap-0.5">
          <span className="font-title text-title-md text-on-surface tabular-nums">
            {pitch.raiseAmountLabel}
          </span>
          <span className="font-label text-label-sm text-on-surface-variant">
            {pitch.raiseStructureLabel}
          </span>
        </div>
      }
      footerActions={
        submittedRequest ? (
          <Link
            to="/marketplace/interests"
            className={getButtonClasses({
              variant: 'success-container',
              size: 'md',
            })}
          >
            <Check className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Sent • View My Interests</span>
            <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
          </Link>
        ) : (
          <Button
            variant="primary"
            size="md"
            onClick={() => onExpressInterest(pitch)}
          >
            Express Investor Interest
          </Button>
        )
      }
    >
      <div className="flex flex-col gap-gutter-sm">
        <div>
          <span className="font-label text-label-sm text-on-surface-variant block">
            GROWTH OPPORTUNITY
          </span>
          <p className="font-body text-body-md text-on-surface-variant mt-gutter-xs">
            {pitch.growthOpportunity}
          </p>
        </div>

        <div className="rounded bg-surface-container-low border border-outline-variant px-gutter-sm py-gutter-xs flex items-center gap-gutter-xs">
          <Lock className="w-3.5 h-3.5 text-accent shrink-0" aria-hidden="true" />
          <span className="font-label text-label-sm text-on-surface-variant">
            Identity, owner name &amp; contact details stay concealed until owner grants consent.
          </span>
        </div>
      </div>
    </ActionCard>
  )
}
