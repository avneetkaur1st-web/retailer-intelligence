import { formatPaiseInr, sumPaise } from '../../utils/money.ts'
import type { DailySales } from './dashboardCharts.ts'

function formatDay(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  })
}

/** One bar per day of the chosen period, growing from zero. */
export function DailySalesBars({
  days,
  today,
}: {
  readonly days: readonly DailySales[]
  /** IST date; a last bar on this date is labelled and highlighted as today. */
  readonly today: string
}) {
  const highest = Math.max(1, ...days.map((day) => Number(day.totalPaise)))
  const describe = (day: DailySales) =>
    `${formatDay(day.date)}: ${formatPaiseInr(day.totalPaise)}, ${day.count} ${day.count === 1 ? 'bill' : 'bills'}`
  const end = days.at(-1)
  const endsToday = end?.date === today

  return (
    <div className="pt-gutter-md flex flex-col gap-gutter-xs">
      <div
        role="img"
        aria-label={`Sales for each day. ${days.map(describe).join('; ')}`}
        className={`flex h-20 items-end border-b border-outline ${days.length > 45 ? 'gap-0' : 'gap-1'}`}
      >
        {days.map((day) => (
          <div key={day.date} title={describe(day)} className="flex h-full flex-1 items-end">
            <div
              className={`w-full rounded-t-sm ${day.date === today ? 'bg-orange' : 'bg-surface-container-highest'}`}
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
        <span>{endsToday ? 'Today' : end ? formatDay(end.date) : ''}</span>
      </div>
      <p className="font-body text-body-sm text-on-surface-variant tabular-nums">
        {formatPaiseInr(sumPaise(days.map((day) => day.totalPaise)))} in {days.length} {days.length === 1 ? 'day' : 'days'}
      </p>
    </div>
  )
}
