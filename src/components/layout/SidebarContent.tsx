import { LogOut } from 'lucide-react'
import { NavLink } from 'react-router-dom'
import type { AppShellConfig } from '../../types/navigation.ts'
import { Badge } from '../ui/Badge.tsx'
import { Button } from '../ui/Button.tsx'
import type { ShellAccountSummary } from './AppShellFrame.tsx'

export interface SidebarContentProps {
  config: AppShellConfig
  account: ShellAccountSummary
  isMobile?: boolean
  onNavigate?: () => void
  onSignOut: () => void
  isSigningOut?: boolean
}

export function SidebarContent({
  config,
  account,
  isMobile = false,
  onNavigate,
  onSignOut,
  isSigningOut = false,
}: SidebarContentProps) {
  const navAriaLabel = isMobile ? config.mobileNavAriaLabel : config.navAriaLabel

  return (
    <>
      <nav aria-label={navAriaLabel} className="flex flex-col gap-gutter-xs">
        {config.navItems.map((item) => {
          const Icon = item.icon
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              onClick={onNavigate}
              className={({ isActive }) =>
                `flex items-center gap-gutter-sm px-gutter-md py-gutter-sm rounded font-label text-label-lg transition-colors duration-state-change ease-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                  isActive
                    ? 'bg-primary-container text-on-primary-container'
                    : 'text-on-surface-variant hover:bg-surface-container hover:text-on-surface'
                }`
              }
            >
              <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{item.label}</span>
            </NavLink>
          )
        })}
      </nav>

      <div className="flex flex-col gap-gutter-sm">
        <div className="rounded-md bg-surface-container border border-outline-variant p-gutter-md flex flex-col gap-gutter-xs">
          <div className="flex items-center justify-between gap-gutter-sm">
            <span className="font-label text-label-sm text-accent">
              {config.contextCard.label}
            </span>
            <Badge
              variant="dot"
              dotTone={account.isLoading ? 'warning' : 'success'}
              ariaLabel={
                account.isLoading
                  ? 'Loading account profile'
                  : config.contextCard.dotAriaLabel
              }
            />
          </div>
          <p className="font-title text-title-md text-on-surface break-words">
            {account.organizationTitle}
          </p>
          <p className="font-label text-label-sm text-on-surface-variant break-words">
            {account.displayName}
          </p>
          <p className="font-label text-label-sm text-on-surface-variant break-words">
            {account.accountSubtitle}
          </p>
        </div>

        <Button
          variant="secondary"
          size="sm"
          fullWidth
          leftIcon={<LogOut className="w-4 h-4" />}
          isLoading={isSigningOut}
          loadingText="Signing out..."
          onClick={onSignOut}
        >
          Sign Out
        </Button>
      </div>
    </>
  )
}
