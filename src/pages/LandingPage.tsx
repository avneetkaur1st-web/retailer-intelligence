import { ArrowRight, Info } from 'lucide-react'
import { Link } from 'react-router-dom'
import { HeroDashboardPreview } from '../components/landing/HeroDashboardPreview.tsx'
import {
  LandingCapabilitiesAndRadar,
  LandingFinalCta,
  LandingMarketplaceShowcase,
} from '../components/landing/LandingShowcaseSections.tsx'
import { Badge } from '../components/ui/Badge.tsx'
import { StatusBanner } from '../components/ui/StatusBanner.tsx'
import { getButtonClasses } from '../components/ui/buttonStyles.ts'
import {
  HERO_SAMPLE_METRICS,
  LANDING_DEMO_DISCLAIMER,
} from '../data/landingData.ts'

export function LandingPage() {
  return (
    <div className="flex flex-col min-w-0">
      {/* Top Interactive Demo Banner */}
      <div className="max-w-7xl w-full mx-auto px-gutter-md sm:px-gutter-lg pt-gutter-md">
        <StatusBanner
          tone="info"
          icon={<Info className="w-4 h-4 text-accent" />}
          description={LANDING_DEMO_DISCLAIMER}
          badge={<Badge variant="neutral">Interactive Frontend Demo</Badge>}
        />
      </div>

      {/* Hero Section */}
      <section
        aria-label="Retailer Intelligence overview"
        className="pt-section pb-section-lg"
      >
        <div className="max-w-7xl mx-auto px-gutter-md sm:px-gutter-lg grid grid-cols-1 lg:grid-cols-12 gap-gutter-xl items-center">
          {/* Left Pitch & CTAs */}
          <div className="lg:col-span-6 flex flex-col items-start gap-gutter-lg min-w-0">
            <Badge variant="accent">
              Interactive Frontend Demo • Indian Retail OS
            </Badge>

            <h1 className="font-display text-display-lg-mobile sm:text-display-lg text-on-surface">
              Inventory Clarity, Bilingual AI &amp; Growth Discovery for Indian Retailers.
            </h1>

            <p className="font-body text-body-lg text-on-surface-variant max-w-xl">
              Spot dead stock before it locks up working capital, review store metrics in English or Hindi, explore official government schemes, and preview anonymized investor pitch workflows.
            </p>

            <div className="flex flex-wrap items-center gap-gutter-sm">
              <Link
                to="/auth?mode=signup"
                className={getButtonClasses({ variant: 'primary', size: 'lg' })}
              >
                <span>Get Started</span>
                <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
              </Link>
              <Link
                to="/auth?mode=login"
                className={getButtonClasses({
                  variant: 'secondary',
                  size: 'lg',
                })}
              >
                Log In
              </Link>
              <Link
                to="/dashboard"
                className={getButtonClasses({
                  variant: 'secondary',
                  size: 'lg',
                })}
              >
                Product Demo
              </Link>
              <Link
                to="/#features"
                className={getButtonClasses({
                  variant: 'secondary',
                  size: 'lg',
                })}
              >
                Explore Features
              </Link>
            </div>

            {/* 3-Column Illustrative Sample Metrics Bar */}
            <div className="w-full pt-gutter-md border-t border-outline-variant flex flex-col gap-gutter-xs">
              <span className="font-label text-label-sm text-on-surface-variant">
                ILLUSTRATIVE SAMPLE STORE FIGURES (DEMO DATA)
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-gutter-md pt-gutter-xs">
                {HERO_SAMPLE_METRICS.map((metric) => (
                  <div
                    key={metric.label}
                    className="rounded bg-surface-container-low border border-outline-variant p-gutter-sm"
                  >
                    <p className="font-headline text-headline-md text-accent tabular-nums">
                      {metric.value}
                    </p>
                    <p className="font-label text-label-sm text-on-surface">
                      {metric.label}
                    </p>
                    <p className="font-label text-label-sm text-on-surface-variant">
                      {metric.helper}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Right Dashboard Preview Mockup */}
          <div className="lg:col-span-6 min-w-0">
            <HeroDashboardPreview />
          </div>
        </div>
      </section>

      {/* Feature Pillars, Dead-Stock Radar & AI Co-Pilot Showcase */}
      <LandingCapabilitiesAndRadar />

      {/* Blind Pitch & Owner Consent Showcase */}
      <LandingMarketplaceShowcase />

      {/* Final Product Demo CTA */}
      <LandingFinalCta />
    </div>
  )
}
