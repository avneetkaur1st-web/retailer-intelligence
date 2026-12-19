import { X } from 'lucide-react'
import { useId, useRef } from 'react'
import type { ReactNode, RefObject } from 'react'
import { useAccessibleDialog } from '../../hooks/useAccessibleDialog.ts'

export type ModalSize = 'md' | 'lg' | 'xl'

export interface ModalProps {
  isOpen: boolean
  onClose: () => void
  title: string
  subtitle?: ReactNode
  eyebrow?: string
  icon?: ReactNode
  size?: ModalSize
  borderTone?: 'default' | 'highlighted'
  closeLabel?: string
  footer?: ReactNode
  initialFocusRef?: RefObject<HTMLElement | null>
  children: ReactNode
}

const SIZE_CLASSES: Record<ModalSize, string> = {
  md: 'max-w-md p-gutter-lg',
  lg: 'max-w-lg p-gutter-lg sm:p-gutter-xl',
  xl: 'max-w-2xl p-gutter-lg sm:p-gutter-xl',
}

export function Modal({
  isOpen,
  onClose,
  title,
  subtitle,
  eyebrow,
  icon,
  size = 'lg',
  borderTone = 'highlighted',
  closeLabel = 'Close dialog',
  footer,
  initialFocusRef,
  children,
}: ModalProps) {
  const titleId = useId()
  const panelRef = useRef<HTMLDivElement>(null)

  useAccessibleDialog({
    isOpen,
    onClose,
    panelRef,
    initialFocusRef,
  })

  if (!isOpen) return null

  const borderClass =
    borderTone === 'highlighted'
      ? 'border-electric-blue/40'
      : 'border-outline-variant'

  return (
    <div
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose()
        }
      }}
      className="fixed inset-0 z-50 flex items-center justify-center p-gutter-md bg-surface/80 backdrop-blur-sm"
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={`w-full ${SIZE_CLASSES[size]} max-h-[90vh] overflow-y-auto rounded-lg bg-surface-container border ${borderClass} flex flex-col gap-gutter-md focus:outline-none`}
      >
        <header className="flex items-start justify-between gap-gutter-sm">
          <div className="flex items-start gap-gutter-sm min-w-0">
            {icon ? (
              <span
                className="w-10 h-10 shrink-0 rounded-md bg-accent-container text-on-accent-container flex items-center justify-center"
                aria-hidden="true"
              >
                {icon}
              </span>
            ) : null}
            <div className="min-w-0">
              {eyebrow ? (
                <span className="font-mono text-mono-md text-accent block">
                  {eyebrow}
                </span>
              ) : null}
              <h2
                id={titleId}
                className={`font-title text-title-lg text-on-surface ${
                  eyebrow ? 'mt-gutter-xs' : ''
                }`.trim()}
              >
                {title}
              </h2>
              {subtitle ? (
                <p className="font-label text-label-sm text-accent mt-gutter-xs">
                  {subtitle}
                </p>
              ) : null}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label={closeLabel}
            className="shrink-0 p-gutter-xs rounded text-on-surface-variant hover:text-on-surface transition-colors duration-state-change ease-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent cursor-pointer"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </header>

        <div className="flex flex-col gap-gutter-md">{children}</div>

        {footer ? (
          <footer className="pt-gutter-sm border-t border-outline-variant flex flex-wrap items-center justify-end gap-gutter-sm">
            {footer}
          </footer>
        ) : null}
      </div>
    </div>
  )
}
