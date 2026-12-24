// Short date labels in India time.

import { todayInIndia } from './staffValidation.ts'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** For example "17 Dec 2026". */
export function getShortDateLabel(now: Date = new Date()): string {
  const [year, month, day] = todayInIndia(now).split('-')
  return `${day} ${MONTHS[Number(month) - 1]} ${year}`
}

/** India's financial year (April to March) and month, for example "FY 2026–27 • Dec". */
export function getFiscalLabel(now: Date = new Date()): string {
  const [year, month] = todayInIndia(now).split('-').map(Number)
  const startYear = month >= 4 ? year : year - 1
  return `FY ${startYear}–${String((startYear + 1) % 100).padStart(2, '0')} • ${MONTHS[month - 1]}`
}
