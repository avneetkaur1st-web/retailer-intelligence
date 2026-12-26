import { useId, useState } from 'react'
import type { RetailerPitchIdentity } from '../../context/marketplaceStore.ts'
import type {
  InvestorInterestRequest,
  PersistentInterestRequest,
} from '../../types/marketplace.ts'
import { Button } from '../ui/Button.tsx'
import { Modal } from '../ui/Modal.tsx'

type ConsentRequestLike = PersistentInterestRequest | InvestorInterestRequest

export interface IdentityConsentModalProps<
  TRequest extends ConsentRequestLike = PersistentInterestRequest,
> {
  request: TRequest | null
  retailerIdentity?: RetailerPitchIdentity | null
  isSubmitting?: boolean
  errorMessage?: string | null
  onClose: () => void
  onConfirmConsent: (request: TRequest) => void
}

function getPitchLabel(request: ConsentRequestLike): string {
  return 'pitchCode' in request ? request.pitchCode : request.targetPitchId
}

interface ConsentFormBodyProps<TRequest extends ConsentRequestLike> {
  request: TRequest
  retailerIdentity?: RetailerPitchIdentity | null
  isSubmitting: boolean
  errorMessage: string | null
  onClose: () => void
  onConfirmConsent: (request: TRequest) => void
}

function ConsentFormBody<TRequest extends ConsentRequestLike>({
  request,
  retailerIdentity,
  isSubmitting,
  errorMessage,
  onClose,
  onConfirmConsent,
}: ConsentFormBodyProps<TRequest>) {
  const checkboxId = useId()
  const [hasConsented, setHasConsented] = useState(false)
  const pitchLabel = getPitchLabel(request)
  const storeName =
    retailerIdentity?.legalName ||
    retailerIdentity?.storeName ||
    `Profile #${pitchLabel}`
  const ownerAndCity =
    retailerIdentity?.ownerAndCity || 'Authenticated store owner'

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
          Persistent disclosure notice: Confirming records your explicit owner
          consent in the database and authorizes this investor to view your
          verified business identity and contact details. Once recorded, this
          decision cannot be reversed.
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
          disabled={isSubmitting}
          onChange={(e) => setHasConsented(e.target.checked)}
          className="mt-1 h-4 w-4 shrink-0 rounded border-outline-variant bg-surface-container text-primary focus:ring-2 focus:ring-accent cursor-pointer"
        />
        <span className="font-body text-body-md text-on-surface">
          I explicitly authorize disclosing my verified business identity (
          {storeName}) and contact details to{' '}
          <strong>
            {request.investorName} ({request.investorFirm})
          </strong>
          .
        </span>
      </label>

      {errorMessage ? (
        <p role="alert" className="font-label text-label-sm text-error">
          {errorMessage}
        </p>
      ) : null}

      <div className="pt-gutter-sm border-t border-outline-variant flex flex-wrap items-center justify-end gap-gutter-sm">
        <Button
          variant="secondary"
          size="md"
          disabled={isSubmitting}
          onClick={onClose}
        >
          Cancel
        </Button>
        <Button
          variant="primary"
          size="md"
          disabled={!hasConsented || isSubmitting}
          onClick={() => onConfirmConsent(request)}
        >
          {isSubmitting ? 'Recording consent…' : 'Confirm and share identity'}
        </Button>
      </div>
    </div>
  )
}

export function IdentityConsentModal<
  TRequest extends ConsentRequestLike = PersistentInterestRequest,
>({
  request,
  retailerIdentity,
  isSubmitting = false,
  errorMessage = null,
  onClose,
  onConfirmConsent,
}: IdentityConsentModalProps<TRequest>) {
  if (!request) {
    return null
  }

  const pitchLabel = getPitchLabel(request)

  return (
    <Modal
      isOpen={Boolean(request)}
      onClose={onClose}
      eyebrow={`Pitch #${pitchLabel}`}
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
        isSubmitting={isSubmitting}
        errorMessage={errorMessage}
        onClose={onClose}
        onConfirmConsent={onConfirmConsent}
      />
    </Modal>
  )
}
