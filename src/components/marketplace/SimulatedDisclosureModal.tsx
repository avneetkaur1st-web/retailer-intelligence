import type { RetailerPitchIdentity } from '../../context/marketplaceStore.ts'
import { DEMO_RETAILER_DISCLOSED_IDENTITIES } from '../../data/marketplaceData.ts'
import type { InvestorInterestRequest } from '../../types/marketplace.ts'
import { Badge } from '../ui/Badge.tsx'
import { Button } from '../ui/Button.tsx'
import { Modal } from '../ui/Modal.tsx'

export interface SimulatedDisclosureModalProps {
  request: InvestorInterestRequest | null
  viewerRole: 'investor' | 'retailer'
  retailerIdentity?: RetailerPitchIdentity | null
  onClose: () => void
}

export function SimulatedDisclosureModal({
  request,
  viewerRole,
  retailerIdentity,
  onClose,
}: SimulatedDisclosureModalProps) {
  if (!request) {
    return null
  }

  const demoIdentity =
    viewerRole === 'investor'
      ? DEMO_RETAILER_DISCLOSED_IDENTITIES[request.targetPitchId]
      : undefined
  const legalStoreName =
    retailerIdentity?.legalName ||
    retailerIdentity?.storeName ||
    demoIdentity?.legalStoreName
  const ownerAndCity =
    retailerIdentity?.ownerAndCity || demoIdentity?.ownerAndCity
  const sampleTaxReference = demoIdentity?.sampleTaxReference

  return (
    <Modal
      isOpen={Boolean(request)}
      onClose={onClose}
      eyebrow={request.id}
      title="Owner consent granted, simulated disclosure"
      subtitle={`${request.investorFirm} and profile #${request.targetPitchId}`}
      size="md"
      borderTone="default"
      closeLabel="Close simulated disclosure summary"
      footer={
        <Button variant="primary" size="md" onClick={onClose}>
          Close
        </Button>
      }
    >
      <div className="flex flex-wrap items-center gap-gutter-xs">
        <Badge variant="success">Owner consent, demo disclosure</Badge>
        <Badge variant="neutral">No legally binding NDA</Badge>
      </div>

      <div className="border-t border-outline-variant pt-gutter-md flex flex-col gap-gutter-sm">
        <span className="font-label text-label-sm text-on-surface-variant">
          Disclosed business profile
        </span>
        {legalStoreName ? (
          <dl className="flex flex-col gap-gutter-xs">
            <div>
              <dt className="font-label text-label-sm text-on-surface-variant">
                Business name
              </dt>
              <dd className="font-title text-title-md text-on-surface">
                {legalStoreName}
              </dd>
            </div>
            {ownerAndCity ? (
              <div>
                <dt className="font-label text-label-sm text-on-surface-variant">
                  Owner and city
                </dt>
                <dd className="font-body text-body-md text-on-surface">
                  {ownerAndCity}
                </dd>
              </div>
            ) : null}
            {sampleTaxReference ? (
              <div>
                <dt className="font-label text-label-sm text-on-surface-variant">
                  Sample tax reference
                </dt>
                <dd className="font-mono text-mono-md text-on-surface break-all">
                  {sampleTaxReference}
                </dd>
              </div>
            ) : null}
          </dl>
        ) : null}
      </div>

      <div className="border-t border-outline-variant pt-gutter-md flex flex-col gap-gutter-xs">
        <span className="font-label text-label-sm text-on-surface-variant">
          Proposed deal terms ({request.consentRecordedDateLabel ?? 'Demo'})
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
          ? 'Demo simulation notice: In this frontend demo, this disclosure reflects simulated owner consent in local browser state. No legally binding NDA has been signed and no real messages are sent.'
          : 'Demo simulation notice: Granting consent updates local browser state only. Real e-signed NDAs, messaging, and document rooms will connect via authenticated Supabase backend services later.'}
      </p>
    </Modal>
  )
}
