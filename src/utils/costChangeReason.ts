// The reason stored with every unit-cost change. Must accept exactly what
// update_product_unit_cost() accepts (migration 014_stage3a_import_batches_cost_rpcs.sql);
// tests/unit/productCostUpdate.test.ts compares the two.

export const MIN_COST_REASON_LENGTH = 5
export const MAX_COST_REASON_LENGTH = 300

type CodePointRange = readonly [first: number, last: number]

/** Blank characters: trimmed from both ends. */
const SPACE_RANGES: readonly CodePointRange[] = [
  [0x09, 0x0d],
  [0x20, 0x20],
  [0x85, 0x85],
  [0xa0, 0xa0],
  [0x1680, 0x1680],
  [0x2000, 0x200a],
  [0x2028, 0x2029],
  [0x202f, 0x202f],
  [0x205f, 0x205f],
  [0x3000, 0x3000],
]

/** Characters that show nothing: allowed, but not counted towards the minimum. */
const INVISIBLE_RANGES: readonly CodePointRange[] = [
  [0x00, 0x08],
  [0x0e, 0x1f],
  [0x7f, 0x84],
  [0x86, 0x9f],
  [0xad, 0xad],
  [0x34f, 0x34f],
  [0x61c, 0x61c],
  [0x115f, 0x1160],
  [0x17b4, 0x17b5],
  [0x180b, 0x180f],
  [0x200b, 0x200f],
  [0x202a, 0x202e],
  [0x2060, 0x206f],
  [0x2800, 0x2800],
  [0x3164, 0x3164],
  [0xfe00, 0xfe0f],
  [0xfeff, 0xfeff],
  [0xffa0, 0xffa0],
]

function isIn(ranges: readonly CodePointRange[], char: string): boolean {
  const code = char.codePointAt(0) ?? 0
  return ranges.some(([first, last]) => code >= first && code <= last)
}

export const isReasonSpace = (char: string) => isIn(SPACE_RANGES, char)
export const isInvisibleCharacter = (char: string) => isIn(INVISIBLE_RANGES, char)

/** Works on whole characters, as PostgreSQL's char_length does. */
function trimSpaces(chars: readonly string[]): readonly string[] {
  let start = 0
  let end = chars.length
  while (start < end && isReasonSpace(chars[start])) start += 1
  while (end > start && isReasonSpace(chars[end - 1])) end -= 1
  return chars.slice(start, end)
}

/** Returns the trimmed reason, or null when the database would refuse it. */
export function normalizeCostChangeReason(raw: string): string | null {
  const reason = trimSpaces([...raw])
  const visible = trimSpaces(reason.filter((char) => !isInvisibleCharacter(char)))
  if (visible.length < MIN_COST_REASON_LENGTH) return null
  if (reason.length > MAX_COST_REASON_LENGTH) return null
  return reason.join('')
}
