import type { InterestStatusFilter } from '../../types/marketplace.ts'

/** Words for the shop owner. The investor's pages have their own. */
export const APPROVAL_STATUS_LABELS: Readonly<Record<InterestStatusFilter, string>> = {
  all: 'All',
  pending: 'Waiting for you',
  approved_disclosure: 'You approved this',
  rejected: 'You declined',
}
