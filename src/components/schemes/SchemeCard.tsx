import {
  AlertCircle,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileText,
} from 'lucide-react'
import type {
  GovernmentScheme,
  PreliminaryMatchStatus,
} from '../../types/schemes.ts'
import { ActionCard } from '../shared/ActionCard.tsx'
import { Badge, type BadgeVariant } from '../ui/Badge.tsx'
import { Button } from '../ui/Button.tsx'
import { getButtonClasses } from '../ui/buttonStyles.ts'

export interface SchemeCardProps {
  scheme: GovernmentScheme
  onOpenDetails: (scheme: GovernmentScheme) => void
}

const MATCH_BADGE_VARIANT: Record<PreliminaryMatchStatus, BadgeVariant> = {
  preliminary_match: 'success',
  conditional_verify: 'warning',
  restricted_scope: 'neutral',
}

const JURISDICTION_BADGE_VARIANT: Record<
  GovernmentScheme['jurisdiction'],
  BadgeVariant
> = {
  central: 'accent',
  central_state: 'numeric',
  state: 'warning',
}

export function SchemeCard({ scheme, onOpenDetails }: SchemeCardProps) {
  return (
    <ActionCard
      eyebrow={scheme.eyebrowLabel}
      title={scheme.name}
      subtitle={scheme.department}
      statusBadge={
        <Badge variant={MATCH_BADGE_VARIANT[scheme.matchStatus]}>
          {scheme.matchBadgeLabel}
        </Badge>
      }
      description={scheme.shortSummary}
      metrics={scheme.financialSummary}
      onInspect={() => onOpenDetails(scheme)}
      inspectAriaLabel={`Inspect details for ${scheme.name}`}
      footerLeft={
        <div className="flex flex-wrap items-center gap-gutter-xs">
          <Badge variant={JURISDICTION_BADGE_VARIANT[scheme.jurisdiction]}>
            {scheme.jurisdictionLabel}
          </Badge>
          <span className="font-mono text-mono-sm text-on-surface-variant">
            {scheme.officialSourceDomain} • Terms checked {scheme.verifiedDate}
          </span>
        </div>
      }
      footerActions={
        <>
          <Button
            variant="secondary"
            size="sm"
            leftIcon={<FileText className="w-3.5 h-3.5" />}
            onClick={() => onOpenDetails(scheme)}
          >
            View Details
          </Button>
          <a
            href={scheme.officialPortalUrl}
            target="_blank"
            rel="noopener noreferrer"
            className={getButtonClasses({ variant: 'primary', size: 'sm' })}
            aria-label={`${scheme.officialPortalLabel} (opens official government website in new tab)`}
          >
            <span>{scheme.officialPortalLabel}</span>
            <ExternalLink className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          </a>
        </>
      }
    >
      <div className="flex flex-col gap-gutter-sm">
        {/* Verification / Eligibility Caveat */}
        <div className="rounded bg-surface-container-low border border-outline-variant p-gutter-sm flex items-start gap-gutter-xs">
          {scheme.verificationStatus === 'official_verified' ? (
            <CheckCircle2
              className="w-4 h-4 text-accent shrink-0 mt-0.5"
              aria-hidden="true"
            />
          ) : (
            <AlertCircle
              className="w-4 h-4 text-warning shrink-0 mt-0.5"
              aria-hidden="true"
            />
          )}
          <div className="min-w-0">
            <span className="font-label text-label-sm text-on-surface block">
              {scheme.verificationStatus === 'official_verified'
                ? 'Published Guidelines Checked'
                : 'Guidelines Checked • Confirm Portal / Lender'}
            </span>
            <p className="font-body text-body-md text-on-surface-variant text-xs leading-relaxed mt-0.5">
              {scheme.confirmationNote}
            </p>
          </div>
        </div>

        {/* Informational Document Checklist Preview */}
        <div className="flex flex-col gap-gutter-xs">
          <span className="font-label text-label-sm text-on-surface-variant">
            TYPICAL DOCUMENTS (INFORMATIONAL GUIDE • NOT COLLECTED HERE)
          </span>
          <ul className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-xs">
            {scheme.requiredDocuments.map((doc) => {
              const isReady = doc.demoReadiness === 'illustrative_ready'
              const isVerify = doc.demoReadiness === 'verify_required'
              return (
                <li
                  key={doc.id}
                  className="flex items-start gap-gutter-xs text-xs text-on-surface-variant font-body"
                >
                  {isReady ? (
                    <CheckCircle2
                      className="w-3.5 h-3.5 text-success shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                  ) : isVerify ? (
                    <Clock
                      className="w-3.5 h-3.5 text-warning shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                  ) : (
                    <AlertCircle
                      className="w-3.5 h-3.5 text-on-surface-variant shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                  )}
                  <span className="min-w-0">{doc.label}</span>
                </li>
              )
            })}
          </ul>
        </div>
      </div>
    </ActionCard>
  )
}
