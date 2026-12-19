import { Search, X } from 'lucide-react'
import { useId } from 'react'
import type { InputHTMLAttributes } from 'react'

export interface SearchInputProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'type' | 'value'> {
  value: string
  onChange: (value: string) => void
  onClear?: () => void
  label?: string
}

export function SearchInput({
  value,
  onChange,
  onClear,
  label = 'Search',
  placeholder = 'Search...',
  disabled = false,
  id,
  className = '',
  ...rest
}: SearchInputProps) {
  const generatedId = useId()
  const inputId = id ?? generatedId

  const handleClear = () => {
    onChange('')
    onClear?.()
  }

  return (
    <div className={`relative flex-1 min-w-[220px] max-w-sm ${className}`.trim()}>
      <label htmlFor={inputId} className="sr-only">
        {label}
      </label>
      <Search
        className="w-4 h-4 text-on-surface-variant pointer-events-none absolute left-3 top-1/2 -translate-y-1/2"
        aria-hidden="true"
      />
      <input
        id={inputId}
        type="search"
        value={value}
        disabled={disabled}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        className="w-full h-10 pl-10 pr-9 rounded bg-surface-container border border-outline-variant text-body-md text-on-surface placeholder:text-on-surface-variant focus:outline-none focus:border-accent focus:ring-1 focus:ring-accent transition-colors duration-state-change ease-state-change disabled:opacity-50 disabled:cursor-not-allowed"
        {...rest}
      />
      {value && !disabled ? (
        <button
          type="button"
          onClick={handleClear}
          aria-label="Clear search"
          className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded text-on-surface-variant hover:text-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent cursor-pointer"
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      ) : null}
    </div>
  )
}
