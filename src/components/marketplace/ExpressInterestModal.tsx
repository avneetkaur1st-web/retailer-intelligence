import { useId, useRef, useState } from 'react'
import type { PublishedBlindPitch } from '../../types/marketplace.ts'
import { formatInr } from '../../utils/formatCurrency.ts'
import { Button } from '../ui/Button.tsx'
import { Modal } from '../ui/Modal.tsx'

export interface ExpressInterestSubmitPayload {
  readonly idempotencyKey: string
  readonly pitch: PublishedBlindPitch
  readonly proposedAmountInr: number
  readonly thesis: string
}

export interface ExpressInterestModalProps {
  pitch: PublishedBlindPitch | null
  investorName: string
  investorFirm: string
  isSubmitting?: boolean
  serverError?: string | null
  onClose: () => void
  onSubmit: (payload: ExpressInterestSubmitPayload) => void
}

interface ExpressInterestFormBodyProps {
  pitch: PublishedBlindPitch
  investorName: string
  investorFirm: string
  isSubmitting: boolean
  serverError: string | null
  onClose: () => void
  onSubmit: (payload: ExpressInterestSubmitPayload) => void
}

function ExpressInterestFormBody({
  pitch,
  investorName,
  investorFirm,
  isSubmitting,
  serverError,
  onClose,
  onSubmit,
}: ExpressInterestFormBodyProps) {
  const amountId = useId()
  const thesisId = useId()
  const [amountInput, setAmountInput] = useState(
    String(pitch.defaultTicketAmountInr),
  )
  const [thesis, setThesis] = useState(
    `Interested in ${pitch.sectorTitle} (${pitch.raiseStructureLabel}). Requesting owner approval to review verified store metrics and identity.`,
  )
  const [validationError, setValidationError] = useState<string | null>(null)

  // Stable idempotency key per distinct (amount, thesis) attempt so retries after network/unconfirmed errors safely replay.
  const attemptRef = useRef<{
    signature: string
    key: string
  } | null>(null)

  const handleConfirm = () => {
    const parsedAmount = Number(amountInput)
    if (
      !Number.isFinite(parsedAmount) ||
      parsedAmount < 50_000 ||
      parsedAmount > 500_000_000
    ) {
      setValidationError(
        'Enter a proposed capital amount between ₹50,000 and ₹50,00,00,000.',
      )
      return
    }
    const trimmedThesis = thesis.trim()
    if (trimmedThesis.length < 15 || trimmedThesis.length > 1000) {
      setValidationError(
        'Please enter an investment thesis between 15 and 1000 characters.',
      )
      return
    }

    setValidationError(null)
    const roundedAmount = Math.round(parsedAmount * 100) / 100
    const signature = `${pitch.id}|${roundedAmount}|${trimmedThesis}`
    if (!attemptRef.current || attemptRef.current.signature !== signature) {
      attemptRef.current = {
        signature,
        key: crypto.randomUUID(),
      }
    }

    onSubmit({
      idempotencyKey: attemptRef.current.key,
      pitch,
      proposedAmountInr: roundedAmount,
      thesis: trimmedThesis,
    })
  }

  const displayError = validationError ?? serverError

  return (
    <div className="flex flex-col gap-gutter-md">
      <div className="border-t border-outline-variant pt-gutter-md flex flex-col gap-gutter-xs">
        <span className="font-label text-label-sm text-on-surface-variant">
          Investor account sending this request
        </span>
        <p className="font-title text-title-md text-on-surface">
          {investorName}, {investorFirm}
        </p>
        <p className="font-body text-body-md text-on-surface-variant">
          Target listing: {pitch.pitchCode} ({pitch.sectorTitle},{' '}
          {pitch.coarseLocation})
        </p>
      </div>

      <div className="flex flex-col gap-gutter-xs">
        <label
          htmlFor={amountId}
          className="font-label text-label-sm text-on-surface"
        >
          Proposed capital / ticket size (₹ INR)
        </label>
        <input
          id={amountId}
          type="number"
          min={50000}
          max={500000000}
          step={10000}
          disabled={isSubmitting}
          value={amountInput}
          onChange={(e) => setAmountInput(e.target.value)}
          className="w-full h-10 rounded bg-surface-container-low border border-outline-variant px-gutter-md font-body text-body-md tabular-nums text-on-surface focus:outline-none focus:border-accent focus:ring-1 focus:ring-accent"
        />
        {Number.isFinite(Number(amountInput)) && Number(amountInput) > 0 ? (
          <span className="font-label text-label-sm text-on-surface tabular-nums">
            Formatted: {formatInr(Number(amountInput))} (
            {pitch.raiseStructureLabel})
          </span>
        ) : null}
      </div>

      <div className="flex flex-col gap-gutter-xs">
        <label
          htmlFor={thesisId}
          className="font-label text-label-sm text-on-surface"
        >
          Investment thesis and proposed terms
        </label>
        <textarea
          id={thesisId}
          rows={3}
          disabled={isSubmitting}
          value={thesis}
          onChange={(e) => setThesis(e.target.value)}
          className="w-full rounded bg-surface-container-low border border-outline-variant p-gutter-md font-body text-body-md text-on-surface focus:outline-none focus:border-accent focus:ring-1 focus:ring-accent"
        />
      </div>

      {displayError ? (
        <p role="alert" className="font-label text-label-sm text-error">
          {displayError}
        </p>
      ) : null}

      <p className="font-label text-label-sm text-on-surface-variant">
        Submitting records your interest securely for the shop owner to review.
        The retailer&apos;s business identity and contact details remain hidden
        unless the owner explicitly grants consent.
      </p>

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
          disabled={isSubmitting}
          onClick={handleConfirm}
        >
          {isSubmitting ? 'Submitting…' : 'Submit interest request'}
        </Button>
      </div>
    </div>
  )
}

export function ExpressInterestModal({
  pitch,
  investorName,
  investorFirm,
  isSubmitting = false,
  serverError = null,
  onClose,
  onSubmit,
}: ExpressInterestModalProps) {
  if (!pitch) {
    return null
  }

  return (
    <Modal
      isOpen={Boolean(pitch)}
      onClose={onClose}
      eyebrow={`Pitch ${pitch.pitchCode}`}
      title="Express investor interest"
      subtitle={`${pitch.sectorTitle}, Raising ${formatInr(pitch.raiseAmountInr)}`}
      size="md"
      borderTone="default"
      closeLabel={`Cancel expressing interest in ${pitch.pitchCode}`}
    >
      <ExpressInterestFormBody
        key={pitch.id}
        pitch={pitch}
        investorName={investorName}
        investorFirm={investorFirm}
        isSubmitting={isSubmitting}
        serverError={serverError}
        onClose={onClose}
        onSubmit={onSubmit}
      />
    </Modal>
  )
}
