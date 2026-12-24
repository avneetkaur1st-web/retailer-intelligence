// TEST DATA ONLY. A tiny made-up release in the published file format. Every
// name, address and position is invented, and nothing in src may import this.

import { createHash } from 'node:crypto'
import type { FileRead, MarketFileSource } from '../../src/marketIntelligence/provider.ts'

export const TEST_RELEASE = '2000-01-01.0'
export const TEST_CENTER = { lat: 22.5, lon: 79.5 }
export const COLUMNS = ['key', 'name', 'lat', 'lon', 'group', 'type', 'label', 'flags', 'address', 'pin', 'site']
export const FLAGS = [
  'shared_point', 'far_from_pin', 'pin_other_region', 'listed_in_two_places', 'possible_duplicate', 'low_confidence',
  'closed', 'no_category', 'default_point', 'category_from_name', 'contact_withheld',
]
export const flagBits = (...names: string[]) => names.reduce((sum, name) => sum + 2 ** FLAGS.indexOf(name), 0)

export type TestRow = unknown[]
let nextKey = 0

/** One row about `kmNorth` of the centre, with any columns replaced. */
export function testRow(name: string, group: string, kmNorth: number, changes: Record<string, unknown> = {}): TestRow {
  const values: Record<string, unknown> = {
    key: `test${String((nextKey += 1)).padStart(4, '0')}`,
    name: `TEST ${name}`,
    lat: TEST_CENTER.lat + kmNorth / 111.2,
    lon: TEST_CENTER.lon,
    group,
    type: null,
    label: 0,
    flags: 0,
    address: 'TEST Example Road',
    pin: '100001',
    site: null,
    ...changes,
  }
  return COLUMNS.map((column) => values[column])
}

const square = (zoom: number) => {
  const size = 2 ** zoom
  const r = (TEST_CENTER.lat * Math.PI) / 180
  const x = Math.floor(((TEST_CENTER.lon + 180) / 360) * size)
  return `${x}-${Math.floor(((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2) * size)}`
}
export const blockPath = `${TEST_RELEASE}/index_${square(7)}.json`
export const dataPath = (group: string) => `${TEST_RELEASE}/${group}_7-${square(7)}.json`

const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value))
const print = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex').slice(0, 16)

export interface ReleaseChanges {
  readonly root?: Record<string, unknown>
  /** Replaces parts of one group's data file; its fingerprint stays correct. */
  readonly file?: Record<string, Record<string, unknown>>
}

/** All files of a release, with correct counts and fingerprints. */
export function buildRelease(rows: readonly TestRow[], changes: ReleaseChanges = {}): Map<string, Uint8Array> {
  const files = new Map<string, Uint8Array>()
  const listed: Record<string, [number, string]> = {}
  for (const group of new Set(rows.map((row) => String(row[4])))) {
    const own = rows.filter((row) => row[4] === group)
    const bytes = encode({ v: 1, rel: TEST_RELEASE, cols: COLUMNS, rows: own, ...changes.file?.[group] })
    files.set(dataPath(group), bytes)
    listed[`${group}_7-${square(7)}`] = [own.length, print(bytes)]
  }
  const block = encode({ v: 1, rel: TEST_RELEASE, files: listed })
  files.set(blockPath, block)
  files.set('index.json', encode({
    v: 1, rel: TEST_RELEASE, zoom: 7, flags: FLAGS,
    blocks: { [square(7)]: [Object.keys(listed).length, print(block)] },
    ...changes.root,
  }))
  return files
}

/** Serves the files from memory and records every path that was asked for. */
export function memorySource(files: ReadonlyMap<string, Uint8Array>, failing: ReadonlySet<string> = new Set()) {
  const asked: unknown[][] = []
  const source: MarketFileSource = {
    read: async (...args: [string]): Promise<FileRead> => {
      asked.push(args)
      if (failing.has(args[0])) throw new Error('connection lost')
      const bytes = files.get(args[0])
      return bytes ? { ok: true, bytes } : { ok: false, reason: 'missing' }
    },
  }
  return { source, asked }
}
