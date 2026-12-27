import { useId, type InputHTMLAttributes, type ReactNode } from 'react'
import type { StaffError } from '../../types/staff.ts'
import { Button } from '../ui/Button.tsx'
import { StatusBanner } from '../ui/StatusBanner.tsx'

const INPUT_CLASSES =
  'w-full h-10 rounded bg-surface-container-low border px-gutter-md text-body-md text-on-surface placeholder:text-on-surface-variant focus:outline-none focus:border-accent focus:ring-1 focus:ring-accent transition-colors duration-state-change ease-state-change disabled:opacity-50 disabled:cursor-not-allowed'

interface TextFieldProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value'> {
  label: string
  value: string
  onChange: (value: string) => void
  error?: string
  help?: string
}

export function TextField({ label, value, onChange, error, help, ...rest }: TextFieldProps) {
  const id = useId()
  const noteId = `${id}-note`
  const note = error ?? help
  return (
    <div className="flex flex-col gap-gutter-xs min-w-0">
      <label htmlFor={id} className="font-label text-label-sm text-on-surface">
        {label}
      </label>
      <input
        {...rest}
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={note ? noteId : undefined}
        className={`${INPUT_CLASSES} ${error ? 'border-error' : 'border-outline-variant'}`}
      />
      {note ? (
        <p
          id={noteId}
          className={`font-body text-body-sm ${error ? 'text-error' : 'text-on-surface-variant'}`}
        >
          {note}
        </p>
      ) : null}
    </div>
  )
}

interface DeductionsFieldProps {
  checked: boolean
  onChange: (checked: boolean) => void
  disabled: boolean
}

export function DeductionsField({ checked, onChange, disabled }: DeductionsFieldProps) {
  return (
    <label className="flex items-start gap-gutter-sm font-body text-body-md text-on-surface cursor-pointer">
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
        className="mt-1 w-4 h-4 shrink-0 accent-accent"
      />
      <span>
        Deduct pay for approved unpaid absences
        <span className="block text-body-sm text-on-surface-variant">
          When off, the full monthly salary is paid whatever the attendance.
        </span>
      </span>
    </label>
  )
}

interface StaffFormProps {
  onSubmit: () => void
  onCancel: () => void
  error: StaffError | null
  isSubmitting: boolean
  submitLabel: string
  submitVariant?: 'primary' | 'danger-outline'
  /** Fields still missing or wrong; saving is off while there are any. */
  invalidFields?: readonly string[]
  children: ReactNode
}

export function StaffForm({
  onSubmit,
  onCancel,
  error,
  isSubmitting,
  submitLabel,
  submitVariant = 'primary',
  invalidFields = [],
  children,
}: StaffFormProps) {
  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        onSubmit()
      }}
      className="flex flex-col gap-gutter-md"
    >
      {children}
      {error ? <StatusBanner tone="error" description={error.message} /> : null}
      {invalidFields.length > 0 ? (
        <p role="status" className="font-body text-body-sm text-on-surface-variant">
          To save, complete: {invalidFields.join(', ')}.
        </p>
      ) : null}
      <div className="flex flex-wrap items-center justify-end gap-gutter-sm pt-gutter-sm border-t border-outline-variant">
        <Button variant="secondary" disabled={isSubmitting} onClick={onCancel}>
          Cancel
        </Button>
        <Button
          type="submit"
          variant={submitVariant}
          isLoading={isSubmitting}
          loadingText="Saving…"
          disabled={invalidFields.length > 0}
        >
          {submitLabel}
        </Button>
      </div>
    </form>
  )
}
