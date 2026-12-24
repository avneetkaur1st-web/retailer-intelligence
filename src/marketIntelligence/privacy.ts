// The last privacy check before a record can reach a screen.
//
// The dataset is cleaned when it is built. This check repeats the important
// rules in the app, so a badly built file can't put contact details on screen.
// It can't tell whether a business name is really a person's name.

import { mapDatasetGroup } from './categories.ts'
import { matchFromDataset } from './labels.ts'
import type { DataFlag, MarketPoint, PublicBusiness } from './types.ts'

/** The complete list of published columns. A file with any other is refused. */
export const PUBLISHED_COLUMNS = [
  'key', 'name', 'lat', 'lon', 'group', 'type', 'label', 'flags', 'address', 'pin', 'site',
] as const

/**
 * Who checked a release for personal details, and when. An unreviewed release
 * is never served.
 */
export interface ReleaseApproval {
  readonly release: string
  readonly reviewedOn: string
}

/**
 * Keys of listings that must not be shown because someone asked for removal.
 * If this rejects, the provider shows nothing.
 */
export type RemovalList = () => Promise<ReadonlySet<string>>

const CONTACT_PATTERNS: readonly RegExp[] = [
  // Ten-digit mobile numbers, however they are spaced.
  /(?<!\d)(?:\+?91|0)?[ \-.]*[6-9](?:[ \-.()]*\d){9}(?!\d)/,
  /(?:\+|00)\s*91(?:[ \-.()]*\d){10}/,
  // Landlines and toll-free numbers.
  /(?<![\d/])0\d{2,4}[ -]\d{6,8}(?!\d)/,
  /(?<!\d)1[89]00[ -]?\d{3}[ -]?\d{3,4}(?!\d)/,
  // Emails and payment addresses.
  /[\w.+-]+\s?@\s?[\w-]+\s?\.\s?\w+/,
  /@(?:ybl|ok\w+|paytm|upi|ibl|axl)\b/i,
  // Links, and social or messaging pages.
  /https?:|www\.|wa\.me|t\.me\/|(?:facebook|instagram|linkedin|twitter|youtube)\.com/i,
]

const SOCIAL_SITES =
  /facebook|instagram|youtu|linkedin|whatsapp|wa\.me$|twitter|(?:^|\.)x\.com$|(?:^|\.)t\.me$|telegram|linktr|snapchat|pinterest|threads\.net/

/** Digits of every script become 0 to 9, so a number can't hide in one. */
const plainDigits = (text: string): string =>
  text.normalize('NFKC').replace(/\p{Nd}/gu, (digit) => {
    const code = digit.codePointAt(0)!
    if (code < 128) return digit
    // Each script's digits are a run of ten that starts at zero.
    let zero = code
    while (code - zero < 9 && /\p{Nd}/u.test(String.fromCodePoint(zero - 1))) zero -= 1
    return String(code - zero)
  })

export function hasContactDetails(text: string): boolean {
  const plain = plainDigits(text).replace(/[\u200b-\u200f\ufeff]/g, '')
  return CONTACT_PATTERNS.some((pattern) => pattern.test(plain))
}

/** The dataset cuts longer addresses off at this length, so they lead nowhere. */
const WEBSITE_LIMIT = 60

const isUsableWebsite = (site: string): boolean =>
  site.length < WEBSITE_LIMIT && /^(?:[a-z0-9-]+\.)+[a-z]{2,}$/.test(site)

export type RowCheck =
  | { readonly outcome: 'safe'; readonly business: PublicBusiness }
  /** Well formed, but it holds something that must not be published. */
  | { readonly outcome: 'unsafe'; readonly position: MarketPoint }
  /** Not in the agreed format, so the file can't be trusted. */
  | { readonly outcome: 'malformed' }

const MALFORMED: RowCheck = { outcome: 'malformed' }

const isTextOrNull = (value: unknown): value is string | null => value === null || typeof value === 'string'

/** `flagNames` is the release's own list: bit 0 of the flags number is its first name. */
export function checkPublicationRow(
  row: unknown,
  expectedGroup: string,
  flagNames: readonly DataFlag[],
): RowCheck {
  if (!Array.isArray(row) || row.length !== PUBLISHED_COLUMNS.length) return MALFORMED
  const [key, name, lat, lon, group, type, label, flagBits, address, pin, site] = row as unknown[]
  const mapped = mapDatasetGroup(expectedGroup)
  const match = matchFromDataset(label)

  if (!mapped || group !== expectedGroup || !match) return MALFORMED
  if (typeof key !== 'string' || !/^[\w-]{8}$/.test(key)) return MALFORMED
  if (typeof name !== 'string' || !name.trim()) return MALFORMED
  if (typeof lat !== 'number' || typeof lon !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lon)) return MALFORMED
  if (!Number.isSafeInteger(flagBits) || (flagBits as number) < 0 || (flagBits as number) >= 2 ** flagNames.length) return MALFORMED
  if (!isTextOrNull(type) || !isTextOrNull(address) || !isTextOrNull(pin) || !isTextOrNull(site)) return MALFORMED
  if (type !== null && !/^\w+$/.test(type)) return MALFORMED

  const flags = flagNames.filter((_, bit) => ((flagBits as number) >> bit) & 1)
  const position = { lat, lon }
  if (hasContactDetails(name) || (address !== null && hasContactDetails(address))) return { outcome: 'unsafe', position }
  if (site !== null && (SOCIAL_SITES.test(site) || site.includes('@') || flags.includes('contact_withheld'))) {
    return { outcome: 'unsafe', position }
  }

  const business: Omit<PublicBusiness, keyof PublicBusiness & symbol> = {
    key,
    name,
    position,
    category: mapped.category,
    shopKind: mapped.shopKind,
    sourceType: type,
    match,
    possibleDuplicate: flags.includes('possible_duplicate'),
    flags,
    address: address || null,
    // An unusable PIN or website is left out; the business itself is kept.
    pin: pin !== null && /^[1-9]\d{5}$/.test(pin) ? pin : null,
    website: site !== null && isUsableWebsite(site) ? site : null,
  }
  return { outcome: 'safe', business: business as PublicBusiness }
}
