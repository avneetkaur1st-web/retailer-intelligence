import { ChevronDown } from 'lucide-react'
import { useId, useState } from 'react'
import { NavLink, useLocation } from 'react-router-dom'
import type { AppNavGroup, AppNavItem, AppShellConfig } from '../../types/navigation.ts'
import { isPathInSection } from '../../utils/navigationState.ts'
import { getButtonClasses } from '../ui/buttonStyles.ts'
import type { ShellAccountSummary } from './AppShellFrame.tsx'

export interface SidebarContentProps {
  config: AppShellConfig
  account: ShellAccountSummary
  isMobile?: boolean
  onNavigate?: () => void
  onSignOut: () => void
  isSigningOut?: boolean
}

const ITEM_CLASSES =
  'flex w-full items-center rounded px-gutter-md py-2 font-label text-[15px] leading-tight transition-colors duration-state-change ease-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'
const ACTIVE_CLASSES = 'bg-apricot font-bold text-on-surface'
const IDLE_CLASSES =
  'font-medium text-on-surface-variant hover:bg-surface-container hover:text-on-surface'

function NavItemLink({ item, onNavigate }: { item: AppNavItem; onNavigate?: () => void }) {
  const { pathname } = useLocation()
  const inSection = item.sectionBasePath ? isPathInSection(pathname, item.sectionBasePath) : false
  return (
    <NavLink
      to={item.to}
      end={item.end}
      onClick={onNavigate}
      className={({ isActive }) => `${ITEM_CLASSES} ${isActive || inSection ? ACTIVE_CLASSES : IDLE_CLASSES}`}
    >
      {item.label}
    </NavLink>
  )
}

function NavGroup({ group, onNavigate }: { group: AppNavGroup; onNavigate?: () => void }) {
  const listId = useId()
  const { pathname } = useLocation()
  const isInSection = isPathInSection(pathname, group.basePath)
  // Open on the section's own pages. A click overrides that until the user
  // enters or leaves the section.
  const [choice, setChoice] = useState<{ isInSection: boolean; isOpen: boolean } | null>(null)
  const isOpen = choice?.isInSection === isInSection ? choice.isOpen : isInSection

  return (
    <div>
      <button
        type="button"
        aria-expanded={isOpen}
        aria-controls={listId}
        onClick={() => setChoice({ isInSection, isOpen: !isOpen })}
        className={`${ITEM_CLASSES} justify-between cursor-pointer ${
          isInSection
            ? isOpen
              ? 'font-bold text-on-surface hover:bg-surface-container'
              : ACTIVE_CLASSES
            : IDLE_CLASSES
        }`}
      >
        {group.label}
        <ChevronDown
          className={`w-4 h-4 shrink-0 transition-transform duration-state-change ${isOpen ? 'rotate-180' : ''}`}
          aria-hidden="true"
        />
      </button>
      <ul
        id={listId}
        hidden={!isOpen}
        className="ml-gutter-md mt-0.5 flex flex-col gap-0.5 border-l border-outline-variant pl-gutter-sm"
      >
        {group.children.map((item) => (
          <li key={item.to}>
            <NavItemLink item={item} onNavigate={onNavigate} />
          </li>
        ))}
      </ul>
    </div>
  )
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
      <nav aria-label={navAriaLabel} className="flex flex-col gap-0.5">
        {config.navItems.map((entry) =>
          'children' in entry ? (
            <NavGroup key={entry.basePath} group={entry} onNavigate={onNavigate} />
          ) : (
            <NavItemLink key={entry.to} item={entry} onNavigate={onNavigate} />
          ),
        )}
      </nav>

      <div className="flex flex-col gap-gutter-sm">
        <div className="rounded-md bg-surface-container p-gutter-md flex flex-col gap-gutter-xs">
          <div className="flex items-center justify-between gap-gutter-sm">
            <span className="font-label text-label-sm text-on-surface-variant">
              {config.contextCard.label}
            </span>
            <span
              role="status"
              aria-label={
                account.isLoading
                  ? 'Loading account profile'
                  : config.contextCard.dotAriaLabel
              }
              className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                account.isLoading ? 'bg-golden' : 'bg-orange'
              }`}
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

        <button
          type="button"
          onClick={onSignOut}
          disabled={isSigningOut}
          aria-busy={isSigningOut || undefined}
          className={`${getButtonClasses({
            variant: 'secondary',
            size: 'sm',
            fullWidth: true,
          })} font-label text-label-lg`}
        >
          {isSigningOut ? 'Signing out…' : 'Sign out'}
        </button>
      </div>
    </>
  )
}
