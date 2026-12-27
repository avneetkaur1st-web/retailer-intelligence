import { Loader2, RefreshCw } from 'lucide-react'
import { useId, type ReactNode } from 'react'
import { initialsOf } from '../../utils/staffDisplay.ts'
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
              Try again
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
      className="rounded-xl bg-surface-container p-gutter-xl flex items-center justify-center gap-gutter-sm text-on-surface-variant"
    >
      <Loader2 className="w-5 h-5 animate-spin text-accent shrink-0" aria-hidden="true" />
      <span className="font-label text-label-lg">{text}</span>
    </div>
  )
}

export function EmptyPanel({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="rounded-xl bg-surface-container p-gutter-lg sm:p-gutter-xl flex flex-col items-start gap-gutter-sm font-body text-body-md text-on-surface-variant">
      <p className="font-headline text-headline-sm text-on-surface">{title}</p>
      {children}
    </div>
  )
}

const AVATAR_COLOURS = ['bg-orange', 'bg-golden', 'bg-pink', 'bg-apricot', 'bg-surface-container-highest']

/** Initials in a coloured circle. The colour only helps to tell people apart. */
export function Avatar({ name, index, size = 'md' }: { name: string; index: number; size?: 'md' | 'lg' }) {
  return (
    <span
      aria-hidden="true"
      className={`shrink-0 rounded-full flex items-center justify-center font-label font-bold text-chocolate ${AVATAR_COLOURS[index % AVATAR_COLOURS.length]} ${
        size === 'lg' ? 'w-14 h-14 text-title-md' : 'w-10 h-10 text-label-lg'
      }`}
    >
      {initialsOf(name)}
    </span>
  )
}

export interface CountTab<T extends string> {
  readonly value: T
  readonly label: string
  readonly count: number
}

/** Filters with their counts. The chosen one is chocolate. */
export function CountTabs<T extends string>({ ariaLabel, options, value, onChange }: {
  ariaLabel: string
  options: readonly CountTab<T>[]
  value: T
  onChange: (value: T) => void
}) {
  return (
    <div role="group" aria-label={ariaLabel} className="flex flex-wrap gap-gutter-sm">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
          className={`min-h-9 rounded px-gutter-md py-gutter-xs font-label text-label-lg tabular-nums cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-surface ${
            option.value === value ? 'bg-chocolate text-cream' : 'bg-surface-container text-on-surface hover:bg-surface-container-high'
          }`}
        >
          {option.label} {option.count}
        </button>
      ))}
    </div>
  )
}

export function SelectField<T extends string>({ error, ...props }: SelectInputProps<T> & { error?: string }) {
  const errorId = useId()
  return (
    <div className="flex flex-col gap-gutter-xs min-w-0">
      <SelectInput
        {...props}
        layout="stacked"
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : props['aria-describedby']}
      />
      {error ? (
        <p id={errorId} className="font-body text-body-sm text-error">
          {error}
        </p>
      ) : null}
    </div>
  )
}

export interface PayrollBlockerItem {
  readonly label: string
}

export function PayrollDraftBlockerBanner({
  conflicts,
  openShifts,
}: {
  readonly conflicts: readonly PayrollBlockerItem[]
  readonly openShifts: readonly PayrollBlockerItem[]
}) {
  if (conflicts.length === 0 && openShifts.length === 0) return null
  const parts = [
    conflicts.length > 0
      ? `Absence/shift conflicts: ${conflicts.map((item) => item.label).join(', ')}.`
      : null,
    openShifts.length > 0
      ? `Open shifts: ${openShifts.map((item) => item.label).join(', ')}.`
      : null,
  ].filter(Boolean)
  return (
    <StatusBanner
      tone="warning"
      title="Resolve attendance issues before finalizing"
      description={parts.join(' ')}
    />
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
        <p className={`font-label font-bold tabular-nums text-body-md ${muted ? 'text-on-surface-variant' : 'text-on-surface'}`}>{title}</p>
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
