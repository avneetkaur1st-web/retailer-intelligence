import { FileCheck2, Lock, ShieldCheck, XCircle } from 'lucide-react'
import type {
  InterestRequestStatus,
  InvestorInterestRequest,
} from '../../types/marketplace.ts'
import { formatInr } from '../../utils/formatCurrency.ts'
import { ActionCard } from '../shared/ActionCard.tsx'
import { Badge, type BadgeVariant } from '../ui/Badge.tsx'
import { Button } from '../ui/Button.tsx'

export interface ApprovalRequestCardProps {
  request: InvestorInterestRequest
  onReject: (request: InvestorInterestRequest) => void
  onRequestConsent: (request: InvestorInterestRequest) => void
  onViewDisclosure: (request: InvestorInterestRequest) => void
}

const STATUS_BADGE_CONFIG: Record<
  InterestRequestStatus,
  { label: string; variant: BadgeVariant }
> = {
  pending: { label: 'Pending Approval', variant: 'warning' },
  approved_disclosure: {
    label: 'Owner Consent • Demo Disclosure',
    variant: 'success',
  },
  rejected: { label: 'Rejected', variant: 'error' },
}

export function ApprovalRequestCard({
  request,
  onReject,
  onRequestConsent,
  onViewDisclosure,
}: ApprovalRequestCardProps) {
  const badgeConfig = STATUS_BADGE_CONFIG[request.status]

  return (
    <ActionCard
      eyebrow={request.id}
      title={`${request.investorName} • ${request.investorRole}`}
      subtitle={`${request.investorFirm} • ${request.investorCity}`}
      headerMeta={request.submittedAtLabel}
      statusBadge={
        <Badge variant={badgeConfig.variant}>{badgeConfig.label}</Badge>
      }
      footerLeft={
        request.status === 'pending' ? (
          <span className="font-label text-label-sm text-on-surface-variant flex items-center gap-gutter-xs">
            <Lock className="w-3.5 h-3.5 text-warning shrink-0" aria-hidden="true" />
            <span>Store identity hidden until owner confirms consent</span>
          </span>
        ) : request.status === 'rejected' ? (
          <span className="font-label text-label-sm text-error flex items-center gap-gutter-xs">
            <XCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Identity kept confidential</span>
          </span>
        ) : (
          <span className="font-label text-label-sm text-success flex items-center gap-gutter-xs">
            <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>
              Simulated disclosure granted{' '}
              {request.consentRecordedDateLabel ?? 'in demo'} (No binding NDA)
            </span>
          </span>
        )
      }
      footerActions={
        request.status === 'pending' ? (
          <>
            <Button
              variant="danger-outline"
              size="md"
              onClick={() => onReject(request)}
            >
              Reject
            </Button>
            <Button
              variant="primary"
              size="md"
              onClick={() => onRequestConsent(request)}
            >
              Accept &amp; Reveal Identity
            </Button>
          </>
        ) : request.status === 'approved_disclosure' ? (
          <Button
            variant="secondary"
            size="md"
            leftIcon={<FileCheck2 className="w-4 h-4" />}
            onClick={() => onViewDisclosure(request)}
          >
            View Simulated Disclosure
          </Button>
        ) : null
      }
    >
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-md">
        <div className="lg:col-span-5 rounded bg-surface-container-low border border-outline-variant p-gutter-md flex flex-col justify-between gap-gutter-xs">
          <div>
            <span className="font-label text-label-sm text-on-surface-variant block">
              INTERESTED ANONYMIZED LISTING
            </span>
            <p className="font-mono text-mono-md text-accent mt-gutter-xs">
              PROFILE #{request.targetPitchId}
            </p>
            <p className="font-title text-title-md text-on-surface">
              {request.targetPitchTitle}
            </p>
          </div>
          <div className="pt-gutter-xs border-t border-outline-variant">
            <span className="font-label text-label-sm text-on-surface-variant block">
              Proposed Capital
            </span>
            <span className="font-title text-title-md text-on-surface tabular-nums">
              {formatInr(request.proposedAmountInr)}
            </span>
          </div>
        </div>

        <div className="lg:col-span-7 rounded bg-surface-container-low border border-outline-variant p-gutter-md flex flex-col gap-gutter-xs">
          <span className="font-label text-label-sm text-on-surface-variant">
            INVESTOR THESIS &amp; PROPOSED TERMS
          </span>
          <p className="font-label text-label-md text-accent tabular-nums">
            {request.proposedTermsSummary}
          </p>
          <p className="font-body text-body-md text-on-surface-variant">
            {request.thesis}
          </p>
        </div>
      </div>
    </ActionCard>
  )
}
