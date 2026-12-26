import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase.ts'
import {
  asMarketplaceClient,
  getDisclosedPitchIdentity,
} from '../../services/marketplaceService.ts'
import type {
  DisclosedPitchIdentity,
  InvestorSubmittedInterestRecord,
  PersistentInterestRequest,
} from '../../types/marketplace.ts'
import { formatMarketplaceDate } from '../../utils/marketplaceDisplay.ts'
import { Badge } from '../ui/Badge.tsx'
import { Button } from '../ui/Button.tsx'
import { Modal } from '../ui/Modal.tsx'

export interface DisclosedIdentityModalProps {
  request: PersistentInterestRequest | InvestorSubmittedInterestRecord | null
  viewerRole: 'investor' | 'retailer'
  onClose: () => void
}

interface DisclosedIdentityModalBodyProps {
  request: PersistentInterestRequest | InvestorSubmittedInterestRecord
  viewerRole: 'investor' | 'retailer'
  onClose: () => void
}

function DisclosedIdentityModalBody({
  request,
  viewerRole,
  onClose,
}: DisclosedIdentityModalBodyProps) {
  const isApproved = request.status === 'approved_disclosure'
  const [identity, setIdentity] = useState<DisclosedPitchIdentity | null>(null)
  const [isLoading, setIsLoading] = useState(isApproved)
  const [errorMessage, setErrorMessage] = useState<string | null>(
    isApproved
      ? null
      : 'Disclosed business identity is not available until the owner approves and records explicit consent.',
  )
  const [reloadTick, setReloadTick] = useState(0)

  useEffect(() => {
    if (!isApproved) return
    let cancelled = false
    void getDisclosedPitchIdentity(asMarketplaceClient(supabase), request.id).then(
      (result) => {
        if (cancelled) return
        if (result.ok) {
          setIdentity(result.value)
          setErrorMessage(null)
        } else {
          setIdentity(null)
          setErrorMessage(result.error.message)
        }
        setIsLoading(false)
      },
    )
    return () => {
      cancelled = true
    }
  }, [isApproved, request.id, reloadTick])

  const handleRetry = () => {
    setIsLoading(true)
    setErrorMessage(null)
    setIdentity(null)
    setReloadTick((t) => t + 1)
  }

  const locationLine = [identity?.city, identity?.state]
    .filter(Boolean)
    .join(', ')

  return (
    <Modal
      isOpen
      onClose={onClose}
      eyebrow={`Pitch ${request.pitchCode}`}
      title="Verified disclosed business identity"
      subtitle={`${request.investorFirm} · ${request.targetPitchTitle}`}
      size="md"
      borderTone="default"
      closeLabel="Close disclosed identity details"
      footer={
        <div className="flex flex-wrap items-center justify-end gap-gutter-sm">
          {errorMessage && isApproved ? (
            <Button variant="secondary" size="md" onClick={handleRetry}>
              Retry
            </Button>
          ) : null}
          <Button variant="primary" size="md" onClick={onClose}>
            Close
          </Button>
        </div>
      }
    >
      <div className="flex flex-wrap items-center gap-gutter-xs">
        <Badge variant="success">Owner consent recorded</Badge>
        {identity ? (
          <Badge variant="neutral">
            Consent {identity.consentVersion} ·{' '}
            {formatMarketplaceDate(identity.consentGrantedAt)}
          </Badge>
        ) : null}
      </div>

      <div className="border-t border-outline-variant pt-gutter-md flex flex-col gap-gutter-sm">
        <span className="font-label text-label-sm text-on-surface-variant">
          Server-verified business details
        </span>

        {isLoading ? (
          <p className="font-body text-body-md text-on-surface-variant">
            Loading verified business identity…
          </p>
        ) : errorMessage ? (
          <p role="alert" className="font-body text-body-md text-error">
            {errorMessage}
          </p>
        ) : identity ? (
          <dl className="flex flex-col gap-gutter-xs">
            <div>
              <dt className="font-label text-label-sm text-on-surface-variant">
                Store name
              </dt>
              <dd className="font-title text-title-md text-on-surface">
                {identity.storeName}
              </dd>
            </div>
            {identity.legalName ? (
              <div>
                <dt className="font-label text-label-sm text-on-surface-variant">
                  Legal name
                </dt>
                <dd className="font-body text-body-md text-on-surface">
                  {identity.legalName}
                </dd>
              </div>
            ) : null}
            {identity.ownerName ? (
              <div>
                <dt className="font-label text-label-sm text-on-surface-variant">
                  Owner
                </dt>
                <dd className="font-body text-body-md text-on-surface">
                  {identity.ownerName}
                </dd>
              </div>
            ) : null}
            {locationLine ? (
              <div>
                <dt className="font-label text-label-sm text-on-surface-variant">
                  Location
                </dt>
                <dd className="font-body text-body-md text-on-surface">
                  {locationLine}
                </dd>
              </div>
            ) : null}
            {identity.address ? (
              <div>
                <dt className="font-label text-label-sm text-on-surface-variant">
                  Address
                </dt>
                <dd className="font-body text-body-md text-on-surface">
                  {identity.address}
                </dd>
              </div>
            ) : null}
            {identity.contactEmail ? (
              <div>
                <dt className="font-label text-label-sm text-on-surface-variant">
                  Contact email
                </dt>
                <dd className="font-body text-body-md text-on-surface break-all">
                  {identity.contactEmail}
                </dd>
              </div>
            ) : null}
            {identity.contactPhone ? (
              <div>
                <dt className="font-label text-label-sm text-on-surface-variant">
                  Contact phone
                </dt>
                <dd className="font-body text-body-md text-on-surface tabular-nums">
                  {identity.contactPhone}
                </dd>
              </div>
            ) : null}
          </dl>
        ) : null}
      </div>

      <div className="border-t border-outline-variant pt-gutter-md flex flex-col gap-gutter-xs">
        <span className="font-label text-label-sm text-on-surface-variant">
          Proposed deal terms (decided {formatMarketplaceDate(request.decidedAt)})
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
          ? 'This business identity was disclosed after the shop owner recorded explicit consent. Treat all contact details as confidential.'
          : 'This is the exact business identity disclosed to the approved investor under your recorded consent.'}
      </p>
    </Modal>
  )
}

export function DisclosedIdentityModal({
  request,
  viewerRole,
  onClose,
}: DisclosedIdentityModalProps) {
  if (!request) {
    return null
  }
  return (
    <DisclosedIdentityModalBody
      key={request.id}
      request={request}
      viewerRole={viewerRole}
      onClose={onClose}
    />
  )
}
