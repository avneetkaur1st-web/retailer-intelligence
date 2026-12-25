import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'

const TYPING_CHAR_MS = 45
const REPLY_PAUSE_MS = 550
const REPLAY_HOLD_MS = 4200

function useRevealOnce<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [isHidden, setIsHidden] = useState(false)

  useEffect(() => {
    const el = ref.current
    if (!el || typeof window === 'undefined' || typeof IntersectionObserver === 'undefined') {
      return
    }
    const reduced =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reduced) return

    const rect = el.getBoundingClientRect()
    if (rect.top <= window.innerHeight * 0.92) {
      return
    }

    const raf = window.requestAnimationFrame(() => setIsHidden(true))
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setIsHidden(false)
          observer.disconnect()
        }
      },
      { threshold: 0.15 },
    )
    observer.observe(el)
    return () => {
      window.cancelAnimationFrame(raf)
      observer.disconnect()
    }
  }, [])

  return { ref, isRevealed: !isHidden }
}

function CopilotChatPreview() {
  const question = SAMPLE_COPILOT_EXCHANGE.userQuestion
  const answer = SAMPLE_COPILOT_EXCHANGE.aiAnswer
  const containerRef = useRef<HTMLDivElement>(null)

  const [prefersReducedMotion, setPrefersReducedMotion] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false,
  )
  const [inView, setInView] = useState(() =>
    typeof window === 'undefined' || typeof IntersectionObserver === 'undefined',
  )
  const [typedCount, setTypedCount] = useState(0)
  const [showReply, setShowReply] = useState(false)

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    const onChange = (event: MediaQueryListEvent) => setPrefersReducedMotion(event.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])

  useEffect(() => {
    const el = containerRef.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setInView(true)
          observer.disconnect()
        }
      },
      { threshold: 0.25 },
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (prefersReducedMotion || !inView) return

    if (typedCount < question.length) {
      const timer = window.setTimeout(() => {
        setTypedCount((prev) => Math.min(question.length, prev + 1))
      }, TYPING_CHAR_MS)
      return () => window.clearTimeout(timer)
    }

    if (!showReply) {
      const timer = window.setTimeout(() => {
        setShowReply(true)
      }, REPLY_PAUSE_MS)
      return () => window.clearTimeout(timer)
    }

    const replayTimer = window.setTimeout(() => {
      setShowReply(false)
      setTypedCount(0)
    }, REPLAY_HOLD_MS)
    return () => window.clearTimeout(replayTimer)
  }, [prefersReducedMotion, inView, typedCount, showReply, question.length])

  const visibleQuestion = prefersReducedMotion ? question : question.slice(0, typedCount)
  const isTyping = !prefersReducedMotion && inView && typedCount < question.length
  const isReplyVisible = prefersReducedMotion || showReply

  return (
    <div ref={containerRef} className="mt-gutter-lg flex flex-col gap-gutter-md">
      <p className="self-end max-w-[88%] rounded-lg bg-golden px-gutter-lg py-gutter-md font-body text-body-lg">
        <span className="sr-only">Sample question: {question}</span>
        <span className="relative block" aria-hidden="true">
          <span className="invisible select-none">{question}</span>
          <span className="absolute inset-0">
            {visibleQuestion}
            {isTyping ? (
              <span className="inline-block w-[2px] h-[1.1em] align-middle bg-chocolate/80 ml-0.5 copilot-cursor" />
            ) : null}
          </span>
        </span>
      </p>
      <p
        aria-hidden={!isReplyVisible}
        className={`self-start max-w-[94%] rounded-lg bg-peach px-gutter-lg py-gutter-md font-body text-body-lg copilot-reply-transition ${
          isReplyVisible
            ? 'opacity-100 translate-y-0'
            : 'opacity-0 translate-y-2 pointer-events-none'
        }`}
      >
        <span className="sr-only">Sample answer: </span>
        {answer}
      </p>
    </div>
  )
}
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
  const { ref, isRevealed } = useRevealOnce<HTMLElement>()
  const revealClass = isRevealed ? 'landing-reveal-visible' : 'landing-reveal-hidden'

  return (
    <section ref={ref} id="features" aria-labelledby="features-title" className="scroll-mt-16">
      <div className={`${CONTAINER_CLASSES} flex flex-col gap-gutter-xl`}>
        <h2
          id="features-title"
          className={`${HEADING_CLASSES} landing-reveal ${revealClass}`}
        >
          One workspace for the whole shop
        </h2>

        <ul className="border-t border-outline">
          {LANDING_FEATURE_PILLARS.map((pillar, index) => (
            <li
              key={pillar.id}
              style={{ transitionDelay: isRevealed ? `${index * 80}ms` : '0ms' }}
              className={`border-b border-outline-variant py-gutter-lg grid grid-cols-1 lg:grid-cols-[minmax(0,4fr)_minmax(0,6fr)_minmax(0,2fr)] gap-x-gutter-xl gap-y-gutter-sm landing-reveal ${revealClass}`}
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
  const { ref: stockRef, isRevealed: stockRevealed } = useRevealOnce<HTMLElement>()
  const stockRevealClass = stockRevealed ? 'landing-reveal-visible' : 'landing-reveal-hidden'

  return (
    <div className="bg-cream">
      <div
        className={`${CONTAINER_CLASSES} grid grid-cols-1 lg:grid-cols-2 gap-x-section-lg gap-y-section`}
      >
        <section ref={stockRef} aria-labelledby="stock-title" className="min-w-0">
          <h2 id="stock-title" className="font-headline text-headline-md">
            What needs a look today
          </h2>
          <p className="mt-gutter-sm font-body text-body-md text-on-surface-variant">
            Two alerts from the sample shop.
          </p>

          <dl className="mt-gutter-lg border-t border-outline">
            <div
              style={{ transitionDelay: stockRevealed ? '0ms' : '0ms' }}
              className={`border-b border-outline-variant py-gutter-md landing-reveal ${stockRevealClass}`}
            >
              <dt className="inline-flex items-center gap-2 font-label text-label-md text-warning">
                <span aria-hidden="true" className="inline-block h-2 w-2 rounded-full bg-warning" />
                Running low
              </dt>
              <dd className="mt-gutter-xs">
                <span className="block font-title text-title-lg">
                  {topLowStock.productName}
                </span>
                <span className="block font-body text-body-md text-on-surface-variant">
                  {topLowStock.stockCoverLabel}
                </span>
              </dd>
            </div>
            <div
              style={{ transitionDelay: stockRevealed ? '110ms' : '0ms' }}
              className={`border-b border-outline-variant py-gutter-md landing-reveal ${stockRevealClass}`}
            >
              <dt className="inline-flex items-center gap-2 font-label text-label-md text-error">
                <span aria-hidden="true" className="inline-block h-2 w-2 rounded-full bg-error" />
                Not selling
              </dt>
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

          <CopilotChatPreview />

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
  const { ref, isRevealed } = useRevealOnce<HTMLElement>()
  const revealClass = isRevealed ? 'landing-reveal-visible' : 'landing-reveal-hidden'
  const cardRevealClass = isRevealed ? 'landing-reveal-visible' : 'landing-reveal-card-hidden'

  return (
    <section
      ref={ref}
      id="marketplace"
      aria-labelledby="marketplace-title"
      className="scroll-mt-16"
    >
      <div
        className={`${CONTAINER_CLASSES} grid grid-cols-1 lg:grid-cols-2 gap-x-section-lg gap-y-section items-start`}
      >
        <div className={`min-w-0 landing-reveal ${revealClass}`}>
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

        <article className={`min-w-0 rounded-xl bg-pink p-gutter-lg sm:p-gutter-xl landing-pitch-card ${cardRevealClass}`}>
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
            ].map((row, index) => (
              <div
                key={row.label}
                style={{ transitionDelay: isRevealed ? `${90 + index * 80}ms` : '0ms' }}
                className={`border-b border-chocolate/20 py-gutter-md flex flex-wrap items-baseline justify-between gap-x-gutter-md gap-y-gutter-xs landing-reveal ${revealClass}`}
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
  const { ref, isRevealed } = useRevealOnce<HTMLElement>()
  const revealClass = isRevealed ? 'landing-reveal-visible' : 'landing-reveal-hidden'

  return (
    <section ref={ref} aria-labelledby="cta-title" className="bg-golden">
      <div
        className={`${CONTAINER_CLASSES} flex flex-col lg:flex-row lg:items-end justify-between gap-gutter-xl`}
      >
        <div>
          <h2
            id="cta-title"
            style={{ transitionDelay: isRevealed ? '0ms' : '0ms' }}
            className={`${HEADING_CLASSES} landing-reveal ${revealClass}`}
          >
            Set up your shop
          </h2>
          <p
            style={{ transitionDelay: isRevealed ? '100ms' : '0ms' }}
            className={`mt-gutter-md max-w-[52ch] font-body text-body-lg landing-reveal ${revealClass}`}
          >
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
        <div
          style={{ transitionDelay: isRevealed ? '200ms' : '0ms' }}
          className={`flex flex-wrap gap-gutter-md landing-reveal ${revealClass}`}
        >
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
