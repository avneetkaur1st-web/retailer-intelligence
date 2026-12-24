import { Check } from 'lucide-react'
import type { ReactNode } from 'react'
import { BrandLogo } from '../layout/BrandLogo.tsx'

export interface ShopSetupStep {
  readonly label: string
  readonly isDone: boolean
}

export interface ShopSetupLayoutProps {
  steps: readonly ShopSetupStep[]
  account: ReactNode
  children: ReactNode
}

export function ShopSetupLayout({ steps, account, children }: ShopSetupLayoutProps) {
  return (
    <div className="min-h-screen bg-surface text-on-surface font-body antialiased flex flex-col lg:flex-row">
      <aside className="on-board bg-chocolate text-cream lg:w-[29.4%] lg:min-w-[320px] px-gutter-md sm:px-gutter-xl lg:px-11 py-gutter-lg lg:py-section flex flex-col">
        <BrandLogo size="md" to="/" className="self-start" />

        <h1 className="mt-gutter-xl lg:mt-section-lg max-w-[12ch] font-headline font-extrabold tracking-[-0.01em] leading-[1.14] text-[clamp(1.9rem,8vw,2.75rem)] lg:text-[clamp(2.25rem,3.5vw,3.4rem)]">
          Tell us about your shop
        </h1>
        <p className="mt-gutter-md font-body text-body-lg text-apricot">
          You do this once. It opens your dashboard, stock and bills.
        </p>

        <ol className="hidden lg:flex mt-section flex-col gap-gutter-lg">
          {steps.map((step, index) => (
            <li key={step.label} className="flex items-center gap-gutter-md">
              <span
                className={`flex size-10 shrink-0 items-center justify-center rounded-full font-title text-title-md ${
                  step.isDone ? 'bg-golden text-chocolate' : 'bg-cream/20 text-cream'
                }`}
              >
                {step.isDone ? (
                  <Check className="w-5 h-5" strokeWidth={3} aria-hidden="true" />
                ) : (
                  index + 1
                )}
              </span>
              <span
                className={`font-title text-title-lg ${step.isDone ? '' : 'text-apricot'}`}
              >
                {step.label}
                {step.isDone ? <span className="sr-only"> (filled in)</span> : null}
              </span>
            </li>
          ))}
        </ol>

        <p className="mt-gutter-lg lg:mt-section rounded-lg bg-cream/15 px-gutter-lg py-gutter-md font-body text-body-md">
          These details are private to your account. Never enter Aadhaar, PAN, full
          GSTIN or bank numbers here.
        </p>

        <div className="mt-gutter-lg lg:mt-auto lg:pt-gutter-xl">{account}</div>
      </aside>

      <main className="flex-1 min-w-0 px-gutter-md sm:px-gutter-xl lg:px-14 py-gutter-xl lg:py-section-lg">
        <div className="max-w-[1000px]">{children}</div>
      </main>
    </div>
  )
}
