import { ShieldCheck } from 'lucide-react'
import { DEMO_RETAILER_DISCLOSED_IDENTITIES } from '../../data/marketplaceData.ts'
import type { InvestorInterestRequest } from '../../types/marketplace.ts'
import { Badge } from '../ui/Badge.tsx'
import { Button } from '../ui/Button.tsx'
import { Modal } from '../ui/Modal.tsx'

export interface SimulatedDisclosureModalProps {
  request: InvestorInterestRequest | null
  viewerRole: 'investor' | 'retailer'
  onClose: () => void
}

export function SimulatedDisclosureModal({
  request,
  viewerRole,
  onClose,
}: SimulatedDisclosureModalProps) {
  if (!request) {
    return null
  }

  const disclosedIdentity =
    DEMO_RETAILER_DISCLOSED_IDENTITIES[request.targetPitchId]

  return (
    <Modal
      isOpen={Boolean(request)}
      onClose={onClose}
      eyebrow={request.id}
      title="Owner Consent Granted • Simulated Disclosure"
      subtitle={`${request.investorFirm} ↔ PROFILE #${request.targetPitchId}`}
      icon={<ShieldCheck className="w-5 h-5" />}
      size="md"
      borderTone="highlighted"
      closeLabel="Close simulated disclosure summary"
      footer={
        <Button variant="primary" size="md" onClick={onClose}>
          Close
        </Button>
      }
    >
      <div className="flex flex-wrap items-center gap-gutter-xs">
        <Badge variant="success">Owner Consent • Demo Disclosure</Badge>
        <Badge variant="neutral">No Legally Binding NDA</Badge>
      </div>

      <div className="rounded bg-surface-container-low border border-outline-variant p-gutter-md flex flex-col gap-gutter-sm">
        <span className="font-label text-label-sm text-on-surface-variant">
          SIMULATED DISCLOSED BUSINESS PROFILE (DEMO DATA)
        </span>
        {disclosedIdentity ? (
          <dl className="flex flex-col gap-gutter-xs">
            <div>
              <dt className="font-label text-label-sm text-on-surface-variant">
                Business Name
              </dt>
              <dd className="font-title text-title-md text-on-surface">
                {disclosedIdentity.legalStoreName}
              </dd>
            </div>
            <div>
              <dt className="font-label text-label-sm text-on-surface-variant">
                Owner &amp; City
              </dt>
              <dd className="font-body text-body-md text-on-surface">
                {disclosedIdentity.ownerAndCity}
              </dd>
            </div>
            <div>
              <dt className="font-label text-label-sm text-on-surface-variant">
                Sample Tax Reference
              </dt>
              <dd className="font-mono text-mono-md text-accent">
                {disclosedIdentity.sampleTaxReference}
              </dd>
            </div>
          </dl>
        ) : null}
      </div>

      <div className="rounded bg-surface-container-low border border-outline-variant p-gutter-md flex flex-col gap-gutter-xs">
        <span className="font-label text-label-sm text-on-surface-variant">
          PROPOSED DEAL TERMS ({request.consentRecordedDateLabel ?? 'Demo'})
        </span>
        <p className="font-title text-title-md text-on-surface tabular-nums">
          {request.proposedTermsSummary}
        </p>
        <p className="font-body text-body-md text-on-surface-variant">
          {request.thesis}
        </p>
      </div>

      <p className="font-label text-label-sm text-on-surface-variant">
        {viewerRole === 'investor'
          ? 'Demo Simulation Notice: In this frontend demo, this disclosure reflects simulated owner consent in local browser state. No legally binding NDA has been signed and no real messages are sent.'
          : 'Demo Simulation Notice: Granting consent updates local browser state only. Real e-signed NDAs, messaging, and document rooms will connect via authenticated Supabase backend services later.'}
      </p>
    </Modal>
  )
}
