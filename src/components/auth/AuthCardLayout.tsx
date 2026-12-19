import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { BrandLogo } from '../layout/BrandLogo.tsx'
import { getButtonClasses } from '../ui/buttonStyles.ts'

export interface AuthCardLayoutProps {
  title: string
  description?: string
  eyebrow?: string
  badge?: ReactNode
  footer?: ReactNode
  children: ReactNode
}

export function AuthCardLayout({
  title,
  description,
  eyebrow,
  badge,
  footer,
  children,
}: AuthCardLayoutProps) {
  return (
    <div className="min-h-screen bg-surface text-on-surface font-body antialiased flex flex-col">
      <header className="sticky top-0 z-30 h-16 bg-surface/85 backdrop-blur-md border-b border-outline-variant">
        <div className="max-w-7xl mx-auto px-gutter-md sm:px-gutter-lg h-full flex items-center justify-between gap-gutter-sm">
          <BrandLogo size="md" to="/" />

          <Link
            to="/"
            className={getButtonClasses({
              variant: 'secondary',
              size: 'sm',
            })}
          >
            Back to Home
          </Link>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-gutter-md py-section">
        <section
          aria-labelledby="auth-card-title"
          className="w-full max-w-md rounded-lg bg-surface-container border border-outline-variant p-gutter-lg sm:p-gutter-xl flex flex-col gap-gutter-lg"
        >
          <header className="flex flex-col gap-gutter-xs">
            {eyebrow || badge ? (
              <div className="flex flex-wrap items-center justify-between gap-gutter-xs">
                {eyebrow ? (
                  <span className="font-mono text-mono-md text-accent">
                    {eyebrow}
                  </span>
                ) : (
                  <span />
                )}
                {badge}
              </div>
            ) : null}

            <h1
              id="auth-card-title"
              className="font-headline text-headline-md text-on-surface"
            >
              {title}
            </h1>

            {description ? (
              <p className="font-body text-body-md text-on-surface-variant">
                {description}
              </p>
            ) : null}
          </header>

          <div className="flex flex-col gap-gutter-md">{children}</div>

          {footer ? (
            <footer className="pt-gutter-md border-t border-outline-variant">
              {footer}
            </footer>
          ) : null}
        </section>
      </main>
    </div>
  )
}
