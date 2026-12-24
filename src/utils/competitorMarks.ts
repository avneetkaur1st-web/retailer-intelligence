// The retailer's own marks on competitors. They live in the open page only and
// are never written to storage, the database or the market data.

import { distanceKm } from '../marketIntelligence/geo.ts'
import type { MarketPoint, NearbyBusiness, PublicBusiness } from '../marketIntelligence/types.ts'

export const MARKS_NOTICE =
  'Tracking, “Not a competitor” and notes are temporary. They are not saved, and disappear when you leave or reload this page.'

export const NOTE_LIMIT = 500

export type CompetitorStatus = 'tracked' | 'not_competitor'

export interface CompetitorMark {
  readonly business: PublicBusiness
  readonly status: CompetitorStatus | null
  readonly note: string
}

export type CompetitorMarks = ReadonlyMap<string, CompetitorMark>

export const NO_MARKS: CompetitorMarks = new Map()

function change(marks: CompetitorMarks, business: PublicBusiness, part: Partial<CompetitorMark>): CompetitorMarks {
  const mark: CompetitorMark = { status: null, note: '', ...marks.get(business.key), ...part, business }
  const next = new Map(marks)
  if (mark.status || mark.note) next.set(business.key, mark)
  else next.delete(business.key)
  return next
}

/** Choosing the current status again removes it. */
export const toggleStatus = (marks: CompetitorMarks, business: PublicBusiness, status: CompetitorStatus): CompetitorMarks =>
  change(marks, business, { status: marks.get(business.key)?.status === status ? null : status })

export const setNote = (marks: CompetitorMarks, business: PublicBusiness, note: string): CompetitorMarks =>
  change(marks, business, { note: note.trim().slice(0, NOTE_LIMIT) })

export type CompetitorView = 'all' | CompetitorStatus

/** Marked businesses stay listed after a new search, measured from the current location. */
export const markedBusinesses = (marks: CompetitorMarks, status: CompetitorStatus, center: MarketPoint): NearbyBusiness[] =>
  [...marks.values()]
    .filter((mark) => mark.status === status)
    .map(({ business }) => ({ business, distanceKm: distanceKm(center, business.position) }))
    .sort((a, b) => a.distanceKm - b.distanceKm)
