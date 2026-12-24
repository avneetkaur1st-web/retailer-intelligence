import { formatPaiseInr, sumPaise } from '../../utils/money.ts'
import type { DailySales } from './dashboardCharts.ts'

function formatDay(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  })
}

/** One bar per day, growing from zero. The last bar is today. */
export function DailySalesBars({ days }: { readonly days: readonly DailySales[] }) {
  const highest = Math.max(1, ...days.map((day) => Number(day.totalPaise)))
  const describe = (day: DailySales) =>
    `${formatDay(day.date)}: ${formatPaiseInr(day.totalPaise)}, ${day.count} ${day.count === 1 ? 'bill' : 'bills'}`
  const last = days.length - 1

  return (
    <div className="pt-gutter-md flex flex-col gap-gutter-xs">
      <div
        role="img"
        aria-label={`Sales for each day. ${days.map(describe).join('; ')}`}
        className="flex h-20 items-end gap-1 sm:gap-2 border-b border-outline"
      >
        {days.map((day, index) => (
          <div key={day.date} title={describe(day)} className="flex h-full flex-1 items-end">
            <div
              className={`w-full rounded-t-sm ${index === last ? 'bg-orange' : 'bg-surface-container-highest'}`}
              style={{ height: `${(Number(day.totalPaise) / highest) * 100}%` }}
            />
          </div>
        ))}
      </div>
      <div
        aria-hidden="true"
        className="flex justify-between font-body text-body-sm text-on-surface-variant"
      >
        <span>{days[0] ? formatDay(days[0].date) : ''}</span>
        <span>Today</span>
      </div>
      <p className="font-body text-body-sm text-on-surface-variant tabular-nums">
        {formatPaiseInr(sumPaise(days.map((day) => day.totalPaise)))} in {days.length} days
      </p>
    </div>
  )
}
