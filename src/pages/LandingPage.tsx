import { Link } from 'react-router-dom'
import { HeroDashboardPreview } from '../components/landing/HeroDashboardPreview.tsx'
import {
  LandingFeatures,
  LandingFinalCta,
  LandingMarketplaceShowcase,
  LandingStockAndCopilot,
} from '../components/landing/LandingShowcaseSections.tsx'
import { getButtonClasses } from '../components/ui/buttonStyles.ts'
import { LANDING_DEMO_DISCLAIMER } from '../data/landingData.ts'

const HIGHLIGHTS = [
  {
    title: 'Stock that speaks up',
    description: 'See what is running low, and what has stopped selling.',
    to: '/#features',
    markerClassName: 'bg-orange',
  },
  {
    title: 'Ask in English or Hindi',
    description: 'Questions about sales and stock, with demo answers for now.',
    to: '/#copilot',
    markerClassName: 'bg-golden',
  },
  {
    title: 'Schemes that may fit',
    description: 'Government support to check, with links to the official sites.',
    to: '/schemes',
    markerClassName: 'bg-pink',
  },
  {
    title: 'Meet investors',
    description: 'Publish an anonymized pitch and share your store identity only after you approve.',
    to: '/#marketplace',
    markerClassName: 'bg-surface-container-highest',
  },
] as const

export function LandingPage() {
  return (
    <>
      <section
        aria-labelledby="landing-title"
        className="max-w-[1440px] mx-auto px-gutter-md sm:px-gutter-xl lg:px-14 pt-gutter-xl lg:pt-gutter-md pb-section grid grid-cols-1 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] gap-x-section gap-y-section items-center"
      >
        <div className="flex flex-col items-start min-w-0">
          <h1
            id="landing-title"
            className="font-headline font-extrabold tracking-[-0.02em] leading-[1.04] text-[clamp(2rem,9vw,4rem)] lg:text-[clamp(3rem,5.1vw,4.9rem)]"
          >
            <span className="block hero-fade-up hero-headline-sweep hero-delay-1">Know what sold,</span>
            <span className="block hero-fade-up hero-headline-sweep hero-delay-2">what is low and</span>
            <span className="block hero-fade-up hero-headline-sweep hero-delay-3">what to buy.</span>
          </h1>
          <p className="mt-gutter-lg max-w-[36ch] font-body text-[18px] sm:text-[21px] leading-[1.5] hero-fade-up hero-delay-4">
            Billing, stock, staff and salaries for your shop, in one place you can read
            at a glance.
          </p>
          <div className="mt-gutter-xl flex flex-wrap gap-gutter-md">
            <Link
              to="/auth?mode=signup"
              className={getButtonClasses({
                variant: 'primary',
                size: 'lg',
                className: 'min-h-14! text-[17px]! hero-fade-up hero-delay-5 hero-cta-feedback',
              })}
            >
              Get started
            </Link>
            <Link
              to="/dashboard"
              className={getButtonClasses({
                variant: 'secondary',
                size: 'lg',
                className: 'min-h-14! text-[17px]! hero-fade-up hero-delay-6 hero-cta-feedback',
              })}
            >
              See the demo
            </Link>
          </div>
        </div>

        <HeroDashboardPreview />
      </section>

      <nav aria-label="What you can do" className="on-board bg-chocolate text-cream">
        <ul className="max-w-[1440px] mx-auto px-gutter-md sm:px-gutter-xl lg:px-14 py-section grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-x-gutter-xl gap-y-10">
          {HIGHLIGHTS.map((highlight) => (
            <li key={highlight.title}>
              <Link to={highlight.to} className="group block rounded-sm landing-highlight-card">
                <span
                  aria-hidden="true"
                  className={`block h-[11px] w-[60px] rounded-full transition-opacity duration-200 group-hover:opacity-90 ${highlight.markerClassName}`}
                />
                <span className="mt-gutter-lg block font-headline text-headline-sm group-hover:underline underline-offset-4">
                  {highlight.title}
                </span>
                <span className="mt-gutter-sm block font-body text-body-lg text-apricot transition-colors duration-200 group-hover:text-cream">
                  {highlight.description}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </nav>

      <LandingFeatures />
      <LandingStockAndCopilot />
      <LandingMarketplaceShowcase />
      <LandingFinalCta />

      <section
        aria-label="Demo disclaimer"
        className="max-w-[1440px] mx-auto px-gutter-md sm:px-gutter-xl lg:px-14 py-gutter-xl"
      >
        <p className="max-w-4xl font-body text-body-md text-on-surface-variant">
          {LANDING_DEMO_DISCLAIMER}
        </p>
      </section>
    </>
  )
}
