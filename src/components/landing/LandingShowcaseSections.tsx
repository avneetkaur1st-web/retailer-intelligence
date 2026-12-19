import {
  AlertTriangle,
  ArrowRight,
  Bot,
  Lock,
  Mic,
  Package,
  ShieldAlert,
} from 'lucide-react'
import { Link } from 'react-router-dom'
import {
  DEAD_STOCK_HIGHLIGHTS,
  LOW_STOCK_ALERTS,
} from '../../data/dashboardData.ts'
import {
  LANDING_FEATURE_PILLARS,
  SAMPLE_COPILOT_EXCHANGE,
} from '../../data/landingData.ts'
import { ANONYMIZED_PITCH_PROFILES } from '../../data/marketplaceData.ts'
import { ActionCard } from '../shared/ActionCard.tsx'
import { Badge } from '../ui/Badge.tsx'
import { getButtonClasses } from '../ui/buttonStyles.ts'

export function LandingCapabilitiesAndRadar() {
  const topDeadStock = DEAD_STOCK_HIGHLIGHTS[0]
  const topLowStock = LOW_STOCK_ALERTS[0]

  return (
    <section
      id="features"
      aria-label="Enterprise Retail OS features"
      className="bg-surface-container-low/60 border-y border-outline-variant py-section-lg"
    >
      <div className="max-w-7xl mx-auto px-gutter-md sm:px-gutter-lg flex flex-col gap-gutter-xl">
        {/* Section Heading */}
        <div className="max-w-2xl flex flex-col gap-gutter-xs">
          <span className="font-mono text-mono-md text-accent">
            RETAILER INTELLIGENCE MODULES
          </span>
          <h2 className="font-headline text-headline-lg-mobile sm:text-headline-lg text-on-surface">
            Enterprise Retail OS Built for Indian Store Workflows
          </h2>
          <p className="font-body text-body-lg text-on-surface-variant">
            Every workspace below runs interactively in this frontend demo using sample store figures, local spreadsheet parsing, and simulated workflows.
          </p>
        </div>

        {/* 4-Pillar Feature Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-gutter-md">
          {LANDING_FEATURE_PILLARS.map((pillar) => {
            const IconComponent = pillar.icon
            return (
              <article
                key={pillar.id}
                className="rounded-md bg-surface-container border border-outline-variant p-gutter-lg flex flex-col justify-between gap-gutter-md"
              >
                <div className="flex flex-col gap-gutter-sm">
                  <div className="flex items-center justify-between gap-gutter-sm">
                    <span
                      className="w-10 h-10 rounded-md bg-accent-container text-on-accent-container flex items-center justify-center shrink-0"
                      aria-hidden="true"
                    >
                      <IconComponent className="w-5 h-5" />
                    </span>
                    <Badge variant="neutral">{pillar.badgeLabel}</Badge>
                  </div>

                  <h3 className="font-title text-title-lg text-on-surface mt-gutter-xs">
                    {pillar.title}
                  </h3>
                  <p className="font-body text-body-md text-on-surface-variant">
                    {pillar.description}
                  </p>

                  {pillar.disclaimerNote ? (
                    <p className="rounded bg-surface-container-low border border-outline-variant p-gutter-sm font-label text-label-sm text-on-surface-variant">
                      {pillar.disclaimerNote}
                    </p>
                  ) : null}
                </div>

                <div className="pt-gutter-sm border-t border-outline-variant">
                  <Link
                    to={pillar.to}
                    className={getButtonClasses({
                      variant: 'secondary',
                      size: 'sm',
                      fullWidth: true,
                    })}
                  >
                    <span>{pillar.ctaLabel}</span>
                    <ArrowRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  </Link>
                </div>
              </article>
            )
          })}
        </div>

        {/* Deep-Dive Split: Dead-Stock Radar + Bilingual AI Co-Pilot */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-lg">
          {/* Dead-Stock Radar (lg:col-span-7) */}
          <article className="lg:col-span-7 rounded-md bg-surface-container border border-outline-variant p-gutter-lg flex flex-col justify-between gap-gutter-md">
            <div className="flex flex-col gap-gutter-md">
              <div className="flex flex-wrap items-start justify-between gap-gutter-sm">
                <div className="flex items-center gap-gutter-sm">
                  <span
                    className="w-10 h-10 rounded-md bg-error-container text-on-error-container flex items-center justify-center shrink-0"
                    aria-hidden="true"
                  >
                    <AlertTriangle className="w-5 h-5" />
                  </span>
                  <div>
                    <h3 className="font-title text-title-lg text-on-surface">
                      Dead-Stock &amp; Reorder Radar
                    </h3>
                    <p className="font-label text-label-sm text-on-surface-variant">
                      Illustrative SKU alerts from sample store inventory
                    </p>
                  </div>
                </div>
                <Badge variant="error">Sample Alerts (Demo)</Badge>
              </div>

              <div className="flex flex-col gap-gutter-sm">
                {/* Low-Stock Alert Row */}
                <div className="rounded bg-surface-container-low border border-outline-variant p-gutter-md flex flex-wrap items-center justify-between gap-gutter-sm">
                  <div className="flex items-center gap-gutter-sm min-w-0">
                    <Package
                      className="w-4 h-4 text-warning shrink-0"
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <p className="font-title text-title-md text-on-surface">
                        {topLowStock.productName}
                      </p>
                      <p className="font-label text-label-sm text-on-surface-variant">
                        {topLowStock.stockCoverLabel} • Demo reorder queue
                      </p>
                    </div>
                  </div>
                  <Badge variant="warning">Low Stock • Reorder</Badge>
                </div>

                {/* Dead-Stock Alert Row */}
                <div className="rounded bg-surface-container-low border border-outline-variant p-gutter-md flex flex-col gap-gutter-xs">
                  <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
                    <div className="min-w-0">
                      <p className="font-title text-title-md text-on-surface">
                        {topDeadStock.productName}
                      </p>
                      <p className="font-label text-label-sm text-on-surface-variant">
                        {topDeadStock.unitsLabel} • Unsold {topDeadStock.unsoldDays} days (Demo)
                      </p>
                    </div>
                    <Badge variant="error">
                      Dead Stock • {topDeadStock.lockedAmount}
                    </Badge>
                  </div>
                  <p className="font-body text-body-md text-on-surface-variant">
                    {topDeadStock.aiTip}
                  </p>
                </div>
              </div>
            </div>

            <div className="pt-gutter-sm border-t border-outline-variant flex flex-wrap items-center justify-between gap-gutter-sm">
              <span className="font-label text-label-sm text-on-surface-variant">
                Supports real .csv, .xlsx &amp; .xls browser import
              </span>
              <div className="flex flex-wrap items-center gap-gutter-sm">
                <Link
                  to="/dashboard"
                  className={getButtonClasses({
                    variant: 'secondary',
                    size: 'sm',
                  })}
                >
                  View Dashboard
                </Link>
                <Link
                  to="/inventory"
                  className={getButtonClasses({
                    variant: 'primary',
                    size: 'sm',
                  })}
                >
                  <span>Open Inventory</span>
                  <ArrowRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                </Link>
              </div>
            </div>
          </article>

          {/* Bilingual AI Co-Pilot Showcase (lg:col-span-5) */}
          <article
            id="copilot"
            className="lg:col-span-5 rounded-md bg-surface-container border border-electric-blue/35 p-gutter-lg flex flex-col justify-between gap-gutter-md"
          >
            <div className="flex flex-col gap-gutter-md">
              <div className="flex flex-wrap items-start justify-between gap-gutter-sm">
                <div className="flex items-center gap-gutter-sm">
                  <span
                    className="w-10 h-10 rounded-md bg-primary-container border border-electric-blue/40 text-accent flex items-center justify-center shrink-0"
                    aria-hidden="true"
                  >
                    <Mic className="w-5 h-5" />
                  </span>
                  <div>
                    <h3 className="font-title text-title-lg text-on-surface">
                      Hindi &amp; English AI Co-Pilot
                    </h3>
                    <p className="font-label text-label-sm text-on-surface-variant">
                      Browser Web Speech input • Simulated replies
                    </p>
                  </div>
                </div>
                <Badge variant="neutral">Simulated Demo</Badge>
              </div>

              {/* Sample 2-bubble Conversation */}
              <div className="flex flex-col gap-gutter-sm">
                <div className="self-end max-w-[90%] rounded-md bg-primary-container text-on-primary-container px-gutter-md py-gutter-sm">
                  <span className="font-label text-label-sm text-accent block mb-0.5">
                    Store Owner (Hinglish Sample)
                  </span>
                  <p className="font-body text-body-md">
                    {SAMPLE_COPILOT_EXCHANGE.userQuestion}
                  </p>
                </div>

                <div className="self-start max-w-[95%] rounded-md bg-surface-container-low border border-outline-variant px-gutter-md py-gutter-sm">
                  <span className="font-label text-label-sm text-accent flex items-center gap-gutter-xs mb-0.5">
                    <Bot className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>AI Business Co-Pilot (Simulated)</span>
                  </span>
                  <p className="font-body text-body-md text-on-surface-variant">
                    {SAMPLE_COPILOT_EXCHANGE.aiAnswer}
                  </p>
                </div>
              </div>
            </div>

            <div className="pt-gutter-sm border-t border-outline-variant flex items-center justify-between gap-gutter-sm">
              <span className="font-label text-label-sm text-on-surface-variant">
                EN / HI toggle included
              </span>
              <Link
                to="/copilot"
                className={getButtonClasses({ variant: 'primary', size: 'sm' })}
              >
                <span>Open AI Co-Pilot</span>
                <ArrowRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              </Link>
            </div>
          </article>
        </div>
      </div>
    </section>
  )
}

export function LandingMarketplaceShowcase() {
  const samplePitch = ANONYMIZED_PITCH_PROFILES[0]

  return (
    <section
      id="marketplace"
      aria-label="Blind Pitch Marketplace showcase"
      className="py-section-lg"
    >
      <div className="max-w-7xl mx-auto px-gutter-md sm:px-gutter-lg flex flex-col gap-gutter-xl">
        <div className="rounded-lg bg-surface-container border border-outline-variant p-gutter-lg sm:p-gutter-xl grid grid-cols-1 lg:grid-cols-12 gap-gutter-xl items-center">
          {/* Left Narrative & CTAs */}
          <div className="lg:col-span-7 flex flex-col gap-gutter-md min-w-0">
            <div className="flex flex-wrap items-center gap-gutter-xs">
              <Badge variant="accent">Simulated Investor Workflow</Badge>
              <Badge variant="neutral">Frontend Demo Only</Badge>
            </div>

            <h2 className="font-headline text-headline-lg-mobile sm:text-headline-lg text-on-surface">
              Raise Growth Capital Without Exposing Your Store Identity
            </h2>

            <p className="font-body text-body-lg text-on-surface-variant">
              Businesses appear in the Blind Pitch Marketplace as anonymized{' '}
              <span className="font-mono text-accent">#RI-XXXX</span> profiles showing only coarse location and illustrative financial ranges. Only the store owner can approve or reject incoming inquiries.
            </p>

            <div className="rounded-md bg-warning-container/25 border border-warning/40 p-gutter-md flex items-start gap-gutter-xs">
              <ShieldAlert
                className="w-4 h-4 text-warning shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <p className="font-body text-body-md text-on-surface-variant text-xs leading-relaxed">
                Simulated Frontend Disclosure: Anonymization and owner-consent disclosure are simulated in local browser state. This demo does not provide production-grade privacy/security, backend RLS, live investor connections, or a legally binding NDA.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-gutter-sm pt-gutter-xs">
              <Link
                to="/marketplace"
                className={getButtonClasses({ variant: 'primary', size: 'md' })}
              >
                <span>Explore Blind Pitch Marketplace</span>
                <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
              </Link>
              <Link
                to="/approvals"
                className={getButtonClasses({
                  variant: 'secondary',
                  size: 'md',
                })}
              >
                Preview Owner Approvals
              </Link>
            </div>
          </div>

          {/* Right Anonymized Pitch Card Preview */}
          <div className="lg:col-span-5 min-w-0">
            <ActionCard
              eyebrow={samplePitch.eyebrow}
              title={samplePitch.sectorTitle}
              subtitle={samplePitch.coarseLocation}
              statusBadge={
                <Badge variant={samplePitch.trustBadgeVariant}>
                  {samplePitch.trustBadgeLabel}
                </Badge>
              }
              metrics={[
                {
                  label: 'Illustrative Annual Revenue',
                  value: samplePitch.annualRevenueRange,
                },
                {
                  label: 'Illustrative EBITDA Margin',
                  value: samplePitch.ebitdaMarginLabel,
                  tone: 'success',
                },
              ]}
              footerLeft={
                <div className="flex flex-col gap-0.5">
                  <span className="font-title text-title-md text-on-surface tabular-nums">
                    {samplePitch.raiseAmountLabel}
                  </span>
                  <span className="font-label text-label-sm text-on-surface-variant">
                    {samplePitch.raiseStructureLabel}
                  </span>
                </div>
              }
              footerActions={
                <Link
                  to="/marketplace"
                  className={getButtonClasses({
                    variant: 'secondary',
                    size: 'sm',
                  })}
                >
                  View in Demo
                </Link>
              }
            >
              <div className="rounded bg-surface-container-low border border-outline-variant px-gutter-sm py-gutter-xs flex items-center gap-gutter-xs">
                <Lock
                  className="w-3.5 h-3.5 text-accent shrink-0"
                  aria-hidden="true"
                />
                <span className="font-label text-label-sm text-on-surface-variant">
                  Store identity stays concealed until simulated owner consent.
                </span>
              </div>
            </ActionCard>
          </div>
        </div>
      </div>
    </section>
  )
}

export function LandingFinalCta() {
  return (
    <section aria-label="Explore Product Demo" className="pb-section-lg">
      <div className="max-w-7xl mx-auto px-gutter-md sm:px-gutter-lg">
        <div className="rounded-lg bg-primary-container/35 border border-electric-blue/35 p-gutter-lg sm:p-gutter-xl text-center flex flex-col items-center gap-gutter-md">
          <Badge variant="accent">Interactive Frontend Demo</Badge>
          <h2 className="font-headline text-headline-lg-mobile sm:text-headline-lg text-on-surface max-w-2xl">
            Explore the Complete Retailer Intelligence Demo
          </h2>
          <p className="font-body text-body-lg text-on-surface-variant max-w-2xl">
            Walk through all seven screens locally in your browser — from dead-stock inventory uploads and bilingual AI guidance to government scheme discovery and simulated investor consent approvals.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-gutter-sm pt-gutter-xs">
            <Link
              to="/auth?mode=signup"
              className={getButtonClasses({ variant: 'primary', size: 'lg' })}
            >
              <span>Get Started</span>
              <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
            </Link>
            <Link
              to="/auth?mode=login"
              className={getButtonClasses({ variant: 'secondary', size: 'lg' })}
            >
              Log In
            </Link>
            <Link
              to="/dashboard"
              className={getButtonClasses({ variant: 'secondary', size: 'lg' })}
            >
              Explore Product Demo
            </Link>
            <Link
              to="/schemes"
              className={getButtonClasses({ variant: 'secondary', size: 'lg' })}
            >
              Browse Government Schemes
            </Link>
            <Link
              to="/marketplace"
              className={getButtonClasses({ variant: 'secondary', size: 'lg' })}
            >
              Investor Deal Discovery
            </Link>
          </div>
        </div>
      </div>
    </section>
  )
}
