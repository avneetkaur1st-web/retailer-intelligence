import type { GovernmentScheme } from '../../types/schemes.ts'

export interface SchemeCardProps {
  scheme: GovernmentScheme
  /** Its details are open beside the list. */
  isSelected: boolean
  onOpenDetails: (scheme: GovernmentScheme) => void
}

/** One scheme in the list. The whole row opens its details. */
export function SchemeCard({ scheme, isSelected, onOpenDetails }: SchemeCardProps) {
  const [main] = scheme.financialSummary
  return (
    <button
      type="button"
      aria-pressed={isSelected}
      aria-label={`Open details for ${scheme.name}`}
      onClick={() => onOpenDetails(scheme)}
      className={`w-full min-w-0 rounded-xl p-gutter-md sm:p-gutter-lg text-left text-on-surface flex flex-wrap sm:flex-nowrap items-start justify-between gap-gutter-md cursor-pointer transition-colors duration-state-change ease-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
        isSelected ? 'bg-golden' : 'bg-surface-container hover:bg-surface-container-high'
      }`}
    >
      <span className="min-w-0 flex-1 basis-56 flex flex-col gap-gutter-xs">
        <span className="font-headline text-headline-sm break-words">{scheme.shortTitle}</span>
        <span className="font-body text-body-md">{scheme.shortSummary}</span>
        <span className="font-label text-label-lg">{scheme.matchBadgeLabel}</span>
      </span>
      <span className="min-w-0 sm:w-44 sm:shrink-0 sm:text-right flex flex-col">
        <span className="font-headline text-headline-sm font-extrabold tabular-nums break-words">{main.value}</span>
        <span className="font-body text-body-sm">{main.label}</span>
        <span className="font-body text-body-sm">{scheme.jurisdictionLabel}</span>
      </span>
    </button>
  )
}
