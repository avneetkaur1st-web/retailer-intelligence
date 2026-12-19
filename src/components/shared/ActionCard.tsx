import type { ReactNode } from 'react'

export type ActionCardMetricTone = 'default' | 'accent' | 'success' | 'warning'

export interface ActionCardMetric {
  label: string
  value: string
  tone?: ActionCardMetricTone
}

export interface ActionCardProps {
  eyebrow?: string
  title: string
  subtitle?: string
  headerMeta?: string
  avatar?: ReactNode
  statusBadge?: ReactNode
  description?: string
  metrics?: readonly ActionCardMetric[]
  children?: ReactNode
  footerLeft?: ReactNode
  footerActions?: ReactNode
  /**
   * Accessible inspect action rendered on the card title button (avoids clickable
   * wrapper divs containing nested interactive buttons/links).
   */
  onInspect?: () => void
  inspectAriaLabel?: string
  className?: string
}

const METRIC_TONE_CLASSES: Record<ActionCardMetricTone, string> = {
  default: 'text-on-surface',
  accent: 'text-accent',
  success: 'text-success',
  warning: 'text-warning',
}

export function ActionCard({
  eyebrow,
  title,
  subtitle,
  headerMeta,
  avatar,
  statusBadge,
  description,
  metrics,
  children,
  footerLeft,
  footerActions,
  onInspect,
  inspectAriaLabel,
  className = '',
}: ActionCardProps) {
  const metricsGridCols =
    metrics && metrics.length === 3
      ? 'grid-cols-1 sm:grid-cols-3'
      : 'grid-cols-1 sm:grid-cols-2'

  return (
    <article
      className={`h-full rounded-md bg-surface-container border border-outline-variant p-gutter-lg flex flex-col justify-between gap-gutter-md ${
        onInspect
          ? 'hover:border-accent/60 transition-colors duration-state-change ease-state-change'
          : ''
      } ${className}`.trim()}
    >
      <div className="flex flex-col gap-gutter-md">
        <header className="flex flex-wrap items-start justify-between gap-gutter-sm">
          <div className="flex items-start gap-gutter-md min-w-0 flex-1">
            {avatar ? <div className="shrink-0">{avatar}</div> : null}
            <div className="min-w-0 flex-1">
              {eyebrow ? (
                <span className="font-mono text-mono-md text-accent block">
                  {eyebrow}
                </span>
              ) : null}

              {onInspect ? (
                <h3 className={eyebrow ? 'mt-gutter-xs' : undefined}>
                  <button
                    type="button"
                    onClick={onInspect}
                    aria-label={inspectAriaLabel ?? `View details for ${title}`}
                    className="text-left font-title text-title-lg text-on-surface hover:text-accent transition-colors duration-state-change ease-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-sm cursor-pointer"
                  >
                    {title}
                  </button>
                </h3>
              ) : (
                <h3
                  className={`font-title text-title-lg text-on-surface ${
                    eyebrow ? 'mt-gutter-xs' : ''
                  }`.trim()}
                >
                  {title}
                </h3>
              )}

              {subtitle ? (
                <p className="font-body text-body-md text-on-surface-variant mt-gutter-xs">
                  {subtitle}
                </p>
              ) : null}
            </div>
          </div>

          {headerMeta || statusBadge ? (
            <div className="flex flex-wrap items-center gap-gutter-sm max-w-full min-w-0">
              {headerMeta ? (
                <span className="font-label text-label-sm text-on-surface-variant tabular-nums">
                  {headerMeta}
                </span>
              ) : null}
              {statusBadge}
            </div>
          ) : null}
        </header>

        {description ? (
          <p className="font-body text-body-md text-on-surface-variant">
            {description}
          </p>
        ) : null}

        {metrics && metrics.length > 0 ? (
          <div
            className={`grid ${metricsGridCols} gap-gutter-sm rounded bg-surface-container-low border border-outline-variant p-gutter-md`}
          >
            {metrics.map((metric) => (
              <div key={metric.label}>
                <span className="font-label text-label-sm text-on-surface-variant block">
                  {metric.label}
                </span>
                <span
                  className={`font-title text-title-md tabular-nums ${
                    METRIC_TONE_CLASSES[metric.tone ?? 'default']
                  }`}
                >
                  {metric.value}
                </span>
              </div>
            ))}
          </div>
        ) : null}

        {children}
      </div>

      {footerLeft || footerActions ? (
        <footer className="pt-gutter-sm border-t border-outline-variant flex flex-wrap items-center justify-between gap-gutter-sm">
          <div className="min-w-0">{footerLeft}</div>
          {footerActions ? (
            <div className="flex flex-wrap items-center gap-gutter-sm shrink-0">
              {footerActions}
            </div>
          ) : null}
        </footer>
      ) : null}
    </article>
  )
}
