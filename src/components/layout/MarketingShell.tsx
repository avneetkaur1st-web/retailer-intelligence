import { Menu, X } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Link, useLocation } from 'react-router-dom'
import {
  MARKETING_ANCHOR_LINKS,
  MARKETING_FOOTER_LINKS,
} from '../../data/navigation.ts'
import { useAccessibleDialog } from '../../hooks/useAccessibleDialog.ts'
import { Button } from '../ui/Button.tsx'
import { getButtonClasses } from '../ui/buttonStyles.ts'
import { BrandLogo } from './BrandLogo.tsx'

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
      <header className="sticky top-0 z-40 h-16 bg-surface/85 backdrop-blur-md border-b border-outline-variant">
        <div className="max-w-7xl mx-auto px-gutter-md sm:px-gutter-lg h-full flex items-center justify-between gap-gutter-sm sm:gap-gutter-md">
          <BrandLogo size="md" to="/" />

          <nav aria-label="Primary" className="hidden lg:flex items-center gap-gutter-lg xl:gap-gutter-xl">
            {MARKETING_ANCHOR_LINKS.map((item) => (
              <Link
                key={item.hash}
                to={item.to}
                onClick={() => handleAnchorClick(item.hash)}
                className="whitespace-nowrap font-label text-label-lg text-on-surface-variant hover:text-on-surface transition-colors duration-state-change ease-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded"
              >
                {item.label}
              </Link>
            ))}
          </nav>

          <div className="flex items-center gap-gutter-sm">
            <span className="hidden xl:inline-flex">
              <Link
                to="/dashboard"
                className={getButtonClasses({
                  variant: 'secondary',
                  size: 'md',
                })}
              >
                Product Demo
              </Link>
            </span>
            <span className="hidden sm:inline-flex">
              <Link
                to="/auth?mode=login"
                className={getButtonClasses({
                  variant: 'secondary',
                  size: 'md',
                })}
              >
                Log In
              </Link>
            </span>
            <Link
              to="/auth?mode=signup"
              className={getButtonClasses({
                variant: 'primary',
                size: 'md',
                compactMobilePadding: true,
              })}
            >
              Get Started
            </Link>
            <Button
              variant="icon"
              aria-label="Open navigation menu"
              aria-expanded={isMobileMenuOpen}
              aria-controls={mobileDrawerId}
              onClick={() => setIsMobileMenuOpen(true)}
              className="lg:hidden"
            >
              <Menu className="w-5 h-5" />
            </Button>
          </div>
        </div>
      </header>

      <main id="top" className="flex-1">
        {children}
      </main>

      <footer className="border-t border-outline-variant bg-surface py-gutter-xl">
        <div className="max-w-7xl mx-auto px-gutter-md sm:px-gutter-lg flex flex-col sm:flex-row items-center justify-between gap-gutter-md">
          <div className="flex flex-wrap items-center justify-center sm:justify-start gap-gutter-sm">
            <span className="font-title text-title-md text-on-surface">
              Retailer Intelligence
            </span>
            <span className="font-label text-label-sm text-on-surface-variant">
              • Made for Indian Retail
            </span>
          </div>
          <nav
            aria-label="Footer navigation"
            className="flex flex-wrap items-center justify-center gap-gutter-lg"
          >
            {MARKETING_FOOTER_LINKS.map((link) => (
              <Link
                key={link.to}
                to={link.to}
                className="font-label text-label-sm text-on-surface-variant hover:text-on-surface transition-colors duration-state-change ease-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded"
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
          className="fixed inset-0 z-50 lg:hidden flex justify-end bg-surface/80 backdrop-blur-sm"
        >
          <div
            ref={panelRef}
            role="dialog"
            aria-modal="true"
            aria-label="Mobile landing navigation"
            tabIndex={-1}
            className="relative z-10 w-72 max-w-[85vw] min-h-screen bg-surface-container-low border-l border-outline-variant p-gutter-md flex flex-col justify-between gap-gutter-lg overflow-y-auto focus:outline-none"
          >
            <div className="flex flex-col gap-gutter-lg">
              <div className="flex items-center justify-between gap-gutter-sm">
                <Link
                  to="/"
                  onClick={() => setIsMobileMenuOpen(false)}
                  className="rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  <BrandLogo size="sm" />
                </Link>
                <button
                  ref={closeButtonRef}
                  type="button"
                  onClick={() => setIsMobileMenuOpen(false)}
                  aria-label="Close navigation menu"
                  className="p-gutter-xs rounded text-on-surface-variant hover:text-on-surface transition-colors duration-state-change ease-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent cursor-pointer shrink-0"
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
                    className="px-gutter-md py-gutter-sm rounded font-label text-label-lg text-on-surface-variant hover:bg-surface-container hover:text-on-surface transition-colors duration-state-change ease-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  >
                    {item.label}
                  </Link>
                ))}
              </nav>
            </div>

            <div className="flex flex-col gap-gutter-sm pt-gutter-md border-t border-outline-variant">
              <Link
                to="/dashboard"
                onClick={() => setIsMobileMenuOpen(false)}
                className={getButtonClasses({
                  variant: 'secondary',
                  size: 'md',
                  fullWidth: true,
                })}
              >
                Product Demo
              </Link>
              <Link
                to="/auth?mode=login"
                onClick={() => setIsMobileMenuOpen(false)}
                className={getButtonClasses({
                  variant: 'secondary',
                  size: 'md',
                  fullWidth: true,
                })}
              >
                Log In
              </Link>
              <Link
                to="/auth?mode=signup"
                onClick={() => setIsMobileMenuOpen(false)}
                className={getButtonClasses({
                  variant: 'primary',
                  size: 'md',
                  fullWidth: true,
                })}
              >
                Get Started
              </Link>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
