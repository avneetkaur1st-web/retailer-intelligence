import { ChevronDown } from 'lucide-react'
import { useId } from 'react'
import type { SelectHTMLAttributes } from 'react'

export interface SelectOption<T extends string = string> {
  value: T
  label: string
}

export interface SelectInputProps<T extends string = string>
  extends Omit<
    SelectHTMLAttributes<HTMLSelectElement>,
    'value' | 'onChange'
  > {
  label: string
  hideLabel?: boolean
  layout?: 'inline' | 'stacked'
  options: readonly SelectOption<T>[]
  value: T
  onChange: (value: T) => void
  containerClassName?: string
}

export function SelectInput<T extends string>({
  label,
  hideLabel = false,
  layout = 'inline',
  options,
  value,
  onChange,
  id,
  disabled = false,
  containerClassName = '',
  className = '',
  ...rest
}: SelectInputProps<T>) {
  const generatedId = useId()
  const selectId = id ?? generatedId
  const layoutClass =
    layout === 'stacked'
      ? 'flex flex-col items-stretch gap-gutter-xs'
      : 'flex items-center gap-gutter-sm'

  return (
    <div
      className={`min-w-0 ${layoutClass} ${containerClassName}`.trim()}
    >
      <label
        htmlFor={selectId}
        className={
          hideLabel
            ? 'sr-only'
            : 'font-label text-label-sm text-on-surface-variant shrink-0'
        }
      >
        {label}
      </label>
      <div className="relative flex-1 min-w-0">
        <select
          id={selectId}
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value as T)}
          className={`w-full h-10 appearance-none truncate rounded bg-surface-container-low border border-outline-variant pl-gutter-md pr-9 text-body-md text-on-surface focus:outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent transition-colors duration-state-change ease-state-change disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer ${className}`.trim()}
          {...rest}
        >
          {options.map((option) => (
            <option
              key={option.value}
              value={option.value}
              className="bg-surface-container text-on-surface"
            >
              {option.label}
            </option>
          ))}
        </select>
        <ChevronDown
          className="w-4 h-4 text-on-surface-variant pointer-events-none absolute right-3 top-1/2 -translate-y-1/2"
          aria-hidden="true"
        />
      </div>
    </div>
  )
}
