import { Suspense } from 'react'
import { PageLoading } from '../ui/PageLoading.tsx'
import { Menu, X } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Link, useLocation } from 'react-router-dom'
import {
  MARKETING_ANCHOR_LINKS,
  MARKETING_FOOTER_LINKS,
} from '../../data/navigation.ts'
import { useAccessibleDialog } from '../../hooks/useAccessibleDialog.ts'
import { getButtonClasses } from '../ui/buttonStyles.ts'
import { BrandLogo } from './BrandLogo.tsx'

const HEADER_LINK_CLASSES =
  'whitespace-nowrap font-label text-[16px] font-semibold hover:underline underline-offset-4 rounded-sm'

export interface MarketingShellProps {
  children: ReactNode
}

export function MarketingShell({ children }: MarketingShellProps) {
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false)
  const mobileDrawerId = useId()
  const panelRef = useRef<HTMLDivElement>(null)
  const closeButtonRef = useRef<HTMLButtonElement>(null)
  const location = useLocation()

  useAccessibleDialog({
    isOpen: isMobileMenuOpen,
    onClose: () => setIsMobileMenuOpen(false),
    panelRef,
    initialFocusRef: closeButtonRef,
  })

  useEffect(() => {
    if (!location.hash) return
    const targetId = location.hash.slice(1)
    const frameId = window.requestAnimationFrame(() => {
      const target = document.getElementById(targetId)
      if (target) {
        target.scrollIntoView({ behavior: 'smooth' })
      }
    })
    return () => window.cancelAnimationFrame(frameId)
  }, [location.pathname, location.hash])

  const handleAnchorClick = (hash: string) => {
    setIsMobileMenuOpen(false)
    if (location.pathname === '/' && location.hash === hash) {
      const target = document.getElementById(hash.slice(1))
      target?.scrollIntoView({ behavior: 'smooth' })
    }
  }

  return (
    <div className="bg-surface text-on-surface font-body antialiased min-h-screen flex flex-col">
      <header className="sticky top-0 z-40 bg-surface">
        <div className="max-w-[1440px] mx-auto px-gutter-md sm:px-gutter-xl lg:px-14 min-h-16 lg:min-h-20 flex items-center justify-between gap-gutter-md">
          <BrandLogo size="md" to="/" />

          <div className="flex items-center gap-gutter-md lg:gap-gutter-xl">
            <nav
              aria-label="Primary"
              className="hidden lg:flex items-center gap-gutter-xl"
            >
              {MARKETING_ANCHOR_LINKS.map((item) => (
                <Link
                  key={item.hash}
                  to={item.to}
                  onClick={() => handleAnchorClick(item.hash)}
                  className={HEADER_LINK_CLASSES}
                >
                  {item.label}
                </Link>
              ))}
            </nav>
            <span className="hidden sm:inline-flex">
              <Link to="/auth?mode=login" className={HEADER_LINK_CLASSES}>
                Log in
              </Link>
            </span>
            <span className="hidden sm:inline-flex">
              <Link
                to="/auth?mode=signup"
                className={getButtonClasses({ variant: 'primary', size: 'md' })}
              >
                Get started
              </Link>
            </span>
            <span className="lg:hidden inline-flex">
              <button
                type="button"
                aria-label="Open navigation menu"
                aria-expanded={isMobileMenuOpen}
                aria-controls={mobileDrawerId}
                onClick={() => setIsMobileMenuOpen(true)}
                className={getButtonClasses({ variant: 'icon', size: 'sm' })}
              >
                <Menu className="w-5 h-5" aria-hidden="true" />
              </button>
            </span>
          </div>
        </div>
      </header>

      <main id="top" className="flex-1">
        <Suspense fallback={<PageLoading />}>{children}</Suspense>
      </main>

      <footer className="on-board bg-chocolate text-cream">
        <div className="max-w-[1440px] mx-auto px-gutter-md sm:px-gutter-xl lg:px-14 py-section flex flex-col lg:flex-row lg:items-start justify-between gap-gutter-xl">
          <div className="flex flex-col items-start gap-gutter-sm">
            <BrandLogo size="sm" surface="dark" to="/" />
            <p className="max-w-md font-body text-body-md text-apricot">
              Made for Indian retail. Shop figures, AI replies and investor pitches in
              this demo are illustrative sample data.
            </p>
          </div>
          <nav
            aria-label="Footer navigation"
            className="flex flex-wrap gap-x-gutter-lg gap-y-gutter-md lg:max-w-xl lg:justify-end"
          >
            {MARKETING_FOOTER_LINKS.map((link) => (
              <Link
                key={link.to}
                to={link.to}
                className="font-label text-label-lg hover:underline underline-offset-4 rounded-sm"
              >
                {link.label}
              </Link>
            ))}
          </nav>
        </div>
      </footer>

      {isMobileMenuOpen ? (
        <div
          id={mobileDrawerId}
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setIsMobileMenuOpen(false)
            }
          }}
          className="fixed inset-0 z-50 lg:hidden flex justify-end bg-overlay"
        >
          <div
            ref={panelRef}
            role="dialog"
            aria-modal="true"
            aria-label="Mobile landing navigation"
            tabIndex={-1}
            className="relative z-10 w-72 max-w-[85vw] h-dvh bg-surface p-gutter-md flex flex-col justify-between gap-gutter-lg overflow-y-auto focus:outline-none"
          >
            <div className="flex flex-col gap-gutter-lg">
              <div className="flex items-center justify-between gap-gutter-sm">
                <Link
                  to="/"
                  onClick={() => setIsMobileMenuOpen(false)}
                  className="min-w-0 rounded-sm"
                >
                  <BrandLogo size="sm" />
                </Link>
                <button
                  ref={closeButtonRef}
                  type="button"
                  onClick={() => setIsMobileMenuOpen(false)}
                  aria-label="Close navigation menu"
                  className={getButtonClasses({ variant: 'icon', size: 'sm' })}
                >
                  <X className="w-5 h-5" aria-hidden="true" />
                </button>
              </div>

              <nav aria-label="Mobile primary navigation" className="flex flex-col gap-gutter-xs">
                {MARKETING_ANCHOR_LINKS.map((item) => (
                  <Link
                    key={item.hash}
                    to={item.to}
                    onClick={() => handleAnchorClick(item.hash)}
                    className="py-gutter-sm font-title text-title-lg hover:underline underline-offset-4 rounded-sm"
                  >
                    {item.label}
                  </Link>
                ))}
              </nav>
            </div>

            <div className="flex flex-col gap-gutter-sm">
              <Link
                to="/dashboard"
                onClick={() => setIsMobileMenuOpen(false)}
                className={getButtonClasses({ variant: 'secondary', fullWidth: true })}
              >
                See the demo
              </Link>
              <Link
                to="/auth?mode=login"
                onClick={() => setIsMobileMenuOpen(false)}
                className={getButtonClasses({ variant: 'secondary', fullWidth: true })}
              >
                Log in
              </Link>
              <Link
                to="/auth?mode=signup"
                onClick={() => setIsMobileMenuOpen(false)}
                className={getButtonClasses({ variant: 'primary', fullWidth: true })}
              >
                Get started
              </Link>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
