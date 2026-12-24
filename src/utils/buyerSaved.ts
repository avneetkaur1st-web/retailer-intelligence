// Temporary saved potential buyers and private notes.
// Lives in the open page only and is never written to storage, the database, or market data.

import { distanceKm } from '../marketIntelligence/geo.ts'
import type { MarketPoint, NearbyBusiness, PublicBusiness } from '../marketIntelligence/types.ts'

export const SAVED_BUYERS_NOTICE =
  'Saved potential buyers and notes are temporary. They are not saved, and disappear when you leave or reload this page.'

export const BUYER_NOTE_LIMIT = 500

export interface SavedBuyerEntry {
  readonly business: PublicBusiness
  readonly saved: boolean
  readonly note: string
}

export type SavedBuyersMap = ReadonlyMap<string, SavedBuyerEntry>

export const NO_SAVED_BUYERS: SavedBuyersMap = new Map()

function updateEntry(
  entries: SavedBuyersMap,
  business: PublicBusiness,
  patch: Partial<SavedBuyerEntry>,
): SavedBuyersMap {
  const nextEntry: SavedBuyerEntry = {
    saved: false,
    note: '',
    ...entries.get(business.key),
    ...patch,
    business,
  }
  const next = new Map(entries)
  if (nextEntry.saved || nextEntry.note) next.set(business.key, nextEntry)
  else next.delete(business.key)
  return next
}

export const toggleSavedBuyer = (entries: SavedBuyersMap, business: PublicBusiness): SavedBuyersMap =>
  updateEntry(entries, business, { saved: !(entries.get(business.key)?.saved ?? false) })

export const removeSavedBuyer = (entries: SavedBuyersMap, key: string): SavedBuyersMap => {
  const existing = entries.get(key)
  if (!existing) return entries
  if (!existing.note) {
    const next = new Map(entries)
    next.delete(key)
    return next
  }
  return updateEntry(entries, existing.business, { saved: false })
}

export const setBuyerNote = (entries: SavedBuyersMap, business: PublicBusiness, note: string): SavedBuyersMap =>
  updateEntry(entries, business, { note: note.trim().slice(0, BUYER_NOTE_LIMIT) })

export type BuyerResultsView = 'all' | 'saved'

export const savedBuyerBusinesses = (entries: SavedBuyersMap, center: MarketPoint): NearbyBusiness[] =>
  [...entries.values()]
    .filter((entry) => entry.saved)
    .map(({ business }) => ({ business, distanceKm: distanceKm(center, business.position) }))
    .sort((a, b) => a.distanceKm - b.distanceKm)
