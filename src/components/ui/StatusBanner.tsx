import type { ReactNode } from 'react'

export type StatusBannerTone =
  | 'info'
  | 'privacy'
  | 'ai'
  | 'success'
  | 'warning'
  | 'error'

export interface StatusBannerProps {
  tone?: StatusBannerTone
  icon?: ReactNode
  title?: string
  description: ReactNode
  badge?: ReactNode
  actions?: ReactNode
  density?: 'default' | 'lg'
  announce?: boolean
  className?: string
}

const TONE_CLASSES: Record<StatusBannerTone, string> = {
  info: 'bg-surface-container border-electric-blue/35 text-on-surface',
  privacy: 'bg-primary-container/50 border-electric-blue/40 text-on-surface',
  ai: 'bg-primary-container/50 border-electric-blue/30 text-on-surface',
  success: 'bg-success-container/50 border-success/40 text-on-success-container',
  warning: 'bg-warning-container/50 border-warning/40 text-on-warning-container',
  error: 'bg-error-container/50 border-error/40 text-on-error-container',
}

const DESCRIPTION_CLASSES: Record<StatusBannerTone, string> = {
  info: 'text-on-surface-variant',
  privacy: 'text-on-primary-container',
  ai: 'text-on-surface',
  success: 'text-on-success-container',
  warning: 'text-on-warning-container',
  error: 'text-on-error-container',
}

export function StatusBanner({
  tone = 'info',
  icon,
  title,
  description,
  badge,
  actions,
  density = 'default',
  announce = false,
  className = '',
}: StatusBannerProps) {
  const paddingClass = density === 'lg' ? 'p-gutter-lg' : 'p-gutter-md'
  const roleAttr = tone === 'error' ? 'alert' : announce ? 'status' : undefined

  return (
    <section
      role={roleAttr}
      aria-live={announce && tone !== 'error' ? 'polite' : undefined}
      className={`rounded-md border ${paddingClass} flex flex-wrap items-center justify-between gap-gutter-md ${TONE_CLASSES[tone]} ${className}`.trim()}
    >
      <div className="flex items-start gap-gutter-sm min-w-0 grow shrink basis-56">
        {icon ? (
          <span className="shrink-0 mt-gutter-xs inline-flex items-center" aria-hidden="true">
            {icon}
          </span>
        ) : null}
        <div className="flex flex-col gap-gutter-xs min-w-0">
          {title ? (
            <p className="font-title text-title-md text-on-surface">{title}</p>
          ) : null}
          <div className={`font-body text-body-md ${DESCRIPTION_CLASSES[tone]}`}>
            {description}
          </div>
        </div>
      </div>

      {badge || actions ? (
        <div className="flex flex-wrap items-center gap-gutter-sm max-w-full">
          {badge}
          {actions}
        </div>
      ) : null}
    </section>
  )
}
