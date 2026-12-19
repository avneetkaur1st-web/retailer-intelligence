import { Handshake, Store } from 'lucide-react'
import { useId } from 'react'
import type { UserRole } from '../../types/auth.ts'

export interface RoleSelectorProps {
  value: UserRole | null
  onChange: (role: UserRole) => void
  disabled?: boolean
  label?: string
  error?: string | null
}

interface RoleOptionConfig {
  readonly value: UserRole
  readonly title: string
  readonly description: string
  readonly icon: typeof Store
}

const ROLE_OPTIONS: readonly RoleOptionConfig[] = [
  {
    value: 'retailer',
    title: 'Retailer',
    description:
      'Store dashboard, inventory intelligence, AI co-pilot, schemes, and owner approvals.',
    icon: Store,
  },
  {
    value: 'investor',
    title: 'Investor',
    description:
      'Anonymized blind pitch deal discovery and tracking your submitted interests.',
    icon: Handshake,
  },
]

export function RoleSelector({
  value,
  onChange,
  disabled = false,
  label = 'Account Type',
  error = null,
}: RoleSelectorProps) {
  const groupName = useId()
  const errorId = useId()

  return (
    <fieldset
      disabled={disabled}
      aria-invalid={error ? true : undefined}
      aria-describedby={error ? errorId : undefined}
      className="flex flex-col gap-gutter-xs border-0 p-0 m-0 min-w-0"
    >
      <legend className="font-label text-label-sm text-on-surface mb-gutter-xs">
        {label}
      </legend>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
        {ROLE_OPTIONS.map((option) => {
          const isSelected = value === option.value
          const Icon = option.icon

          return (
            <label
              key={option.value}
              className={`rounded-md border p-gutter-md flex flex-col gap-gutter-xs transition-colors duration-state-change ease-state-change cursor-pointer focus-within:ring-2 focus-within:ring-accent ${
                disabled ? 'opacity-50 cursor-not-allowed' : ''
              } ${
                isSelected
                  ? 'bg-primary-container/55 border-electric-blue text-on-surface'
                  : 'bg-surface-container-low border-outline-variant text-on-surface-variant hover:border-accent/60 hover:text-on-surface'
              }`}
            >
              <div className="flex items-center justify-between gap-gutter-sm">
                <span className="inline-flex items-center gap-gutter-xs font-title text-title-md text-on-surface">
                  <Icon
                    className={`w-4 h-4 shrink-0 ${
                      isSelected ? 'text-accent' : 'text-on-surface-variant'
                    }`}
                    aria-hidden="true"
                  />
                  <span>{option.title}</span>
                </span>

                <input
                  type="radio"
                  name={groupName}
                  value={option.value}
                  checked={isSelected}
                  onChange={() => onChange(option.value)}
                  disabled={disabled}
                  className="h-4 w-4 shrink-0 accent-primary cursor-pointer"
                />
              </div>

              <span className="font-body text-xs text-on-surface-variant leading-relaxed">
                {option.description}
              </span>
            </label>
          )
        })}
      </div>

      {error ? (
        <p id={errorId} role="alert" className="font-label text-label-sm text-error">
          {error}
        </p>
      ) : null}
    </fieldset>
  )
}
