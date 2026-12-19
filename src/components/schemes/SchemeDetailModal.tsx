import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  ExternalLink,
  Landmark,
  ShieldCheck,
} from 'lucide-react'
import type {
  GovernmentScheme,
  PreliminaryMatchStatus,
} from '../../types/schemes.ts'
import { Badge, type BadgeVariant } from '../ui/Badge.tsx'
import { Button } from '../ui/Button.tsx'
import { getButtonClasses } from '../ui/buttonStyles.ts'
import { Modal } from '../ui/Modal.tsx'

export interface SchemeDetailModalProps {
  scheme: GovernmentScheme | null
  onClose: () => void
}

const MATCH_BADGE_VARIANT: Record<PreliminaryMatchStatus, BadgeVariant> = {
  preliminary_match: 'success',
  conditional_verify: 'warning',
  restricted_scope: 'neutral',
}

export function SchemeDetailModal({
  scheme,
  onClose,
}: SchemeDetailModalProps) {
  if (!scheme) {
    return null
  }

  return (
    <Modal
      isOpen={Boolean(scheme)}
      onClose={onClose}
      eyebrow={scheme.eyebrowLabel}
      title={scheme.name}
      subtitle={scheme.department}
      icon={<Landmark className="w-5 h-5" />}
      size="xl"
      borderTone="highlighted"
      closeLabel={`Close ${scheme.shortTitle} details`}
      footer={
        <>
          <Button variant="secondary" size="md" onClick={onClose}>
            Close
          </Button>
          <a
            href={scheme.officialPortalUrl}
            target="_blank"
            rel="noopener noreferrer"
            className={getButtonClasses({ variant: 'primary', size: 'md' })}
            aria-label={`Proceed to ${scheme.officialPortalLabel} (opens in new tab)`}
          >
            <span>Proceed to Official Portal</span>
            <ExternalLink className="w-4 h-4 shrink-0" aria-hidden="true" />
          </a>
        </>
      }
    >
      {/* Governance, Preliminary Match, and Verification Metadata */}
      <div className="flex flex-wrap items-center gap-gutter-xs">
        <Badge
          variant={
            scheme.jurisdiction === 'state'
              ? 'warning'
              : scheme.jurisdiction === 'central_state'
                ? 'numeric'
                : 'accent'
          }
        >
          {scheme.jurisdictionLabel} • {scheme.stateScope}
        </Badge>
        <Badge variant={MATCH_BADGE_VARIANT[scheme.matchStatus]}>
          {scheme.matchBadgeLabel}
        </Badge>
        <Badge
          variant={
            scheme.verificationStatus === 'official_verified'
              ? 'success'
              : 'warning'
          }
        >
          {scheme.verificationStatus === 'official_verified'
            ? `Published Terms Checked (${scheme.verifiedDate})`
            : `Terms Checked (${scheme.verifiedDate}) • Confirm Live Portal / Bank`}
        </Badge>
      </div>

      {/* Overview */}
      <p className="font-body text-body-md text-on-surface-variant">
        {scheme.shortSummary}
      </p>

      {/* Financial Assistance Structure */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-gutter-sm rounded bg-surface-container-low border border-outline-variant p-gutter-md">
        {scheme.financialSummary.map((metric) => (
          <div key={metric.label}>
            <span className="font-label text-label-sm text-on-surface-variant block">
              {metric.label}
            </span>
            <span
              className={`font-title text-title-md tabular-nums ${
                metric.tone === 'success'
                  ? 'text-success'
                  : metric.tone === 'accent'
                    ? 'text-accent'
                    : metric.tone === 'warning'
                      ? 'text-warning'
                      : 'text-on-surface'
              }`}
            >
              {metric.value}
            </span>
          </div>
        ))}
      </div>

      {/* Store Match Rationale & Non-Guarantee Box */}
      <section className="rounded bg-primary-container/35 border border-electric-blue/35 p-gutter-md flex flex-col gap-gutter-xs">
        <div className="flex items-center gap-gutter-xs">
          <ShieldCheck className="w-4 h-4 text-accent shrink-0" aria-hidden="true" />
          <h3 className="font-label text-label-lg text-on-surface">
            ILLUSTRATIVE MATCH RATIONALE (NOT GUARANTEED ELIGIBILITY)
          </h3>
        </div>
        <p className="font-body text-body-md text-on-surface">
          {scheme.matchRationale}
        </p>
        <p className="font-label text-label-sm text-on-surface-variant mt-gutter-xs">
          {scheme.confirmationNote}
        </p>
      </section>

      {/* Eligibility Conditions */}
      <section className="flex flex-col gap-gutter-xs">
        <h3 className="font-title text-title-md text-on-surface">
          Official Eligibility Conditions
        </h3>
        <ul className="flex flex-col gap-gutter-xs">
          {scheme.eligibilityConditions.map((condition) => (
            <li
              key={condition}
              className="flex items-start gap-gutter-xs font-body text-body-md text-on-surface-variant"
            >
              <CheckCircle2
                className="w-4 h-4 text-success shrink-0 mt-1"
                aria-hidden="true"
              />
              <span>{condition}</span>
            </li>
          ))}
        </ul>
      </section>

      {/* Key Exclusions & Restrictions */}
      <section className="rounded bg-warning-container/25 border border-warning/35 p-gutter-md flex flex-col gap-gutter-xs">
        <div className="flex items-center gap-gutter-xs">
          <AlertTriangle
            className="w-4 h-4 text-warning shrink-0"
            aria-hidden="true"
          />
          <h3 className="font-title text-title-md text-on-surface">
            Key Exclusions &amp; Verification Requirements
          </h3>
        </div>
        <ul className="flex flex-col gap-gutter-xs">
          {scheme.keyExclusions.map((exclusion) => (
            <li
              key={exclusion}
              className="font-body text-body-md text-on-surface-variant list-disc ml-5"
            >
              {exclusion}
            </li>
          ))}
        </ul>
      </section>

      {/* Informational Required Documents */}
      <section className="flex flex-col gap-gutter-xs">
        <h3 className="font-title text-title-md text-on-surface">
          Typical Required Documents (Checklist Only)
        </h3>
        <p className="font-label text-label-sm text-on-surface-variant">
          For privacy and safety, this frontend demo does not collect Aadhaar, PAN, GSTIN, or bank details. Prepare and submit documents only on the official portal or at your bank branch.
        </p>
        <ul className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm mt-gutter-xs">
          {scheme.requiredDocuments.map((doc) => (
            <li
              key={doc.id}
              className="rounded bg-surface-container-low border border-outline-variant p-gutter-sm flex items-start gap-gutter-xs"
            >
              {doc.demoReadiness === 'illustrative_ready' ? (
                <CheckCircle2
                  className="w-4 h-4 text-success shrink-0 mt-0.5"
                  aria-hidden="true"
                />
              ) : (
                <Clock
                  className="w-4 h-4 text-warning shrink-0 mt-0.5"
                  aria-hidden="true"
                />
              )}
              <div className="min-w-0">
                <span className="font-label text-label-sm text-on-surface block">
                  {doc.label}
                </span>
                {doc.note ? (
                  <span className="font-body text-xs text-on-surface-variant block mt-0.5">
                    {doc.note}
                  </span>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      </section>

      {/* Application Steps */}
      <section className="flex flex-col gap-gutter-xs">
        <h3 className="font-title text-title-md text-on-surface">
          Official Application Process
        </h3>
        <ol className="flex flex-col gap-gutter-xs list-decimal ml-5">
          {scheme.applicationSteps.map((step) => (
            <li
              key={step}
              className="font-body text-body-md text-on-surface-variant"
            >
              {step}
            </li>
          ))}
        </ol>
      </section>

      {/* Source Transparency Block */}
      <section className="rounded bg-surface-container-low border border-outline-variant p-gutter-md flex flex-col gap-gutter-xs">
        <span className="font-label text-label-sm text-on-surface-variant">
          OFFICIAL SOURCE REFERENCES (PUBLISHED TERMS CHECKED {scheme.verifiedDate} — CONFIRM CURRENT PORTAL AVAILABILITY)
        </span>
        <div className="flex flex-wrap items-center gap-gutter-md">
          <a
            href={scheme.officialPortalUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-gutter-xs font-mono text-mono-sm text-accent hover:underline"
          >
            <span>{scheme.officialPortalUrl}</span>
            <ExternalLink className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          </a>

          {scheme.secondarySourceUrl && scheme.secondarySourceLabel ? (
            <a
              href={scheme.secondarySourceUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-gutter-xs font-mono text-mono-sm text-on-surface-variant hover:text-accent hover:underline"
            >
              <span>
                {scheme.secondarySourceLabel} ({scheme.secondarySourceUrl})
              </span>
              <ExternalLink className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            </a>
          ) : null}
        </div>
      </section>
    </Modal>
  )
}
