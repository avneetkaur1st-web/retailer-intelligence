import { ExternalLink } from 'lucide-react'
import type { ReactNode } from 'react'
import type { DemoDocumentReadiness, GovernmentScheme } from '../../types/schemes.ts'
import { getButtonClasses } from '../ui/buttonStyles.ts'
import { Modal } from '../ui/Modal.tsx'

/** Readiness reflects flags present in the retailer's store profile. */
const READINESS_LABELS: Record<DemoDocumentReadiness, string> = {
  illustrative_ready: 'Marked in profile',
  verify_required: 'To be verified',
  not_applicable: 'Not applicable',
}

const LINK_CLASSES =
  'inline-flex max-w-full items-center gap-gutter-xs font-body text-body-sm text-on-surface underline break-all rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="min-w-0 flex flex-col gap-gutter-xs">
      <h4 className="font-title text-title-md text-on-surface">{title}</h4>
      {children}
    </section>
  )
}

function Points({ items }: { items: readonly string[] }) {
  return (
    <ul className="list-disc pl-5 flex flex-col gap-gutter-xs font-body text-body-md text-on-surface">
      {items.map((item) => (
        <li key={item}>{item}</li>
      ))}
    </ul>
  )
}

/** Everything about one scheme, shown beside the list or in the dialog. */
export function SchemeDetails({ scheme }: { scheme: GovernmentScheme }) {
  return (
    <div className="min-w-0 flex flex-col gap-gutter-lg">
      <p className="font-body text-body-md text-on-surface">{scheme.shortSummary}</p>

      <dl className="divide-y divide-chocolate/20 border-y border-chocolate/20">
        {[
          ...scheme.financialSummary.map((metric) => [metric.label, metric.value]),
          ['Run by', `${scheme.jurisdictionLabel}, ${scheme.stateScope}`],
        ].map(([label, value]) => (
          <div key={label} className="flex items-baseline justify-between gap-gutter-md py-gutter-sm text-on-surface">
            <dt className="min-w-0 font-body text-body-md">{label}</dt>
            <dd className="min-w-0 text-right font-label text-label-lg font-bold tabular-nums break-words">{value}</dd>
          </div>
        ))}
      </dl>

      <a
        href={scheme.officialPortalUrl}
        target="_blank"
        rel="noopener noreferrer"
        className={getButtonClasses({ variant: 'dark', fullWidth: true, className: 'whitespace-normal text-center' })}
        aria-label={`${scheme.officialPortalLabel} (opens official government website in new tab)`}
      >
        {scheme.officialPortalLabel}
        <ExternalLink className="w-4 h-4 shrink-0" aria-hidden="true" />
      </a>

      <Part title="Why it may fit (not guaranteed eligibility)">
        <p className="font-label text-label-lg text-on-surface">{scheme.matchBadgeLabel}</p>
        <p className="font-body text-body-md text-on-surface">{scheme.matchRationale}</p>
        <p className="font-body text-body-md text-on-surface">{scheme.confirmationNote}</p>
      </Part>

      <Part title="Official eligibility conditions">
        <Points items={scheme.eligibilityConditions} />
      </Part>

      <Part title="Exclusions and what to verify">
        <Points items={scheme.keyExclusions} />
      </Part>

      <Part title="Keep these ready">
        <ul className="divide-y divide-chocolate/20 border-y border-chocolate/20">
          {scheme.requiredDocuments.map((doc) => (
            <li key={doc.id} className="flex items-start justify-between gap-gutter-md py-gutter-sm text-on-surface">
              <span className="min-w-0">
                <span className="block font-label text-label-lg">{doc.label}</span>
                {doc.note ? <span className="block font-body text-body-sm">{doc.note}</span> : null}
              </span>
              <span className="w-24 shrink-0 text-right font-body text-body-sm">{READINESS_LABELS[doc.demoReadiness]}</span>
            </li>
          ))}
        </ul>
        <p className="font-body text-body-sm text-on-surface">
          Preliminary indicator only — not government approval or guaranteed eligibility. For privacy and safety, Retailer Intelligence does not collect Aadhaar, PAN, GSTIN, or bank details. Prepare and submit documents only on the official portal or at your bank branch.
        </p>
      </Part>

      <Part title="How to apply">
        <ol className="list-decimal pl-5 flex flex-col gap-gutter-xs font-body text-body-md text-on-surface">
          {scheme.applicationSteps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      </Part>

      <Part title="Official sources">
        <p className="font-body text-body-sm text-on-surface">
          {scheme.verificationStatus === 'official_verified'
            ? `Published terms checked ${scheme.verifiedDate}. Confirm current portal availability.`
            : `Terms checked ${scheme.verifiedDate}. Confirm on the live portal or with the bank.`}
        </p>
        <a href={scheme.officialPortalUrl} target="_blank" rel="noopener noreferrer" className={LINK_CLASSES}>
          {scheme.officialPortalUrl}
        </a>
        {scheme.secondarySourceUrl && scheme.secondarySourceLabel ? (
          <a href={scheme.secondarySourceUrl} target="_blank" rel="noopener noreferrer" className={LINK_CLASSES}>
            {scheme.secondarySourceLabel} ({scheme.secondarySourceUrl})
          </a>
        ) : null}
      </Part>
    </div>
  )
}

export interface SchemeDetailModalProps {
  scheme: GovernmentScheme | null
  onClose: () => void
}

export function SchemeDetailModal({ scheme, onClose }: SchemeDetailModalProps) {
  if (!scheme) return null
  return (
    <Modal
      isOpen
      onClose={onClose}
      title={scheme.name}
      subtitle={scheme.department}
      size="xl"
      borderTone="default"
      closeLabel={`Close ${scheme.shortTitle} details`}
    >
      <SchemeDetails scheme={scheme} />
    </Modal>
  )
}
