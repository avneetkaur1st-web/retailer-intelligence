import { useMemo } from 'react'
import { summarizeSales } from '../../services/salesAnalyticsService.ts'
import type { PaymentMethod, SaleRecord } from '../../types/sales.ts'
import { calculatePaymentMethodShares } from '../../utils/dashboardSalesPeriod.ts'
import { formatPaiseInr } from '../../utils/money.ts'
import { PAYMENT_METHOD_LABELS } from './salesHistoryHelpers.ts'

const METHOD_COLOURS: Readonly<
  Record<PaymentMethod, { readonly ring: string; readonly key: string }>
> = {
  upi: { ring: 'stroke-orange', key: 'bg-orange' },
  cash: { ring: 'stroke-golden', key: 'bg-golden' },
  credit: { ring: 'stroke-error', key: 'bg-error' },
  card: { ring: 'stroke-pink', key: 'bg-pink' },
}

const RING_WIDTH = 16
const OUTER_RADIUS = 124
const RING_STEP = 22

function countBills(count: number): string {
  return `${count.toLocaleString('en-IN')} ${count === 1 ? 'bill' : 'bills'}`
}

export interface SalesSummaryPanelProps {
  readonly sales: readonly SaleRecord[]
  /** False while more matching bills have not been loaded. */
  readonly isComplete: boolean
}

/** Totals for the bills in the list, split by how they were paid. */
export function SalesSummaryPanel({ sales, isComplete }: SalesSummaryPanelProps) {
  const summary = useMemo(() => summarizeSales(sales), [sales])
  const methods = useMemo(
    () =>
      [...calculatePaymentMethodShares(summary)].sort((a, b) =>
        a.totalPaise === b.totalPaise ? 0 : a.totalPaise > b.totalPaise ? -1 : 1,
      ),
    [summary],
  )
  const count = summary.saleCount.toLocaleString('en-IN')

  return (
    <section
      aria-label="Totals for the bills listed"
      className="max-sm:order-last min-w-0 rounded-xl bg-surface-container p-gutter-md sm:p-gutter-lg flex flex-col sm:flex-row 2xl:flex-col gap-gutter-md sm:gap-gutter-xl 2xl:gap-gutter-md"
    >
      <svg
        viewBox="-132 -132 264 264"
        role="img"
        aria-label={`Share of sales by payment method: ${methods
          .map((row) => `${PAYMENT_METHOD_LABELS[row.method]} ${row.shareLabel}`)
          .join(', ')}`}
        className="block w-full max-w-60 sm:w-52 2xl:w-full shrink-0 self-center"
      >
        {methods.map((row, index) => {
          const radius = OUTER_RADIUS - index * RING_STEP
          return (
            <g
              key={row.method}
              fill="none"
              strokeWidth={RING_WIDTH}
              transform="rotate(-90)"
            >
              <circle r={radius} className="stroke-surface-container-highest" />
              {row.totalPaise > 0n ? (
                <circle
                  r={radius}
                  pathLength={1000}
                  strokeDasharray={`${row.shareTenths ?? 0n} 1000`}
                  className={METHOD_COLOURS[row.method].ring}
                />
              ) : null}
            </g>
          )
        })}
        <text
          y="-6"
          textAnchor="middle"
          dominantBaseline="central"
          fontSize={Math.min(36, Math.floor(110 / count.length))}
          className="fill-chocolate font-headline font-extrabold"
        >
          {count}
        </text>
        <text
          y="19"
          textAnchor="middle"
          dominantBaseline="central"
          className="fill-on-surface-variant font-body text-[14px]"
        >
          {summary.saleCount === 1 ? 'bill' : 'bills'}
        </text>
      </svg>

      <div className="min-w-0 flex-1">
        <p className="font-headline text-headline-lg-mobile sm:text-[36px] text-on-surface tabular-nums break-words">
          {formatPaiseInr(summary.revenuePaise)}
        </p>
        <p className="pb-gutter-sm font-body text-body-sm text-on-surface-variant">
          {isComplete
            ? 'Total of the bills listed'
            : `Total of the ${count} ${String(count) === '1' ? 'bill' : 'bills'} loaded so far. Load more in the list to include them.`}
        </p>
        <ul className="border-t border-outline-variant divide-y divide-outline-variant">
          {methods.map((row) => (
            <li
              key={row.method}
              className="py-gutter-sm last:pb-0 flex items-center gap-gutter-sm"
            >
              <span
                aria-hidden="true"
                className={`h-8 w-2.5 shrink-0 rounded-sm ${METHOD_COLOURS[row.method].key}`}
              />
              <div className="min-w-0 flex-1">
                <p className="font-label text-label-lg text-on-surface">
                  {PAYMENT_METHOD_LABELS[row.method]}
                </p>
                <p className="font-body text-body-sm text-on-surface-variant tabular-nums">
                  {countBills(row.count)}
                </p>
              </div>
              <p className="shrink-0 font-title text-title-md text-on-surface tabular-nums">
                {formatPaiseInr(row.totalPaise)}
              </p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}
