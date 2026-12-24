import type { ReactNode } from 'react'

export interface PanelProps {
  title: string
  description?: ReactNode
  /** One link, button or short figure beside the title. */
  action?: ReactNode
  className?: string
  children: ReactNode
}

/** Cream card with a bold heading. Rows inside are separated by hairlines. */
export function Panel({
  title,
  description,
  action,
  className = '',
  children,
}: PanelProps) {
  return (
    <section
      aria-label={title}
      className={`min-w-0 rounded-xl bg-surface-container p-gutter-md sm:p-gutter-lg flex flex-col ${className}`.trim()}
    >
      <header className="flex flex-wrap items-center justify-between gap-x-gutter-md gap-y-gutter-xs pb-gutter-sm border-b border-outline-variant">
        <h2 className="font-headline text-headline-sm font-extrabold text-on-surface">
          {title}
        </h2>
        {action}
        {description ? (
          <p className="basis-full font-body text-body-sm text-on-surface-variant">
            {description}
          </p>
        ) : null}
      </header>
      {children}
    </section>
  )
}

/** Text link used for the actions inside a panel. */
export const PANEL_LINK_CLASSES =
  'font-label text-label-lg font-bold text-accent hover:underline shrink-0 rounded inline-block py-2 -my-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'
