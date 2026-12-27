import { Eye, EyeOff } from 'lucide-react'
import { useId } from 'react'
import type { InputHTMLAttributes } from 'react'

export const AUTH_CONTROL_CLASSES =
  'w-full h-[46px] rounded bg-surface-container-low border border-outline-variant px-gutter-md text-[16px] text-on-surface placeholder:text-on-surface-variant focus:outline-none focus:border-accent focus:ring-1 focus:ring-accent transition-colors duration-state-change ease-state-change disabled:opacity-50 disabled:cursor-not-allowed'

const LABEL_CLASSES = 'font-label text-label-md text-on-surface'

interface TextFieldProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, 'id' | 'onChange' | 'className'> {
  label: string
  onValueChange: (value: string) => void
  error?: string
}

export function TextField({ label, onValueChange, error, ...inputProps }: TextFieldProps) {
  const id = useId()

  return (
    <div className="flex min-w-0 flex-col gap-gutter-sm">
      <label htmlFor={id} className={LABEL_CLASSES}>
        {label}
      </label>
      <input
        {...inputProps}
        id={id}
        onChange={(e) => onValueChange(e.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        className={`${AUTH_CONTROL_CLASSES} ${error ? 'border-error!' : ''}`}
      />
      {error ? (
        <p id={`${id}-error`} className="font-body text-body-sm text-error">
          {error}
        </p>
      ) : null}
    </div>
  )
}

interface PasswordFieldProps extends Omit<TextFieldProps, 'type'> {
  isVisible: boolean
  onToggleVisible: () => void
  /** Used in the show/hide button name, e.g. "Show confirm password". */
  toggleName?: string
}

export function PasswordField({
  label,
  onValueChange,
  isVisible,
  onToggleVisible,
  toggleName = 'password',
  ...inputProps
}: PasswordFieldProps) {
  const id = useId()

  return (
    <div className="flex min-w-0 flex-col gap-gutter-sm">
      <label htmlFor={id} className={LABEL_CLASSES}>
        {label}
      </label>
      <div className="relative">
        <input
          {...inputProps}
          id={id}
          type={isVisible ? 'text' : 'password'}
          onChange={(e) => onValueChange(e.target.value)}
          className={`${AUTH_CONTROL_CLASSES} pr-12!`}
        />
        <button
          type="button"
          onClick={onToggleVisible}
          aria-label={`${isVisible ? 'Hide' : 'Show'} ${toggleName}`}
          className="absolute right-2 top-1/2 -translate-y-1/2 p-2 rounded text-on-surface-variant hover:text-on-surface cursor-pointer"
        >
          {isVisible ? (
            <EyeOff className="w-4 h-4" aria-hidden="true" />
          ) : (
            <Eye className="w-4 h-4" aria-hidden="true" />
          )}
        </button>
      </div>
    </div>
  )
}
