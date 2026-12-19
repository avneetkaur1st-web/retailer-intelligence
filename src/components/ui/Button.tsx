import { Loader2 } from 'lucide-react'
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
  type = 'button',
  children,
  className = '',
  ...rest
}: ButtonProps) {
  const isDisabled = disabled || isLoading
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
