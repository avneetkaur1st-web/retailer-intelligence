import { Send } from 'lucide-react'
import { useId, useState } from 'react'
import type {
  AnonymizedPitchProfile,
  InvestorAccountProfile,
} from '../../types/marketplace.ts'
import { formatInr } from '../../utils/formatCurrency.ts'
import { Button } from '../ui/Button.tsx'
import { Modal } from '../ui/Modal.tsx'

export interface ExpressInterestModalProps {
  pitch: AnonymizedPitchProfile | null
  investor: InvestorAccountProfile
  onClose: () => void
  onSubmit: (payload: {
    pitch: AnonymizedPitchProfile
    proposedAmountInr: number
    thesis: string
  }) => void
}

interface ExpressInterestFormBodyProps {
  pitch: AnonymizedPitchProfile
  investor: InvestorAccountProfile
  onClose: () => void
  onSubmit: (payload: {
    pitch: AnonymizedPitchProfile
    proposedAmountInr: number
    thesis: string
  }) => void
}

function ExpressInterestFormBody({
  pitch,
  investor,
  onClose,
  onSubmit,
}: ExpressInterestFormBodyProps) {
  const amountId = useId()
  const thesisId = useId()
  const [amountInput, setAmountInput] = useState(
    String(pitch.defaultTicketAmountInr),
  )
  const [thesis, setThesis] = useState(
    `Interested in ${pitch.sectorTitle} (${pitch.raiseStructureLabel}). Requesting owner consent to review store metrics under simulated disclosure.`,
  )
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  const handleConfirm = () => {
    const parsedAmount = Number(amountInput)
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setErrorMessage('Enter a valid positive proposed capital amount in INR.')
      return
    }
    if (thesis.trim().length < 15) {
      setErrorMessage(
        'Please enter a brief investment thesis (at least 15 characters).',
      )
      return
    }

    setErrorMessage(null)
    onSubmit({
      pitch,
      proposedAmountInr: Math.round(parsedAmount),
      thesis: thesis.trim(),
    })
  }

  return (
    <div className="flex flex-col gap-gutter-md">
      <div className="rounded bg-surface-container-low border border-outline-variant p-gutter-md flex flex-col gap-gutter-xs">
        <span className="font-label text-label-sm text-on-surface-variant">
          DEMO INVESTOR ACCOUNT SENDING REQUEST
        </span>
        <p className="font-title text-title-md text-on-surface">
          {investor.contactName} • {investor.firmName}
        </p>
        <p className="font-body text-body-md text-on-surface-variant">
          Target Listing: {pitch.eyebrow} ({pitch.sectorTitle} • {pitch.coarseLocation})
        </p>
      </div>

      <div className="flex flex-col gap-gutter-xs">
        <label
          htmlFor={amountId}
          className="font-label text-label-sm text-on-surface"
        >
          Proposed Capital / Ticket Size (₹ INR — Illustrative)
        </label>
        <input
          id={amountId}
          type="number"
          min={100000}
          step={50000}
          value={amountInput}
          onChange={(e) => setAmountInput(e.target.value)}
          className="w-full h-10 rounded bg-surface-container-low border border-outline-variant px-gutter-md font-mono text-mono-md text-on-surface focus:outline-none focus:border-accent focus:ring-1 focus:ring-accent"
        />
        {Number.isFinite(Number(amountInput)) && Number(amountInput) > 0 ? (
          <span className="font-label text-label-sm text-accent tabular-nums">
            Formatted: {formatInr(Number(amountInput))} ({pitch.raiseStructureLabel})
          </span>
        ) : null}
      </div>

      <div className="flex flex-col gap-gutter-xs">
        <label
          htmlFor={thesisId}
          className="font-label text-label-sm text-on-surface"
        >
          Investment Thesis &amp; Proposed Terms
        </label>
        <textarea
          id={thesisId}
          rows={3}
          value={thesis}
          onChange={(e) => setThesis(e.target.value)}
          className="w-full rounded bg-surface-container-low border border-outline-variant p-gutter-md font-body text-body-md text-on-surface focus:outline-none focus:border-accent focus:ring-1 focus:ring-accent"
        />
      </div>

      {errorMessage ? (
        <p role="alert" className="font-label text-label-sm text-error">
          {errorMessage}
        </p>
      ) : null}

      <p className="font-label text-label-sm text-on-surface-variant">
        Simulated Demo Action: Submitting adds this request to local browser state only. The retailer’s identity remains hidden unless the owner explicitly grants consent.
      </p>

      <div className="pt-gutter-sm border-t border-outline-variant flex flex-wrap items-center justify-end gap-gutter-sm">
        <Button variant="secondary" size="md" onClick={onClose}>
          Cancel
        </Button>
        <Button
          variant="primary"
          size="md"
          leftIcon={<Send className="w-4 h-4" />}
          onClick={handleConfirm}
        >
          Submit Demo Interest
        </Button>
      </div>
    </div>
  )
}

export function ExpressInterestModal({
  pitch,
  investor,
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
      eyebrow={pitch.eyebrow}
      title="Express Investor Interest"
      subtitle={`${pitch.sectorTitle} • ${pitch.raiseAmountLabel}`}
      size="md"
      borderTone="highlighted"
      closeLabel={`Cancel expressing interest in ${pitch.eyebrow}`}
    >
      <ExpressInterestFormBody
        key={pitch.id}
        pitch={pitch}
        investor={investor}
        onClose={onClose}
        onSubmit={onSubmit}
      />
    </Modal>
  )
}
