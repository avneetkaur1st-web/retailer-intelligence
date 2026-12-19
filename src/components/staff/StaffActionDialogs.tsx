// Small forms shared by payroll and expenses: an amount of money, a reason, or
// a plain confirmation.

import { useState, type ReactNode } from 'react'
import { useStaffSubmit } from '../../hooks/useStaffSubmit.ts'
import type { StaffResult } from '../../types/staff.ts'
import { formatPaiseInr, paiseToDecimalString } from '../../utils/money.ts'
import {
  checkAmount,
  checkOptional,
  checkPastDay,
  checkReason,
  indiaDay,
  MAX_REFERENCE_LENGTH,
  METHOD_LABELS,
  momentOn,
} from '../../utils/staffOperations.ts'
import { MAX_REASON_LENGTH } from '../../utils/staffValidation.ts'
import { Modal } from '../ui/Modal.tsx'
import { StaffForm, TextField } from './StaffFormFields.tsx'
import { SelectField } from './StaffPageParts.tsx'

export interface ActionDialogProps {
  onClose: () => void
  onSaved: (message: string) => void
  onStale: () => void
}

export interface MoneyRequest {
  readonly amountPaise: bigint
  readonly at: string
  /** True when `at` means now. */
  readonly isToday: boolean
  readonly method: string
  readonly reference: string | null
  readonly reason: string
}

interface MoneyDialogProps extends ActionDialogProps {
  eyebrow: string
  title: string
  description?: ReactNode
  submitLabel: string
  savedMessage: string
  dateLabel: string
  maxPaise: bigint
  /** The earliest allowed moment or calendar date. */
  earliest: string
  /** Left out for reversals, which go back the way the money came. */
  methods?: readonly string[]
  withReason?: boolean
  reasonPlaceholder?: string
  send: (idempotencyKey: string, request: MoneyRequest) => Promise<StaffResult<unknown>>
}

export function MoneyDialog({
  eyebrow, title, description, submitLabel, savedMessage, dateLabel, maxPaise, earliest, methods, withReason = false,
  reasonPlaceholder, send, onClose, onSaved, onStale,
}: MoneyDialogProps) {
  // Fixed while the form is open: a reload behind it must not change what a
  // retry sends.
  const [opened] = useState(() => ({ now: new Date().toISOString(), maxPaise, earliest }))
  const today = indiaDay(opened.now)
  const earliestMoment = opened.earliest.includes('T') ? opened.earliest : null
  const earliestDay = earliestMoment === null ? opened.earliest : indiaDay(earliestMoment)
  const [form, setForm] = useState(() => ({
    amount: paiseToDecimalString(maxPaise), day: today, method: '', reference: '', reason: '',
  }))
  const [errors, setErrors] = useState<Partial<Record<keyof typeof form, string>>>({})
  const { submit, error, isSubmitting } = useStaffSubmit(() => onSaved(savedMessage), onStale)
  const set = (key: keyof typeof form) => (value: string) => setForm((previous) => ({ ...previous, [key]: value }))
  const close = () => {
    if (!isSubmitting) onClose()
  }

  const onSubmit = () => {
    const amount = checkAmount(form.amount, opened.maxPaise)
    const day = checkPastDay(form.day, earliestDay, today)
    const reference = checkOptional(form.reference, MAX_REFERENCE_LENGTH)
    const reason = withReason ? checkReason(form.reason) : ({ ok: true, value: '' } as const)
    const method = methods && form.method === '' ? 'Choose how it was paid.' : undefined
    setErrors({
      amount: amount.ok ? undefined : amount.error,
      day: day.ok ? undefined : day.error,
      method,
      reference: reference.ok ? undefined : reference.error,
      reason: reason.ok ? undefined : reason.error,
    })
    if (!amount.ok || !day.ok || !reference.ok || !reason.ok || method) return
    void submit((key) =>
      send(key, {
        amountPaise: amount.value,
        at: momentOn(day.value, opened.now, earliestMoment),
        isToday: day.value === today,
        method: form.method,
        reference: reference.value,
        reason: reason.value,
      }),
    )
  }

  return (
    <Modal isOpen onClose={close} eyebrow={eyebrow} title={title} closeLabel={`Close ${title}`}>
      <StaffForm submitLabel={submitLabel} error={error} isSubmitting={isSubmitting} onCancel={close} onSubmit={onSubmit}>
        {description ? <p className="font-body text-body-md text-on-surface">{description}</p> : null}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-md">
          <TextField
            label="Amount (₹)" inputMode="decimal" value={form.amount} onChange={set('amount')} error={errors.amount}
            help={`Up to ${formatPaiseInr(opened.maxPaise)}.`} disabled={isSubmitting}
          />
          <TextField
            label={dateLabel} type="date" value={form.day} min={earliestDay} max={today} onChange={set('day')}
            error={errors.day} disabled={isSubmitting}
          />
          {methods ? (
            <>
              <SelectField
                label="Method" value={form.method} onChange={set('method')} error={errors.method} disabled={isSubmitting}
                options={[{ value: '', label: 'Choose...' }, ...methods.map((m) => ({ value: m, label: METHOD_LABELS[m] }))]}
              />
              <TextField
                label="Transaction reference (optional)" value={form.reference} onChange={set('reference')}
                maxLength={MAX_REFERENCE_LENGTH} error={errors.reference} disabled={isSubmitting} autoComplete="off"
              />
            </>
          ) : null}
        </div>
        {withReason ? (
          <TextField
            label="Reason" value={form.reason} onChange={set('reason')} maxLength={MAX_REASON_LENGTH} error={errors.reason}
            placeholder={reasonPlaceholder} disabled={isSubmitting}
          />
        ) : null}
      </StaffForm>
    </Modal>
  )
}

interface ReasonDialogProps extends ActionDialogProps {
  eyebrow: string
  title: string
  description: ReactNode
  submitLabel: string
  savedMessage: string
  send: (reason: string) => Promise<StaffResult<unknown>>
}

/** Voiding and withdrawing: the record stays, marked with a reason. */
export function ReasonDialog({ eyebrow, title, description, submitLabel, savedMessage, send, onClose, onSaved, onStale }: ReasonDialogProps) {
  const [reason, setReason] = useState('')
  const [reasonError, setReasonError] = useState<string>()
  const { submit, error, isSubmitting } = useStaffSubmit(() => onSaved(savedMessage), onStale)
  const close = () => {
    if (!isSubmitting) onClose()
  }
  return (
    <Modal isOpen onClose={close} eyebrow={eyebrow} title={title} closeLabel={`Close ${title}`}>
      <StaffForm
        submitLabel={submitLabel}
        submitVariant="danger-outline"
        error={error}
        isSubmitting={isSubmitting}
        onCancel={close}
        onSubmit={() => {
          const checked = checkReason(reason)
          setReasonError(checked.ok ? undefined : checked.error)
          if (checked.ok) void submit(() => send(checked.value))
        }}
      >
        <p className="font-body text-body-md text-on-surface">{description}</p>
        <TextField
          label="Reason" value={reason} onChange={setReason} maxLength={MAX_REASON_LENGTH} error={reasonError} disabled={isSubmitting}
        />
      </StaffForm>
    </Modal>
  )
}

interface ConfirmDialogProps extends ActionDialogProps {
  eyebrow: string
  title: string
  children: ReactNode
  submitLabel: string
  submitVariant?: 'primary' | 'danger-outline'
  savedMessage: string
  send: () => Promise<StaffResult<unknown>>
}

export function ConfirmDialog({
  eyebrow, title, children, submitLabel, submitVariant, savedMessage, send, onClose, onSaved, onStale,
}: ConfirmDialogProps) {
  const { submit, error, isSubmitting } = useStaffSubmit(() => onSaved(savedMessage), onStale)
  const close = () => {
    if (!isSubmitting) onClose()
  }
  return (
    <Modal isOpen onClose={close} eyebrow={eyebrow} title={title} closeLabel={`Close ${title}`}>
      <StaffForm
        submitLabel={submitLabel} submitVariant={submitVariant} error={error} isSubmitting={isSubmitting}
        onCancel={close} onSubmit={() => void submit(send)}
      >
        {children}
      </StaffForm>
    </Modal>
  )
}
