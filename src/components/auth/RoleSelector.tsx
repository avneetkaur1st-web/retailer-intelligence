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
    description: 'I run a shop',
    icon: Store,
  },
  {
    value: 'investor',
    title: 'Investor',
    description: 'I want to fund shops',
    icon: Handshake,
  },
]

export function RoleSelector({
  value,
  onChange,
  disabled = false,
  label = 'Which one are you?',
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
      <legend className="font-body text-body-lg text-on-surface-variant mb-gutter-md">
        {label}
      </legend>

      <div className="grid grid-cols-2 gap-gutter-sm sm:gap-gutter-md">
        {ROLE_OPTIONS.map((option) => {
          const isSelected = value === option.value
          const Icon = option.icon

          return (
            <label
              key={option.value}
              className={`min-w-0 rounded-lg border-2 px-gutter-md py-gutter-md sm:px-[18px] flex flex-col items-start transition-colors duration-state-change ease-state-change focus-within:ring-2 focus-within:ring-accent focus-within:ring-offset-2 focus-within:ring-offset-surface ${
                disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'
              } ${
                isSelected
                  ? 'bg-golden border-chocolate'
                  : 'bg-cream border-cream hover:border-outline'
              }`}
            >
              <input
                type="radio"
                name={groupName}
                value={option.value}
                checked={isSelected}
                onChange={() => onChange(option.value)}
                disabled={disabled}
                className="sr-only"
              />
              <Icon className="w-6 h-6 shrink-0" aria-hidden="true" />
              <span className="mt-gutter-md font-headline text-[19px] sm:text-headline-sm font-bold">
                {option.title}
              </span>
              <span className="font-body text-body-md">{option.description}</span>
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
