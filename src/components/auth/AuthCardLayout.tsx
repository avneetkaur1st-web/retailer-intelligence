import { Check } from 'lucide-react'
import type { ReactNode } from 'react'
import { SALES_SERIES_BY_RANGE } from '../../data/dashboardData.ts'
import { SalesArc } from '../landing/SalesDial.tsx'
import { BrandLogo } from '../layout/BrandLogo.tsx'

export interface AuthSidePanel {
  readonly title: string
  readonly text: string
  /** Shows the large tick. Only for something that has really succeeded. */
  readonly isDone?: boolean
}

export interface AuthCardLayoutProps {
  title: string
  description?: string
  eyebrow?: string
  /** Shown above the title, e.g. the Log in / Sign up switch. */
  topSlot?: ReactNode
  /** When set, the form sits on the left beside a pink message panel. */
  sidePanel?: AuthSidePanel
  footer?: ReactNode
  children: ReactNode
}

const ARC_POINTS = SALES_SERIES_BY_RANGE['7D'].data.flatMap((point) =>
  typeof point.actual === 'number'
    ? [{ label: point.label, value: point.actual }]
    : [],
)

function ShopPanel() {
  return (
    <aside className="bg-apricot text-chocolate lg:w-[47.5%] lg:min-h-screen px-gutter-md sm:px-gutter-xl lg:px-14 py-gutter-md lg:py-section flex flex-col">
      <BrandLogo size="md" to="/" className="self-start" />
      <div className="hidden lg:flex flex-1 flex-col items-center justify-center gap-section">
        <div className="w-full max-w-[540px]">
          <SalesArc points={ARC_POINTS} />
        </div>
        <p className="text-center font-headline font-extrabold tracking-[-0.01em] leading-[1.1] text-[clamp(2.25rem,3.6vw,3.4rem)]">
          Your whole shop,
          <br />
          in one place.
        </p>
      </div>
    </aside>
  )
}

function MessagePanel({ title, text, isDone = false }: AuthSidePanel) {
  return (
    <aside className="hidden lg:flex w-1/2 min-h-screen bg-pink text-chocolate px-14 py-section flex-col items-center justify-center text-center">
      {isDone ? (
        <span className="mb-section flex size-48 items-center justify-center rounded-full bg-chocolate text-pink">
          <Check className="size-28" strokeWidth={3} aria-hidden="true" />
        </span>
      ) : null}
      <p className="max-w-[13ch] font-headline font-extrabold tracking-[-0.01em] leading-[1.12] text-[clamp(2.25rem,3.4vw,3.25rem)]">
        {title}
      </p>
      <p className="mt-gutter-md max-w-[42ch] font-body text-[18px] leading-[1.5]">
        {text}
      </p>
    </aside>
  )
}

export function AuthCardLayout({
  title,
  description,
  eyebrow,
  topSlot,
  sidePanel,
  footer,
  children,
}: AuthCardLayoutProps) {
  return (
    <div className="min-h-screen bg-surface text-on-surface font-body antialiased flex flex-col lg:flex-row">
      {sidePanel ? null : <ShopPanel />}

      <main className="flex-1 min-w-0 flex flex-col px-gutter-md sm:px-gutter-xl lg:px-14 py-gutter-md lg:py-section">
        {sidePanel ? (
          <div className="mx-auto w-full max-w-[560px]">
            <BrandLogo size="md" to="/" />
          </div>
        ) : null}

        <section
          aria-labelledby="auth-card-title"
          className="m-auto w-full max-w-[560px] py-gutter-lg flex flex-col gap-gutter-lg"
        >
          {topSlot}

          <header className="flex flex-col gap-gutter-sm">
            {eyebrow ? (
              <p className="font-label text-label-md text-accent">{eyebrow}</p>
            ) : null}
            <h1
              id="auth-card-title"
              className="font-headline font-extrabold tracking-[-0.01em] leading-[1.12] text-[clamp(1.75rem,8vw,2.75rem)] lg:text-[clamp(2.25rem,3vw,2.9rem)]"
            >
              {title}
            </h1>
            {description ? (
              <p className="font-body text-body-lg text-on-surface-variant">
                {description}
              </p>
            ) : null}
          </header>

          <div className="flex flex-col gap-gutter-lg">{children}</div>

          {footer ? <footer>{footer}</footer> : null}
        </section>
      </main>

      {sidePanel ? <MessagePanel {...sidePanel} /> : null}
    </div>
  )
}
