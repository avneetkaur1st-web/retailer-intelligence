// Reads the three kinds of file in a published release: the root index, one
// index per map block, and the data files. Anything unexpected returns null.
//
//   index.json                                  which blocks exist
//   <release>/index_<x>-<y>.json                which data files a block has
//   <release>/<group>_<zoom>-<x>-<y>.json       the records
//
// Every index stores the fingerprint and the record count of the files it lists.

import type { MapSquare } from './geo.ts'
import { checkPublicationRow, PUBLISHED_COLUMNS } from './privacy.ts'
import { DATA_FLAGS, type DataFlag, type MarketPoint, type PublicBusiness } from './types.ts'

export const ROOT_INDEX_PATH = 'index.json'
const FORMAT_VERSION = 1

export interface ListedFile {
  readonly path: string
  readonly square: MapSquare
  readonly fingerprint: string
  /** Files in a block index, or records in a data file. */
  readonly count: number
}

export interface ListedDataFile extends ListedFile {
  readonly group: string
}

export interface RootIndex {
  readonly release: string
  readonly flagNames: readonly DataFlag[]
  readonly blocks: readonly ListedFile[]
}

export interface DataFile {
  readonly businesses: readonly PublicBusiness[]
  /** Where the records are that failed the privacy check. */
  readonly unsafePositions: readonly MarketPoint[]
}

type Fields = Record<string, unknown>

const isFields = (value: unknown): value is Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function readFields(bytes: Uint8Array): Fields | null {
  try {
    const value: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
    return isFields(value) && value.v === FORMAT_VERSION ? value : null
  } catch {
    return null
  }
}

function readEntry(value: unknown): { count: number; fingerprint: string } | null {
  if (!Array.isArray(value) || value.length !== 2) return null
  const [count, fingerprint] = value as unknown[]
  if (!Number.isSafeInteger(count) || (count as number) < 1) return null
  if (typeof fingerprint !== 'string' || !/^[0-9a-f]{16}$/.test(fingerprint)) return null
  return { count: count as number, fingerprint }
}

export function readRootIndex(bytes: Uint8Array): RootIndex | null {
  const root = readFields(bytes)
  if (!root || typeof root.rel !== 'string' || !/^\d{4}-\d{2}-\d{2}\.\d+$/.test(root.rel)) return null
  if (!Number.isSafeInteger(root.zoom) || !isFields(root.blocks) || !Array.isArray(root.flags)) return null
  if (!root.flags.every((name): name is DataFlag => (DATA_FLAGS as readonly unknown[]).includes(name))) return null
  // Without these two, duplicates and withheld contacts would go unnoticed.
  if (!root.flags.includes('possible_duplicate') || !root.flags.includes('contact_withheld')) return null

  const blocks: ListedFile[] = []
  for (const [name, value] of Object.entries(root.blocks)) {
    const place = /^(\d+)-(\d+)$/.exec(name)
    const entry = readEntry(value)
    if (!place || !entry) return null
    blocks.push({
      path: `${root.rel}/index_${name}.json`,
      square: { zoom: root.zoom as number, x: Number(place[1]), y: Number(place[2]) },
      ...entry,
    })
  }
  return blocks.length ? { release: root.rel, flagNames: root.flags, blocks } : null
}

export function readBlockIndex(bytes: Uint8Array, release: string, listed: ListedFile): readonly ListedDataFile[] | null {
  const index = readFields(bytes)
  if (!index || index.rel !== release || !isFields(index.files)) return null
  const files: ListedDataFile[] = []
  for (const [name, value] of Object.entries(index.files)) {
    const parts = /^(\w+)_(\d+)-(\d+)-(\d+)$/.exec(name)
    const entry = readEntry(value)
    if (!parts || !entry) return null
    files.push({
      path: `${release}/${name}.json`,
      group: parts[1],
      square: { zoom: Number(parts[2]), x: Number(parts[3]), y: Number(parts[4]) },
      ...entry,
    })
  }
  return files.length === listed.count ? files : null
}

export function readDataFile(
  bytes: Uint8Array,
  release: string,
  listed: ListedDataFile,
  flagNames: readonly DataFlag[],
): DataFile | null {
  const file = readFields(bytes)
  if (!file || file.rel !== release || !Array.isArray(file.cols) || !Array.isArray(file.rows)) return null
  if (file.cols.length !== PUBLISHED_COLUMNS.length || PUBLISHED_COLUMNS.some((column, i) => (file.cols as unknown[])[i] !== column)) return null
  if (file.rows.length !== listed.count) return null

  const businesses: PublicBusiness[] = []
  const unsafePositions: MarketPoint[] = []
  for (const row of file.rows as unknown[]) {
    const check = checkPublicationRow(row, listed.group, flagNames)
    if (check.outcome === 'malformed') return null
    if (check.outcome === 'safe') businesses.push(check.business)
    else unsafePositions.push(check.position)
  }
  return { businesses, unsafePositions }
}
