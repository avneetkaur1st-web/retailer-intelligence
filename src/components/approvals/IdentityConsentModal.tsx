import { useId, useState } from 'react'
import type { RetailerPitchIdentity } from '../../context/marketplaceStore.ts'
import type { InvestorInterestRequest } from '../../types/marketplace.ts'
import { Button } from '../ui/Button.tsx'
import { Modal } from '../ui/Modal.tsx'

export interface IdentityConsentModalProps {
  request: InvestorInterestRequest | null
  retailerIdentity?: RetailerPitchIdentity | null
  onClose: () => void
  onConfirmConsent: (request: InvestorInterestRequest) => void
}

interface ConsentFormBodyProps {
  request: InvestorInterestRequest
  retailerIdentity?: RetailerPitchIdentity | null
  onClose: () => void
  onConfirmConsent: (request: InvestorInterestRequest) => void
}

function ConsentFormBody({
  request,
  retailerIdentity,
  onClose,
  onConfirmConsent,
}: ConsentFormBodyProps) {
  const checkboxId = useId()
  const [hasConsented, setHasConsented] = useState(false)
  const storeName = retailerIdentity?.legalName || retailerIdentity?.storeName || `Profile #${request.targetPitchId}`
  const ownerAndCity = retailerIdentity?.ownerAndCity || 'Authenticated store owner'

  return (
    <div className="flex flex-col gap-gutter-md">
      <div className="rounded bg-surface-container-low border border-outline-variant p-gutter-md flex flex-col gap-gutter-sm">
        <span className="font-label text-label-sm text-on-surface-variant">
          Business details to be disclosed to {request.investorFirm}
        </span>
        <dl className="flex flex-col gap-gutter-xs">
          <div>
            <dt className="font-label text-label-sm text-on-surface-variant">
              Business name
            </dt>
            <dd className="font-title text-title-md text-on-surface">
              {storeName}
            </dd>
          </div>
          <div>
            <dt className="font-label text-label-sm text-on-surface-variant">
              Owner and location
            </dt>
            <dd className="font-body text-body-md text-on-surface">
              {ownerAndCity}
            </dd>
          </div>
        </dl>
      </div>

      <div className="rounded-md bg-golden/60 p-gutter-md">
        <p className="font-body text-body-md text-on-surface">
          Consent notice: Confirming here updates local browser state only. It does NOT create, sign, or enforce a legally binding NDA and does NOT send real communications to the investor.
        </p>
      </div>

      <label
        htmlFor={checkboxId}
        className="rounded bg-surface-container-low border border-outline-variant p-gutter-md flex items-start gap-gutter-sm cursor-pointer hover:border-accent/60 transition-colors duration-state-change ease-state-change"
      >
        <input
          id={checkboxId}
          type="checkbox"
          checked={hasConsented}
          onChange={(e) => setHasConsented(e.target.checked)}
          className="mt-1 h-4 w-4 shrink-0 rounded border-outline-variant bg-surface-container text-primary focus:ring-2 focus:ring-accent cursor-pointer"
        />
        <span className="font-body text-body-md text-on-surface">
          I explicitly consent to reveal my store identity ({storeName}) to{' '}
          <strong>
            {request.investorName} ({request.investorFirm})
          </strong>
          .
        </span>
      </label>

      <div className="pt-gutter-sm border-t border-outline-variant flex flex-wrap items-center justify-end gap-gutter-sm">
        <Button variant="secondary" size="md" onClick={onClose}>
          Cancel
        </Button>
        <Button
          variant="primary"
          size="md"
          disabled={!hasConsented}
          onClick={() => onConfirmConsent(request)}
        >
          Confirm and share identity
        </Button>
      </div>
    </div>
  )
}

export function IdentityConsentModal({
  request,
  retailerIdentity,
  onClose,
  onConfirmConsent,
}: IdentityConsentModalProps) {
  if (!request) {
    return null
  }

  return (
    <Modal
      isOpen={Boolean(request)}
      onClose={onClose}
      eyebrow={`${request.id}, profile #${request.targetPitchId}`}
      title="Confirm identity reveal consent"
      subtitle={`${request.investorName}, ${request.investorFirm}`}
      size="md"
      borderTone="default"
      closeLabel="Cancel identity reveal consent"
    >
      <ConsentFormBody
        key={request.id}
        request={request}
        retailerIdentity={retailerIdentity}
        onClose={onClose}
        onConfirmConsent={onConfirmConsent}
      />
    </Modal>
  )
}
