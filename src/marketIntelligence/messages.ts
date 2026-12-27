// The words shown with a result. Kept apart from the screens so that every
// screen says the same thing.

import type { CoverageStatus } from './coverage.ts'
import type { MarketSearchResult, UnavailableReason } from './types.ts'

/** Always shown, whatever the result. */
export const COVERAGE_NOTICE =
  'Business listings © OpenStreetMap contributors (public data; listings may be incomplete).'

export const LIMITED_DATA_MESSAGE =
  'Limited data: we know only a few businesses here. Many local shops may be missing.'

export const NO_RESULTS_MESSAGE = 'No businesses found in our data. This does not mean there are none.'

export const INCOMPLETE_MESSAGE = 'Some of the list could not be loaded. These results are incomplete.'

export const CAPPED_MESSAGE =
  'There are more businesses here than one search returns, so only part of them is shown and counts are minimums. Try a smaller distance.'

export const UNAVAILABLE_MESSAGES: Readonly<Record<UnavailableReason, string>> = {
  not_connected: 'Market data is not available yet.',
  invalid_query: 'Choose a place, a distance and at least one kind of business.',
  outside_supported_area: 'Market data covers places in India only.',
  release_not_available: 'This version of the market data is not available.',
  release_not_approved: 'Market data is not available until its privacy review is done.',
  removal_list_unavailable: 'We could not load the business list. Please try again later.',
  cannot_verify_files: 'This browser cannot check the business list safely. Open the app with a secure (https) address.',
  data_unavailable: 'We could not load the business list. Check your connection and try again.',
}

export interface ResultMessage {
  readonly tone: 'info' | 'warning' | 'error'
  readonly text: string
}

export function resultMessages(result: MarketSearchResult, coverage: CoverageStatus = 'unknown'): readonly ResultMessage[] {
  const notice: ResultMessage = { tone: 'info', text: COVERAGE_NOTICE }
  if (result.status === 'unavailable') return [{ tone: 'error', text: UNAVAILABLE_MESSAGES[result.reason] }, notice]

  const messages: ResultMessage[] = []
  if (result.status === 'incomplete') {
    const capped = result.problems.every((problem) => problem.kind === 'result_capped')
    messages.push({ tone: 'warning', text: capped ? CAPPED_MESSAGE : INCOMPLETE_MESSAGE })
  }
  else if (!result.businesses.length) messages.push({ tone: 'info', text: NO_RESULTS_MESSAGE })
  if (coverage === 'limited') messages.push({ tone: 'warning', text: LIMITED_DATA_MESSAGE })
  return [...messages, notice]
}
