import { Calendar, LogOut, Menu } from 'lucide-react'
import type { AppShellConfig } from '../../types/navigation.ts'
import { Badge } from '../ui/Badge.tsx'
import { Button } from '../ui/Button.tsx'
import type { ShellAccountSummary } from './AppShellFrame.tsx'

export interface TopHeaderProps {
  pageTitle: string
  config: AppShellConfig
  account: ShellAccountSummary
  isMobileMenuOpen: boolean
  drawerId: string
  onOpenMobileMenu: () => void
  onSignOut: () => void
  isSigningOut?: boolean
}

export function TopHeader({
  pageTitle,
  config,
  account,
  isMobileMenuOpen,
  drawerId,
  onOpenMobileMenu,
  onSignOut,
  isSigningOut = false,
}: TopHeaderProps) {
  return (
    <header className="sticky top-0 z-30 h-16 bg-surface/85 backdrop-blur-md border-b border-outline-variant px-gutter-md sm:px-gutter-lg flex items-center justify-between gap-gutter-sm sm:gap-gutter-md">
      <div className="flex flex-1 items-center gap-gutter-sm min-w-0">
        <Button
          variant="icon"
          aria-label="Open navigation menu"
          aria-expanded={isMobileMenuOpen}
          aria-controls={drawerId}
          onClick={onOpenMobileMenu}
          className="lg:hidden"
        >
          <Menu className="w-5 h-5" />
        </Button>
        <h1 className="font-title text-title-lg text-on-surface truncate">
          {pageTitle}
        </h1>
      </div>

      <div className="flex items-center gap-gutter-sm sm:gap-gutter-md shrink-0">
        <span className="hidden sm:inline-flex">
          <Badge
            variant="neutral"
            icon={<Calendar className="w-3.5 h-3.5 text-accent" />}
          >
            {config.fiscalLabel}
          </Badge>
        </span>
        <Badge variant="accent">{config.statusBadgeLabel}</Badge>
        <div className="flex items-center gap-gutter-sm pl-gutter-sm border-l border-outline-variant">
          <span
            aria-hidden="true"
            className="w-8 h-8 rounded-full bg-primary-container text-on-primary-container flex items-center justify-center font-label text-label-sm shrink-0"
          >
            {account.initials}
          </span>
          <span className="hidden md:inline font-label text-label-lg text-on-surface whitespace-nowrap max-w-44 truncate">
            {account.displayName}
          </span>
        </div>

        <span className="md:hidden">
          <Button
            variant="icon"
            aria-label="Sign out"
            title="Sign out"
            isLoading={isSigningOut}
            onClick={onSignOut}
          >
            <LogOut className="w-4 h-4" />
          </Button>
        </span>
        <span className="hidden md:inline-flex">
          <Button
            variant="secondary"
            size="sm"
            leftIcon={<LogOut className="w-3.5 h-3.5" />}
            isLoading={isSigningOut}
            loadingText="Signing out..."
            onClick={onSignOut}
          >
            Sign Out
          </Button>
        </span>
      </div>
    </header>
  )
}
