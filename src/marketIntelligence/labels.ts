// How sure the data is about a record. Labels never decide whether it is shown.

import type { DataFlag, MatchLabel, PublicBusiness } from './types.ts'

export const MATCH_LABELS: Readonly<Record<MatchLabel, string>> = {
  good_match: 'Good match',
  likely: 'Likely',
  needs_checking: 'Needs checking',
}

export const POSSIBLE_DUPLICATE_LABEL = 'Possible duplicate'

/** Best first. The position in this list is the number the dataset stores. */
export const MATCH_ORDER: readonly MatchLabel[] = ['good_match', 'likely', 'needs_checking']

export const matchFromDataset = (value: unknown): MatchLabel | null =>
  typeof value === 'number' ? (MATCH_ORDER[value] ?? null) : null

/** Every label to show with a business. The match label always comes first. */
export function displayLabels(business: Pick<PublicBusiness, 'match' | 'possibleDuplicate'>): readonly string[] {
  const label = MATCH_LABELS[business.match]
  return business.possibleDuplicate ? [label, POSSIBLE_DUPLICATE_LABEL] : [label]
}

const DOUBTFUL_POSITION: readonly DataFlag[] = ['far_from_pin', 'pin_other_region', 'default_point']

/** Cautions in words, for things the labels don't say. */
export function dataNotes({ flags }: Pick<PublicBusiness, 'flags'>): readonly string[] {
  const notes: string[] = []
  if (flags.some((flag) => DOUBTFUL_POSITION.includes(flag))) notes.push('Distance may be wrong: address and map position differ.')
  if (flags.includes('closed')) notes.push('May have closed.')
  return notes
}
