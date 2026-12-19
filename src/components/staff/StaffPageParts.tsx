import { Loader2, RefreshCw } from 'lucide-react'
import type { ReactNode } from 'react'
import { Button } from '../ui/Button.tsx'
import { SelectInput, type SelectInputProps } from '../ui/SelectInput.tsx'
import { StatusBanner } from '../ui/StatusBanner.tsx'

interface LoadProps {
  readonly hasLoaded: boolean
  readonly isLoading: boolean
  readonly error: string | null
  readonly reload: () => void
}

interface StaffPageFrameProps extends LoadProps {
  title: string
  subtitle?: ReactNode
  actions?: ReactNode
  message: string | null
  /** What is being loaded, for messages: 'attendance'. */
  noun: string
  /** Between the heading and the loaded content, and shown while loading. */
  toolbar?: ReactNode
  children: ReactNode
}

/** Heading, refresh, messages and loading state shared by the staff pages. */
export function StaffPageFrame({
  title, subtitle, actions, message, noun, toolbar, children, hasLoaded, isLoading, error, reload,
}: StaffPageFrameProps) {
  return (
    <div className="flex flex-col gap-gutter-lg">
      <div className="flex flex-wrap items-start justify-between gap-gutter-md">
        <div className="flex flex-col gap-gutter-xs">
          <p className="font-label text-label-sm uppercase tracking-wider text-accent">STAFF & PAYROLL</p>
          <h2 className="font-headline text-headline-sm text-on-surface">{title}</h2>
          {subtitle ? <p className="font-body text-body-md text-on-surface-variant">{subtitle}</p> : null}
        </div>
        <div className="flex flex-wrap items-center gap-gutter-sm">
          <Button
            variant="secondary"
            size="sm"
            leftIcon={<RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />}
            disabled={isLoading}
            onClick={reload}
          >
            Refresh
          </Button>
          {actions}
        </div>
      </div>
      {message ? <StatusBanner tone="success" description={message} announce /> : null}
      {toolbar}
      <LoadedContent noun={noun} hasLoaded={hasLoaded} isLoading={isLoading} error={error} reload={reload}>
        {children}
      </LoadedContent>
    </div>
  )
}

export function LoadedContent({ noun, hasLoaded, isLoading, error, reload, children }: LoadProps & { noun: string; children: ReactNode }) {
  return (
    <>
      {error ? (
        <StatusBanner
          tone="error"
          title={hasLoaded ? `Could not refresh ${noun}` : `Could not load ${noun}`}
          description={hasLoaded ? `${error} What is shown below may be out of date.` : error}
          actions={
            <Button variant="secondary" size="sm" isLoading={isLoading} onClick={reload}>
              Try Again
            </Button>
          }
        />
      ) : null}
      {hasLoaded ? children : error ? null : <LoadingPanel text={`Loading ${noun}...`} />}
    </>
  )
}

export function LoadingPanel({ text }: { text: string }) {
  return (
    <div
      role="status"
      className="rounded-md bg-surface-container border border-outline-variant p-gutter-xl flex items-center justify-center gap-gutter-sm text-on-surface-variant"
    >
      <Loader2 className="w-5 h-5 animate-spin text-accent shrink-0" aria-hidden="true" />
      <span className="font-label text-label-lg">{text}</span>
    </div>
  )
}

export function EmptyPanel({ icon, title, children }: { icon?: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="rounded-md bg-surface-container border border-outline-variant p-gutter-xl text-center flex flex-col items-center gap-gutter-sm font-body text-body-md text-on-surface-variant">
      {icon ? <span aria-hidden="true">{icon}</span> : null}
      <p className="font-title text-title-md text-on-surface">{title}</p>
      {children}
    </div>
  )
}

export function SelectField<T extends string>({ error, ...props }: SelectInputProps<T> & { error?: string }) {
  return (
    <div className="flex flex-col gap-gutter-xs min-w-0">
      <SelectInput {...props} layout="stacked" aria-invalid={error ? true : undefined} />
      {error ? <p className="font-body text-body-sm text-error">{error}</p> : null}
    </div>
  )
}

export function Facts({ facts }: { facts: readonly (readonly [string, ReactNode])[] }) {
  return (
    <dl className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-md rounded-md bg-surface-container-low border border-outline-variant p-gutter-md">
      {facts.map(([label, value]) => (
        <div key={label} className="min-w-0">
          <dt className="font-label text-label-sm text-on-surface-variant">{label}</dt>
          <dd className="font-body text-body-md text-on-surface break-words">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

/** One line of a payment, refund or reversal list. */
export function HistoryRow({ title, details, muted = false, action }: {
  title: string
  details: readonly (string | null)[]
  muted?: boolean
  action?: ReactNode
}) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-gutter-sm p-gutter-md">
      <div className="min-w-0">
        <p className={`font-mono tabular-nums text-body-md ${muted ? 'text-on-surface-variant' : 'text-on-surface'}`}>{title}</p>
        {details.filter((d): d is string => Boolean(d)).map((detail, i) => (
          <p key={i} className="font-body text-body-sm text-on-surface-variant break-words">{detail}</p>
        ))}
      </div>
      {action}
    </li>
  )
}

export function HistoryList({ title, empty, children }: { title: string; empty: string | null; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-gutter-sm">
      <h3 className="font-title text-title-md text-on-surface">{title}</h3>
      {empty ? (
        <p className="font-body text-body-md text-on-surface-variant">{empty}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-outline-variant rounded-md border border-outline-variant">{children}</ul>
      )}
    </section>
  )
}
