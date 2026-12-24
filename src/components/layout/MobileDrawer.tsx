import { X } from 'lucide-react'
import { useRef } from 'react'
import { Link } from 'react-router-dom'
import { useAccessibleDialog } from '../../hooks/useAccessibleDialog.ts'
import type { AppShellConfig } from '../../types/navigation.ts'
import type { ShellAccountSummary } from './AppShellFrame.tsx'
import { getButtonClasses } from '../ui/buttonStyles.ts'
import { BrandLogo } from './BrandLogo.tsx'
import { SidebarContent } from './SidebarContent.tsx'

export interface MobileDrawerProps {
  id: string
  isOpen: boolean
  onClose: () => void
  config: AppShellConfig
  account: ShellAccountSummary
  onSignOut: () => void
  isSigningOut?: boolean
}

export function MobileDrawer({
  id,
  isOpen,
  onClose,
  config,
  account,
  onSignOut,
  isSigningOut = false,
}: MobileDrawerProps) {
  const panelRef = useRef<HTMLDivElement>(null)
  const closeButtonRef = useRef<HTMLButtonElement>(null)

  useAccessibleDialog({
    isOpen,
    onClose,
    panelRef,
    initialFocusRef: closeButtonRef,
  })

  if (!isOpen) return null

  return (
    <div
      id={id}
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose()
        }
      }}
      className="fixed inset-0 z-50 lg:hidden flex bg-overlay"
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={config.mobileNavAriaLabel}
        tabIndex={-1}
        className="relative z-10 w-72 max-w-[85vw] h-dvh bg-surface text-on-surface p-gutter-md flex flex-col justify-between gap-gutter-lg overflow-y-auto focus:outline-none"
      >
        <div className="flex flex-col gap-gutter-lg flex-1">
          <div className="flex items-center justify-between gap-gutter-sm pl-gutter-sm">
            <Link
              to="/"
              onClick={onClose}
              className="min-w-0 rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              {/* The name wraps here, so the close button stays inside the menu on phones. */}
              <BrandLogo size="sm" className="[&>span:last-child]:whitespace-normal" />
            </Link>
            <button
              ref={closeButtonRef}
              type="button"
              onClick={onClose}
              aria-label="Close navigation menu"
              className={getButtonClasses({ variant: 'icon', size: 'sm', className: 'shrink-0' })}
            >
              <X className="w-5 h-5" aria-hidden="true" />
            </button>
          </div>

          <div className="flex-1 flex flex-col justify-between gap-gutter-lg">
            <SidebarContent
              config={config}
              account={account}
              isMobile
              onNavigate={onClose}
              onSignOut={onSignOut}
              isSigningOut={isSigningOut}
            />
          </div>
        </div>
      </div>
    </div>
  )
}
