export interface TextTabsProps<T extends string> {
  readonly ariaLabel: string
  readonly options: readonly { readonly value: T; readonly label: string }[]
  readonly value: T
  readonly onChange: (value: T) => void
}

/** Views of one page, as underlined words. */
export function TextTabs<T extends string>({
  ariaLabel,
  options,
  value,
  onChange,
}: TextTabsProps<T>) {
  return (
    <div role="group" aria-label={ariaLabel} className="flex flex-wrap gap-x-gutter-lg gap-y-gutter-xs max-w-full">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
          className={`py-gutter-xs border-b-2 font-label text-label-lg whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
            option.value === value
              ? 'border-chocolate font-bold text-on-surface'
              : 'border-transparent text-on-surface-variant hover:text-on-surface'
          }`}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}
