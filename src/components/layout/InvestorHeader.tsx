import { LogOut, Menu } from 'lucide-react'
import { Link, NavLink } from 'react-router-dom'
import { BrandLogo } from './BrandLogo.tsx'
import type { TopHeaderProps } from './TopHeader.tsx'

const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-golden'
const ICON_BUTTON = `w-10 h-10 shrink-0 inline-flex items-center justify-center rounded border border-cream/50 cursor-pointer hover:bg-cream/10 disabled:opacity-50 ${FOCUS}`

/** Dark bar across the top, so investor pages never look like the shop's own pages. */
export function InvestorHeader({
  pageTitle, config, account, isMobileMenuOpen, drawerId, onOpenMobileMenu, onSignOut, isSigningOut = false,
}: TopHeaderProps) {
  return (
    <header className="sticky top-0 z-30 min-h-16 bg-chocolate text-cream px-gutter-md sm:px-gutter-lg py-gutter-sm flex items-center justify-between gap-gutter-md">
      <div className="min-w-0 flex items-center gap-gutter-md">
        <button
          type="button"
          aria-label="Open navigation menu"
          aria-expanded={isMobileMenuOpen}
          aria-controls={drawerId}
          onClick={onOpenMobileMenu}
          className={`${ICON_BUTTON} lg:hidden`}
        >
          <Menu className="w-5 h-5" aria-hidden="true" />
        </button>
        <div className="hidden lg:flex items-center gap-gutter-md">
          <BrandLogo size="sm" surface="dark" to="/" />
          <span className="font-label text-label-lg">For investors</span>
        </div>
        <h1 className="lg:sr-only font-headline text-[16px] sm:text-[19px] font-extrabold leading-tight line-clamp-2">{pageTitle}</h1>
      </div>

      <div className="flex items-center gap-gutter-md shrink-0">
        <nav aria-label={config.navAriaLabel} className="hidden lg:flex items-center gap-gutter-sm">
          {config.navItems.map((entry) =>
            'to' in entry ? (
              <NavLink
                key={entry.to}
                to={entry.to}
                end={entry.end}
                className={({ isActive }) =>
                  `rounded px-gutter-md py-gutter-sm font-label text-label-lg ${FOCUS} ${isActive ? 'bg-golden text-chocolate font-bold' : 'hover:bg-cream/10'}`}
              >
                {entry.label}
              </NavLink>
            ) : null,
          )}
        </nav>
        <Link
          to="/marketplace/profile"
          aria-label="Open profile and account settings"
          title="Profile & account settings"
          className={`flex items-center gap-gutter-sm rounded-sm hover:opacity-90 ${FOCUS}`}
        >
          <span aria-hidden="true" className="w-8 h-8 shrink-0 rounded-full bg-pink text-chocolate flex items-center justify-center font-label text-label-sm font-bold">
            {account.initials}
          </span>
          <span className="hidden md:inline max-w-44 truncate font-label text-label-lg">{account.displayName}</span>
        </Link>
        <button
          type="button"
          aria-label={isSigningOut ? 'Signing out…' : 'Sign out'}
          title="Sign out"
          disabled={isSigningOut}
          aria-busy={isSigningOut || undefined}
          onClick={onSignOut}
          className={ICON_BUTTON}
        >
          <LogOut className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>
    </header>
  )
}
