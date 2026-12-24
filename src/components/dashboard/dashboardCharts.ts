// Groups sales the dashboard has already read into hours and days for its two
// charts. All times are Indian time (IST). Money stays in exact paise; numbers
// are used only for the length of a bar.

import type { SaleRecord } from '../../types/sales.ts'
import {
  IST_OFFSET_MS,
  shiftIstCalendarDate,
  toIstDateString,
} from '../../utils/dashboardSalesPeriod.ts'
import { formatPaiseInr } from '../../utils/money.ts'
import type { SalesDialPoint } from '../landing/SalesDial.tsx'

const MS_PER_HOUR = 3_600_000

export interface SalesBucket {
  readonly count: number
  readonly totalPaise: bigint
}

export interface DailySales extends SalesBucket {
  /** IST calendar date, YYYY-MM-DD. */
  readonly date: string
}

/** Sales by hour of the day: 24 entries, index 0 is midnight to 1 am. */
export function groupSalesByHour(sales: readonly SaleRecord[]): readonly SalesBucket[] {
  const hours = Array.from({ length: 24 }, () => ({ count: 0, totalPaise: 0n }))
  for (const sale of sales) {
    const time = Date.parse(sale.createdAt)
    if (Number.isNaN(time)) continue
    const bucket = hours[Math.floor((time + IST_OFFSET_MS) / MS_PER_HOUR) % 24]
    bucket.count += 1
    bucket.totalPaise += sale.totalPaise
  }
  return hours
}

/** Sales for each of the last `days` days, oldest first, ending on `today`. */
export function groupSalesByDay(
  sales: readonly SaleRecord[],
  today: string,
  days: number,
): readonly DailySales[] {
  const result: { date: string; count: number; totalPaise: bigint }[] = []
  for (let back = days - 1; back >= 0; back -= 1) {
    const date = shiftIstCalendarDate(today, -back)
    if (date !== null) result.push({ date, count: 0, totalPaise: 0n })
  }
  const byDate = new Map(result.map((day) => [day.date, day]))
  for (const sale of sales) {
    const day = byDate.get(toIstDateString(Date.parse(sale.createdAt)) ?? '')
    if (!day) continue
    day.count += 1
    day.totalPaise += sale.totalPaise
  }
  return result
}

/** 0 is '12 am', 13 is '1 pm'. */
export function formatHour(hour: number): string {
  return `${hour % 12 === 0 ? 12 : hour % 12} ${hour % 24 < 12 ? 'am' : 'pm'}`
}

export interface HourlyDial {
  /** Clockwise from the top. */
  readonly points: readonly SalesDialPoint[]
  readonly firstHour: number
  /** One past the last hour shown. */
  readonly endHour: number
  /** Hour with the highest sales; null when there are none. */
  readonly bestHour: number | null
}

/**
 * Lays the hours out like a clock face. Twelve hours are shown when every sale
 * fits in them (9 am to 9 pm if possible); otherwise all 24, so no sale is
 * ever left out of the chart.
 */
export function buildHourlyDial(hours: readonly SalesBucket[]): HourlyDial {
  const active = hours.flatMap((bucket, hour) => (bucket.count > 0 ? [hour] : []))
  const first = active[0] ?? 9
  const last = active.at(-1) ?? 9
  const usualHours = first >= 9 && last <= 20
  const isHalfDay = usualHours || last - first < 12
  const firstHour = usualHours ? 9 : isHalfDay ? Math.min(first, 12) : 0
  const length = isHalfDay ? 12 : 24

  const points = Array.from({ length }, (_, position) => {
    const hour = firstHour + ((position - (firstHour % length) + length) % length)
    const { count, totalPaise } = hours[hour]
    return {
      label: String(isHalfDay ? position || 12 : position),
      value: Number(totalPaise),
      title: `${formatHour(hour)} to ${formatHour(hour + 1)}: ${formatPaiseInr(totalPaise)}, ${count} ${count === 1 ? 'bill' : 'bills'}`,
    }
  })

  let bestHour: number | null = null
  for (const hour of active) {
    if (bestHour === null || hours[hour].totalPaise > hours[bestHour].totalPaise) bestHour = hour
  }
  return { points, firstHour, endHour: firstHour + length, bestHour }
}
