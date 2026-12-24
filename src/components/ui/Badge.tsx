import type { ReactNode } from 'react'

export type BadgeVariant =
  | 'numeric'
  | 'success'
  | 'warning'
  | 'error'
  | 'accent'
  | 'neutral'
  | 'dot'

export type BadgeDotTone = 'accent' | 'success' | 'warning' | 'error'
export type BadgeDotSize = 'sm' | 'md'

export interface BadgeProps {
  variant?: BadgeVariant
  children?: ReactNode
  icon?: ReactNode
  dotTone?: BadgeDotTone
  dotSize?: BadgeDotSize
  /** Opt in to role="status" only when the badge announces dynamic live updates. */
  announce?: boolean
  ariaLabel?: string
  className?: string
}

const PILL_VARIANT_CLASSES: Record<Exclude<BadgeVariant, 'dot'>, string> = {
  numeric: 'bg-primary-container text-on-primary-container',
  success: 'bg-success-container text-on-success-container',
  warning: 'bg-warning-container text-on-warning-container',
  error: 'bg-error-container text-on-error-container',
  accent: 'bg-accent-container text-on-accent-container',
  neutral: 'bg-surface-container border border-outline-variant text-on-surface-variant',
}

const DOT_TONE_CLASSES: Record<BadgeDotTone, string> = {
  accent: 'bg-accent',
  success: 'bg-success',
  warning: 'bg-warning',
  error: 'bg-error',
}

const DOT_SIZE_CLASSES: Record<BadgeDotSize, string> = {
  sm: 'w-2 h-2',
  md: 'w-2.5 h-2.5',
}

export function Badge({
  variant = 'accent',
  children,
  icon,
  dotTone = 'accent',
  dotSize = 'sm',
  announce = false,
  ariaLabel,
  className = '',
}: BadgeProps) {
  if (variant === 'dot') {
    const isDecorative = !ariaLabel && !announce
    return (
      <span
        role={announce ? 'status' : undefined}
        aria-label={ariaLabel}
        aria-hidden={isDecorative ? true : undefined}
        className={`inline-block shrink-0 rounded-full ${DOT_SIZE_CLASSES[dotSize]} ${DOT_TONE_CLASSES[dotTone]} ${className}`.trim()}
      />
    )
  }

  return (
    <span
      role={announce ? 'status' : undefined}
      aria-label={ariaLabel}
      className={`inline-flex w-fit items-center justify-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded-full font-label text-label-sm shrink-0 min-w-max tabular-nums ${PILL_VARIANT_CLASSES[variant]} ${className}`.trim()}
    >
      {icon ? (
        <span className="inline-flex items-center shrink-0" aria-hidden="true">
          {icon}
        </span>
      ) : null}
      {children}
    </span>
  )
}
