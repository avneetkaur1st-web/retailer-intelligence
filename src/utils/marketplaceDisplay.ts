import { INTEREST_STATUS_FILTER_OPTIONS } from '../data/marketplaceData.ts'
import type {
  AnonymizedPitchProfile,
  InterestStatusFilter,
  InvestorInterestRequest,
} from '../types/marketplace.ts'

/** Requests by status, in the usual order, with their counts. */
export function countByStatus(
  requests: readonly InvestorInterestRequest[],
  labels: Readonly<Record<InterestStatusFilter, string>>,
): { value: InterestStatusFilter; label: string; count: number }[] {
  return INTEREST_STATUS_FILTER_OPTIONS.map(({ value }) => ({
    value,
    label: labels[value],
    count: value === 'all' ? requests.length : requests.filter((r) => r.status === value).length,
  }))
}

const LAKH = 100_000
const CRORE = 100 * LAKH

/** '₹95L – ₹1.4Cr' as rupees, or null when it is written another way. */
export function parseRevenueRange(text: string): { from: number; to: number } | null {
  const [from, to, ...rest] = [...text.matchAll(/₹\s*(\d+(?:\.\d+)?)\s*(L|Cr)\b/g)].map(
    ([, amount, unit]) => Number(amount) * (unit === 'Cr' ? CRORE : LAKH),
  )
  return from === undefined || to === undefined || rest.length > 0 || to < from ? null : { from, to }
}

/** End of the shared sales scale, in whole crores, above every profile. */
export function revenueScaleCrores(pitches: readonly AnonymizedPitchProfile[]): number {
  const largest = Math.max(0, ...pitches.map((p) => parseRevenueRange(p.annualRevenueRange)?.to ?? 0))
  return Math.floor(largest / CRORE) + 1
}

/** Left edge and width of the sales band, in percent of the scale. */
export function revenueBand(text: string, scaleCrores: number): { left: number; width: number } | null {
  const range = parseRevenueRange(text)
  if (!range) return null
  const full = scaleCrores * CRORE
  return { left: (range.from / full) * 100, width: ((range.to - range.from) / full) * 100 }
}

/** 'Raising ₹35L' as '₹35L', for use under the words 'Asking for'. */
export const askingAmount = (pitch: AnonymizedPitchProfile): string => pitch.raiseAmountLabel.replace(/^Raising\s+/, '')

export type InterestStep = 'done' | 'current' | 'waiting' | 'declined'

/** The three steps of a request. The last one is reached only by the owner's decision. */
export function interestSteps(status: InvestorInterestRequest['status']): { label: string; state: InterestStep }[] {
  return [
    { label: 'Sent', state: 'done' },
    { label: 'Owner decides', state: status === 'pending' ? 'current' : 'done' },
    status === 'rejected'
      ? { label: 'Declined', state: 'declined' }
      : { label: 'Details shared', state: status === 'approved_disclosure' ? 'current' : 'waiting' },
  ]
}

const PITCH_COLOURS = ['bg-golden', 'bg-pink', 'bg-surface-container-highest', 'bg-apricot']

/** The same colour for one profile on every page. It carries no meaning. */
export function pitchColour(pitchId: string, pitches: readonly AnonymizedPitchProfile[]): string {
  const index = pitches.findIndex((p) => p.id === pitchId)
  return PITCH_COLOURS[Math.max(0, index) % PITCH_COLOURS.length]
}
