export type ButtonVariant =
  | 'primary'
  | 'secondary'
  | 'danger-outline'
  | 'success-container'
  | 'icon'

export type ButtonSize = 'sm' | 'md' | 'lg'

export interface ButtonStyleOptions {
  variant?: ButtonVariant
  size?: ButtonSize
  compactMobilePadding?: boolean
  fullWidth?: boolean
  isActive?: boolean
  className?: string
}

const BASE_CLASSES =
  'inline-flex items-center justify-center gap-gutter-sm whitespace-nowrap rounded font-label transition-colors duration-state-change ease-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent cursor-pointer disabled:bg-surface-container-highest disabled:text-on-surface-variant disabled:border-outline-variant disabled:opacity-50 disabled:cursor-not-allowed'

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary: 'bg-primary text-on-primary hover:bg-electric-blue',
  secondary:
    'bg-surface-container-high text-on-surface border border-outline-variant hover:border-accent/60 hover:bg-surface-container-highest',
  'danger-outline':
    'bg-surface-container-high text-on-surface border border-outline-variant hover:border-error hover:text-error',
  'success-container':
    'bg-success-container text-on-success-container border border-success/40',
  icon: 'bg-surface-container-high text-on-surface border border-outline-variant hover:border-accent hover:text-accent',
}

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: 'min-h-9 px-gutter-sm py-gutter-xs text-label-sm',
  md: 'min-h-[42px] px-gutter-lg py-gutter-sm text-label-lg',
  lg: 'min-h-12 px-gutter-lg py-gutter-sm text-label-lg',
}

export function getButtonClasses({
  variant = 'primary',
  size = 'md',
  compactMobilePadding = false,
  fullWidth = false,
  isActive = false,
  className = '',
}: ButtonStyleOptions = {}): string {
  const sizeClass =
    variant === 'icon'
      ? 'w-10 h-10 p-0 shrink-0 text-label-lg'
      : compactMobilePadding && size === 'md'
        ? 'min-h-9 px-gutter-sm py-gutter-xs text-label-sm sm:min-h-[42px] sm:px-gutter-lg sm:py-gutter-sm sm:text-label-lg'
        : SIZE_CLASSES[size]
  const activeIconClass =
    variant === 'icon' && isActive
      ? 'bg-accent-container text-accent border-accent'
      : VARIANT_CLASSES[variant]
  const widthClass = fullWidth ? 'w-full' : ''

  return `${BASE_CLASSES} ${sizeClass} ${activeIconClass} ${widthClass} ${className}`.trim()
}
