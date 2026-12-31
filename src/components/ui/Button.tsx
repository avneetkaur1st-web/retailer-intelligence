import { Loader2 } from 'lucide-react'
import { DEMO_DISABLED_HINT, isDemoTab } from '../../demo/demoMode.ts'
import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { getButtonClasses, type ButtonSize, type ButtonVariant } from './buttonStyles.ts'

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
  size?: ButtonSize
  leftIcon?: ReactNode
  rightIcon?: ReactNode
  isLoading?: boolean
  loadingText?: string
  isActive?: boolean
  fullWidth?: boolean
  /** Changes data, so it is switched off in the read-only demo. */
  writeAction?: boolean
}

export function Button({
  variant = 'primary',
  size = 'md',
  leftIcon,
  rightIcon,
  isLoading = false,
  loadingText,
  isActive = false,
  fullWidth = false,
  disabled = false,
  writeAction = false,
  title,
  type = 'button',
  children,
  className = '',
  ...rest
}: ButtonProps) {
  const isReadOnly = writeAction && isDemoTab()
  const isDisabled = disabled || isLoading || isReadOnly
  const classes = getButtonClasses({
    variant,
    size,
    fullWidth,
    isActive,
    className,
  })

  return (
    <button
      type={type}
      disabled={isDisabled}
      title={isReadOnly ? DEMO_DISABLED_HINT : title}
      aria-busy={isLoading || undefined}
      aria-pressed={variant === 'icon' && isActive ? true : rest['aria-pressed']}
      className={classes}
      {...rest}
    >
      {isLoading ? (
        <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
      ) : leftIcon ? (
        <span className="inline-flex items-center shrink-0" aria-hidden="true">
          {leftIcon}
        </span>
      ) : null}

      {variant === 'icon' ? (
        !isLoading && !leftIcon && children ? (
          <span className="inline-flex items-center shrink-0" aria-hidden="true">
            {children}
          </span>
        ) : null
      ) : (
        <span>{isLoading && loadingText ? loadingText : children}</span>
      )}

      {!isLoading && variant !== 'icon' && rightIcon ? (
        <span className="inline-flex items-center shrink-0" aria-hidden="true">
          {rightIcon}
        </span>
      ) : null}
    </button>
  )
}
