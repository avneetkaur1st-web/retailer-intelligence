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
import { getButtonClasses } from '../ui/buttonStyles.ts'

const CONTAINER_CLASSES =
  'max-w-[1440px] mx-auto px-gutter-md sm:px-gutter-xl lg:px-14 py-section lg:py-section-lg'

const HEADING_CLASSES =
  'font-headline text-headline-lg-mobile sm:text-headline-lg'

const TEXT_LINK_CLASSES =
  'font-label text-label-lg text-accent underline underline-offset-4 decoration-accent/50 hover:decoration-accent rounded-sm'

export function LandingFeatures() {
  return (
    <section id="features" aria-labelledby="features-title" className="scroll-mt-16">
      <div className={`${CONTAINER_CLASSES} flex flex-col gap-gutter-xl`}>
        <h2 id="features-title" className={HEADING_CLASSES}>
          One workspace for the whole shop
        </h2>

        <ul className="border-t border-outline">
          {LANDING_FEATURE_PILLARS.map((pillar) => (
            <li
              key={pillar.id}
              className="border-b border-outline-variant py-gutter-lg grid grid-cols-1 lg:grid-cols-[minmax(0,4fr)_minmax(0,6fr)_minmax(0,2fr)] gap-x-gutter-xl gap-y-gutter-sm"
            >
              <h3 className="font-headline text-headline-sm">{pillar.title}</h3>
              <div className="flex flex-col gap-gutter-xs">
                <p className="font-body text-body-lg">{pillar.description}</p>
                {pillar.disclaimerNote ? (
                  <p className="font-body text-body-md text-on-surface-variant">
                    {pillar.disclaimerNote}
                  </p>
                ) : null}
              </div>
              <div className="lg:text-right">
                <Link to={pillar.to} className={TEXT_LINK_CLASSES}>
                  {pillar.ctaLabel}
                </Link>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}

export function LandingStockAndCopilot() {
  const topDeadStock = DEAD_STOCK_HIGHLIGHTS[0]
  const topLowStock = LOW_STOCK_ALERTS[0]

  return (
    <div className="bg-cream">
      <div
        className={`${CONTAINER_CLASSES} grid grid-cols-1 lg:grid-cols-2 gap-x-section-lg gap-y-section`}
      >
        <section aria-labelledby="stock-title" className="min-w-0">
          <h2 id="stock-title" className="font-headline text-headline-md">
            What needs a look today
          </h2>
          <p className="mt-gutter-sm font-body text-body-md text-on-surface-variant">
            Two alerts from the sample shop.
          </p>

          <dl className="mt-gutter-lg border-t border-outline">
            <div className="border-b border-outline-variant py-gutter-md">
              <dt className="font-label text-label-md text-warning">Running low</dt>
              <dd className="mt-gutter-xs">
                <span className="block font-title text-title-lg">
                  {topLowStock.productName}
                </span>
                <span className="block font-body text-body-md text-on-surface-variant">
                  {topLowStock.stockCoverLabel}
                </span>
              </dd>
            </div>
            <div className="border-b border-outline-variant py-gutter-md">
              <dt className="font-label text-label-md text-error">Not selling</dt>
              <dd className="mt-gutter-xs">
                <span className="flex flex-wrap items-baseline justify-between gap-x-gutter-md">
                  <span className="font-title text-title-lg">
                    {topDeadStock.productName}
                  </span>
                  <span className="font-title text-title-lg tabular-nums">
                    {topDeadStock.lockedAmount}
                  </span>
                </span>
                <span className="block font-body text-body-md text-on-surface-variant">
                  {topDeadStock.unitsLabel}, unsold for {topDeadStock.unsoldDays} days
                </span>
                <span className="mt-gutter-sm block font-body text-body-md">
                  {topDeadStock.aiTip}
                </span>
              </dd>
            </div>
          </dl>

          <div className="mt-gutter-lg flex flex-wrap items-center gap-x-gutter-lg gap-y-gutter-sm">
            <Link to="/inventory" className={TEXT_LINK_CLASSES}>
              Open inventory
            </Link>
            <Link to="/dashboard" className={TEXT_LINK_CLASSES}>
              View dashboard
            </Link>
          </div>
        </section>

        <section
          id="copilot"
          aria-labelledby="copilot-title"
          className="min-w-0 scroll-mt-24"
        >
          <h2 id="copilot-title" className="font-headline text-headline-md">
            Ask in Hindi or English
          </h2>
          <p className="mt-gutter-sm font-body text-body-md text-on-surface-variant">
            Type or speak. The answers are simulated from sample data.
          </p>

          <div className="mt-gutter-lg flex flex-col gap-gutter-md">
            <p className="self-end max-w-[88%] rounded-lg bg-golden px-gutter-lg py-gutter-md font-body text-body-lg">
              <span className="sr-only">Sample question: </span>
              {SAMPLE_COPILOT_EXCHANGE.userQuestion}
            </p>
            <p className="self-start max-w-[94%] rounded-lg bg-peach px-gutter-lg py-gutter-md font-body text-body-lg">
              <span className="sr-only">Sample answer: </span>
              {SAMPLE_COPILOT_EXCHANGE.aiAnswer}
            </p>
          </div>

          <div className="mt-gutter-lg">
            <Link to="/copilot" className={TEXT_LINK_CLASSES}>
              Open the AI assistant
            </Link>
          </div>
        </section>
      </div>
    </div>
  )
}

export function LandingMarketplaceShowcase() {
  const samplePitch = ANONYMIZED_PITCH_PROFILES[0]

  return (
    <section
      id="marketplace"
      aria-labelledby="marketplace-title"
      className="scroll-mt-16"
    >
      <div
        className={`${CONTAINER_CLASSES} grid grid-cols-1 lg:grid-cols-2 gap-x-section-lg gap-y-section items-start`}
      >
        <div className="min-w-0">
          <h2 id="marketplace-title" className={HEADING_CLASSES}>
            Look for funding without naming your shop
          </h2>
          <p className="mt-gutter-lg max-w-[56ch] font-body text-body-lg">
            Investors see a number, a rough location and a range of figures. Only the
            owner can accept or reject a request.
          </p>
          <p className="mt-gutter-md max-w-[60ch] font-body text-body-md text-on-surface-variant">
            This part is a simulation in your browser. It does not connect to live
            investors, and it does not provide production-grade privacy or a legally
            binding NDA.
          </p>
          <div className="mt-gutter-xl flex flex-wrap gap-gutter-md">
            <Link
              to="/marketplace"
              className={getButtonClasses({ variant: 'primary', size: 'lg' })}
            >
              Explore the marketplace
            </Link>
            <Link
              to="/approvals"
              className={getButtonClasses({ variant: 'secondary', size: 'lg' })}
            >
              See owner approvals
            </Link>
          </div>
        </div>

        <article className="min-w-0 rounded-xl bg-pink p-gutter-lg sm:p-gutter-xl">
          <p className="font-label text-label-md">
            Sample. {samplePitch.eyebrow}
          </p>
          <h3 className="mt-gutter-sm font-headline text-headline-md">
            {samplePitch.sectorTitle}
          </h3>
          <p className="mt-gutter-xs font-body text-body-md">
            {samplePitch.coarseLocation}
          </p>

          <dl className="mt-gutter-lg border-t border-chocolate/40">
            {[
              { label: 'Yearly revenue', value: samplePitch.annualRevenueRange },
              { label: 'EBITDA margin', value: samplePitch.ebitdaMarginLabel },
              { label: samplePitch.raiseStructureLabel, value: samplePitch.raiseAmountLabel },
            ].map((row) => (
              <div
                key={row.label}
                className="border-b border-chocolate/20 py-gutter-md flex flex-wrap items-baseline justify-between gap-x-gutter-md gap-y-gutter-xs"
              >
                <dt className="font-label text-label-lg">{row.label}</dt>
                <dd className="font-headline text-headline-sm tabular-nums">
                  {row.value}
                </dd>
              </div>
            ))}
          </dl>

          <p className="mt-gutter-lg font-body text-body-md">
            {samplePitch.growthOpportunity}
          </p>
        </article>
      </div>
    </section>
  )
}

export function LandingFinalCta() {
  return (
    <section aria-labelledby="cta-title" className="bg-golden">
      <div
        className={`${CONTAINER_CLASSES} flex flex-col lg:flex-row lg:items-end justify-between gap-gutter-xl`}
      >
        <div>
          <h2 id="cta-title" className={HEADING_CLASSES}>
            Set up your shop
          </h2>
          <p className="mt-gutter-md max-w-[52ch] font-body text-body-lg">
            Create an account and add your shop, or look around the demo first. Already
            have an account?{' '}
            <Link
              to="/auth?mode=login"
              className="font-semibold underline underline-offset-4 rounded-sm"
            >
              Log in
            </Link>
          </p>
        </div>
        <div className="flex flex-wrap gap-gutter-md">
          <Link
            to="/auth?mode=signup"
            className={getButtonClasses({ variant: 'dark', size: 'lg' })}
          >
            Get started
          </Link>
          <Link
            to="/dashboard"
            className={getButtonClasses({
              variant: 'secondary',
              size: 'lg',
              className: 'hover:bg-cream/50!',
            })}
          >
            See the demo
          </Link>
        </div>
      </div>
    </section>
  )
}
