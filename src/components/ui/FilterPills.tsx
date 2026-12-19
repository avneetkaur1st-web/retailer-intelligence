export interface FilterOption<T extends string = string> {
  value: T
  label: string
  count?: number
}

export interface FilterPillsProps<T extends string = string> {
  options: readonly FilterOption<T>[]
  value: T
  onChange: (value: T) => void
  ariaLabel: string
  inactiveSurface?: 'default' | 'low'
  className?: string
}

export function FilterPills<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  inactiveSurface = 'default',
  className = '',
}: FilterPillsProps<T>) {
  const inactiveBg =
    inactiveSurface === 'low' ? 'bg-surface-container-low' : 'bg-surface-container'

  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={`flex flex-wrap items-center gap-gutter-xs ${className}`.trim()}
    >
      {options.map((option) => {
        const isActive = option.value === value
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={isActive}
            onClick={() => onChange(option.value)}
            className={`shrink-0 min-w-max px-gutter-sm py-gutter-xs rounded-full font-label text-label-sm transition-colors duration-state-change ease-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent cursor-pointer tabular-nums ${
              isActive
                ? 'bg-primary text-on-primary'
                : `${inactiveBg} border border-outline-variant text-on-surface-variant hover:text-on-surface hover:border-accent/60`
            }`}
          >
            {option.label}
            {typeof option.count === 'number' ? ` (${option.count})` : ''}
          </button>
        )
      })}
    </div>
  )
}
