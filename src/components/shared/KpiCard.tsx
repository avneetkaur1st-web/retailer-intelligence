import type { ReactNode } from 'react'

export type KpiTone = 'default' | 'accent' | 'electric-blue' | 'success' | 'warning' | 'error'

export interface KpiCardProps {
  label: string
  value: string
  delta?: string
  deltaTone?: KpiTone
  valueTone?: KpiTone
  icon?: ReactNode
  iconTone?: KpiTone
  density?: 'default' | 'compact'
  surfaceTone?: 'default' | 'low'
  isLoading?: boolean
  className?: string
}

const TONE_TEXT_CLASSES: Record<KpiTone, string> = {
  default: 'text-on-surface',
  accent: 'text-accent',
  'electric-blue': 'text-electric-blue',
  success: 'text-success',
  warning: 'text-warning',
  error: 'text-error',
}

const DELTA_TEXT_CLASSES: Record<KpiTone, string> = {
  default: 'text-on-surface-variant',
  accent: 'text-accent',
  'electric-blue': 'text-electric-blue',
  success: 'text-success',
  warning: 'text-warning',
  error: 'text-error',
}

export function KpiCard({
  label,
  value,
  delta,
  deltaTone = 'default',
  valueTone = 'default',
  icon,
  iconTone = 'accent',
  density = 'default',
  surfaceTone = 'default',
  isLoading = false,
  className = '',
}: KpiCardProps) {
  const paddingClass = density === 'compact' ? 'p-gutter-md gap-gutter-xs' : 'p-gutter-lg gap-gutter-md'
  const bgClass = surfaceTone === 'low' ? 'bg-surface-container-low' : 'bg-surface-container'
  const labelClass = density === 'compact' ? 'text-label-sm' : 'text-label-lg'

  return (
    <article
      className={`h-full rounded-md ${bgClass} border border-outline-variant ${paddingClass} flex flex-col justify-between ${className}`.trim()}
    >
      <header className="flex items-center justify-between gap-gutter-sm">
        <span className={`font-label ${labelClass} text-on-surface-variant`}>
          {label}
        </span>
        {icon ? (
          <span
            className={`inline-flex items-center shrink-0 ${TONE_TEXT_CLASSES[iconTone]}`}
            aria-hidden="true"
          >
            {icon}
          </span>
        ) : null}
      </header>

      {isLoading ? (
        <div className="flex items-baseline justify-between gap-gutter-sm" aria-busy="true">
          <span className="h-8 w-28 rounded bg-surface-container-high animate-pulse" />
          <span className="h-4 w-14 rounded bg-surface-container-high animate-pulse" />
        </div>
      ) : (
        <div className="flex flex-wrap items-baseline justify-between gap-x-gutter-sm">
          <p className={`font-headline text-headline-md tabular-nums ${TONE_TEXT_CLASSES[valueTone]}`}>
            {value}
          </p>
          {delta ? (
            <span className={`font-label text-label-sm tabular-nums ${DELTA_TEXT_CLASSES[deltaTone]}`}>
              {delta}
            </span>
          ) : null}
        </div>
      )}
    </article>
  )
}
