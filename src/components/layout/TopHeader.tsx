import { LogOut, Menu } from 'lucide-react'
import { Link } from 'react-router-dom'
import type { AppShellConfig } from '../../types/navigation.ts'
import { Button } from '../ui/Button.tsx'
import { getButtonClasses } from '../ui/buttonStyles.ts'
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
    <header className="sticky top-0 z-30 h-16 bg-surface text-on-surface border-b border-outline-variant px-gutter-md sm:px-gutter-lg flex items-center justify-between gap-gutter-sm sm:gap-gutter-md">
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
        <h1 className="font-headline text-[19px] max-[360px]:text-[15px] sm:text-headline-md font-extrabold leading-tight text-on-surface line-clamp-2">
          {pageTitle}
        </h1>
      </div>

      <div className="flex items-center gap-gutter-sm sm:gap-gutter-md shrink-0">
        <span className="hidden xl:inline-flex items-center rounded bg-golden px-2.5 py-1.5 font-label text-label-sm text-on-surface">
          {config.fiscalLabel}
        </span>
        <span className="hidden xl:inline-flex items-center gap-1.5 rounded bg-surface-container px-2.5 py-1.5 font-label text-label-sm text-on-surface">
          <span className="w-1.5 h-1.5 rounded-full bg-orange" aria-hidden="true" />
          {config.statusBadgeLabel}
        </span>
        <Link
          to="/profile"
          aria-label="Open profile and account settings"
          title="Profile & account settings"
          className="flex items-center gap-gutter-sm pl-gutter-sm border-l border-outline-variant rounded-sm hover:opacity-85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <span
            aria-hidden="true"
            className="w-8 h-8 rounded-full bg-pink text-on-surface flex items-center justify-center font-label text-label-sm font-bold shrink-0"
          >
            {account.initials}
          </span>
          <span className="hidden md:inline font-label text-label-lg text-on-surface whitespace-nowrap max-w-36 xl:max-w-44 truncate">
            {account.displayName}
          </span>
        </Link>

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
          <button
            type="button"
            onClick={onSignOut}
            disabled={isSigningOut}
            aria-busy={isSigningOut || undefined}
            className={`${getButtonClasses({ variant: 'secondary', size: 'sm' })} font-label text-label-lg`}
          >
            {isSigningOut ? 'Signing out…' : 'Sign out'}
          </button>
        </span>
      </div>
    </header>
  )
}
