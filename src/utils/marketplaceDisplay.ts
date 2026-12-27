import type {
  InterestRequestStatus,
  InterestStatusFilter,
  PersistentPitchSector,
} from '../types/marketplace.ts'

const STATUS_FILTER_ORDER: readonly InterestStatusFilter[] = [
  'all',
  'pending',
  'approved_disclosure',
  'rejected',
]

export const PERSISTENT_SECTOR_LABELS: Readonly<
  Record<'all' | PersistentPitchSector, string>
> = {
  all: 'All sectors',
  fmcg_kirana: 'FMCG & Kirana',
  pharmacy_wellness: 'Pharmacy & Wellness',
  electronics: 'Electronics & Appliances',
  apparel: 'Apparel & Footwear',
  food_cold_chain: 'Food & Cold Chain',
  other: 'Other Retail',
}

/** Requests by status, in the usual order, with their counts. */
export function countByStatus(
  requests: readonly { readonly status: InterestRequestStatus }[],
  labels: Readonly<Record<InterestStatusFilter, string>>,
): { value: InterestStatusFilter; label: string; count: number }[] {
  return STATUS_FILTER_ORDER.map((value) => ({
    value,
    label: labels[value],
    count:
      value === 'all'
        ? requests.length
        : requests.filter((r) => r.status === value).length,
  }))
}

const LAKH = 100_000
const CRORE = 100 * LAKH

/** '₹95L – ₹1.4Cr' as rupees, or null when it is written another way. */
export function parseRevenueRange(
  text: string,
): { from: number; to: number } | null {
  const [from, to, ...rest] = [
    ...text.matchAll(/₹\s*(\d+(?:\.\d+)?)\s*(L|Cr)\b/g),
  ].map(([, amount, unit]) => Number(amount) * (unit === 'Cr' ? CRORE : LAKH))
  return from === undefined || to === undefined || rest.length > 0 || to < from
    ? null
    : { from, to }
}

/** End of the shared sales scale, in whole crores, above every profile. */
export function revenueScaleCrores(
  pitches: readonly { readonly annualRevenueRange: string }[],
): number {
  const largest = Math.max(
    0,
    ...pitches.map((p) => parseRevenueRange(p.annualRevenueRange)?.to ?? 0),
  )
  return Math.floor(largest / CRORE) + 1
}

/** Left edge and width of the sales band, in percent of the scale. */
export function revenueBand(
  text: string,
  scaleCrores: number,
): { left: number; width: number } | null {
  const range = parseRevenueRange(text)
  if (!range) return null
  const full = scaleCrores * CRORE
  return {
    left: (range.from / full) * 100,
    width: ((range.to - range.from) / full) * 100,
  }
}

export type InterestStep = 'done' | 'current' | 'waiting' | 'declined'

/** The three steps of a request. The last one is reached only by the owner's decision. */
export function interestSteps(
  status: InterestRequestStatus,
): { label: string; state: InterestStep }[] {
  return [
    { label: 'Sent', state: 'done' },
    {
      label: 'Owner decides',
      state: status === 'pending' ? 'current' : 'done',
    },
    status === 'rejected'
      ? { label: 'Declined', state: 'declined' }
      : {
          label: 'Details shared',
          state: status === 'approved_disclosure' ? 'current' : 'waiting',
        },
  ]
}

const PITCH_COLOURS = [
  'bg-golden',
  'bg-pink',
  'bg-surface-container-highest',
  'bg-apricot',
]

/** Deterministic visual accent colour for a pitch code. It carries no meaning. */
export function pitchColour(pitchKey: string): string {
  let hash = 0
  for (let i = 0; i < pitchKey.length; i += 1) {
    hash = (hash * 31 + pitchKey.charCodeAt(i)) >>> 0
  }
  return PITCH_COLOURS[hash % PITCH_COLOURS.length]
}

/** Formats an ISO timestamp as a readable Indian date label. */
export function formatMarketplaceDate(iso: string | null | undefined): string {
  if (!iso) return '—'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  })
}
