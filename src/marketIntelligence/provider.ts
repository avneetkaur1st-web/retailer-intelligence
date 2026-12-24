// Where Market Intelligence gets its data. Screens use `MarketDataProvider`
// (types.ts) only. To connect hosting later, write a `MarketFileSource` for it
// and pass it to `createPartitionedProvider`; nothing else has to change.
//
// There is no paid or automatic fallback: without usable data the answer is
// `unavailable`.

import { isMarketCategory, mapDatasetGroup } from './categories.ts'
import {
  readBlockIndex, readDataFile, readRootIndex, ROOT_INDEX_PATH, type ListedDataFile, type ListedFile,
} from './datasetFormat.ts'
import { businessesWithin, groupIsWanted, sortNearby } from './filtering.ts'
import { distanceKm, isInSupportedArea, squareTouchesCircle } from './geo.ts'
import type { ReleaseApproval, RemovalList } from './privacy.ts'
import {
  SEARCH_RADII_KM, type DataProblem, type MarketDataProvider, type MarketQuery, type MarketSearchResult,
  type NearbyBusiness, type UnavailableReason,
} from './types.ts'

export type FileRead =
  | { readonly ok: true; readonly bytes: Uint8Array }
  | { readonly ok: false; readonly reason: 'missing' | 'unavailable' }

/**
 * Reads one file of a release. It is given a file path and nothing else, never
 * the search location. Time limits and retries belong here.
 */
export interface MarketFileSource {
  read(path: string): Promise<FileRead>
}

export interface PartitionedProviderOptions {
  readonly source: MarketFileSource
  readonly approvals: readonly ReleaseApproval[]
  readonly removals: RemovalList
}

const FILES_AT_ONCE = 4

const unavailable = (reason: UnavailableReason, problems: readonly DataProblem[] = []): MarketSearchResult => ({
  status: 'unavailable',
  reason,
  problems,
})

/** Used until a data source is connected. */
export const unconnectedProvider: MarketDataProvider = {
  search: async () => unavailable('not_connected'),
}

async function fingerprint(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes.slice().buffer)
  return Array.from(new Uint8Array(digest).subarray(0, 8), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

const queryIsValid = ({ center, radiusKm, categories, shopKinds }: MarketQuery): boolean =>
  Number.isFinite(center.lat) &&
  Number.isFinite(center.lon) &&
  SEARCH_RADII_KM.includes(radiusKm) &&
  categories.length > 0 &&
  categories.every(isMarketCategory) &&
  (!shopKinds || (shopKinds.length > 0 && shopKinds.every((kind) => mapDatasetGroup(kind)?.shopKind === kind)))

export function createPartitionedProvider({ source, approvals, removals }: PartitionedProviderOptions): MarketDataProvider {
  const read = async (path: string): Promise<FileRead> => {
    try {
      return await source.read(path)
    } catch {
      return { ok: false, reason: 'unavailable' }
    }
  }

  /** Reads a listed file, checks it is intact, and hands it to `parse`. */
  async function load<T>(listed: ListedFile, parse: (bytes: Uint8Array) => T | null): Promise<T | DataProblem['kind']> {
    const file = await read(listed.path)
    if (!file.ok) return file.reason === 'missing' ? 'missing_file' : 'unavailable_file'
    if ((await fingerprint(file.bytes)) !== listed.fingerprint) return 'invalid_file'
    return parse(file.bytes) ?? 'invalid_file'
  }

  async function run(query: MarketQuery): Promise<MarketSearchResult> {
    if (!queryIsValid(query)) return unavailable('invalid_query')
    if (!isInSupportedArea(query.center)) return unavailable('outside_supported_area')
    if (!globalThis.crypto?.subtle) return unavailable('cannot_verify_files')

    const rootFile = await read(ROOT_INDEX_PATH)
    if (!rootFile.ok) {
      const kind = rootFile.reason === 'missing' ? 'missing_file' : 'unavailable_file'
      return unavailable('data_unavailable', [{ kind, file: ROOT_INDEX_PATH }])
    }
    const root = readRootIndex(rootFile.bytes)
    if (!root) return unavailable('data_unavailable', [{ kind: 'invalid_file', file: ROOT_INDEX_PATH }])
    if (query.release !== undefined && query.release !== root.release) return unavailable('release_not_available')
    if (!approvals.some((approval) => approval.release === root.release)) return unavailable('release_not_approved')

    let removed: ReadonlySet<string>
    try {
      removed = await removals()
    } catch {
      return unavailable('removal_list_unavailable')
    }

    const problems: DataProblem[] = []
    const nearby = ({ square }: ListedFile) => squareTouchesCircle(square, query.center, query.radiusKm)
    let readable = 0

    const wanted: ListedDataFile[] = []
    await Promise.all(
      root.blocks.filter(nearby).map(async (block) => {
        const files = await load(block, (bytes) => readBlockIndex(bytes, root.release, block))
        if (typeof files === 'string') {
          problems.push({ kind: files, file: block.path })
          return
        }
        readable += 1
        for (const file of files.filter(nearby)) {
          const isWanted = groupIsWanted(file.group, query)
          if (isWanted === null) problems.push({ kind: 'unknown_category', file: file.path })
          else if (isWanted) wanted.push(file)
        }
      }),
    )
    if (problems.length && !readable) return unavailable('data_unavailable', problems)

    const found: NearbyBusiness[] = []
    let loaded = 0
    const queue = wanted.values()
    const worker = async () => {
      for (const listed of queue) {
        const file = await load(listed, (bytes) => readDataFile(bytes, root.release, listed, root.flagNames))
        if (typeof file === 'string') {
          problems.push({ kind: file, file: listed.path })
          continue
        }
        loaded += 1
        const records = file.unsafePositions.filter((at) => distanceKm(query.center, at) <= query.radiusKm).length
        if (records) problems.push({ kind: 'unsafe_records', file: listed.path, records })
        for (const item of businessesWithin(file.businesses, query)) {
          if (!removed.has(item.business.key)) found.push(item)
        }
      }
    }
    await Promise.all(Array.from({ length: FILES_AT_ONCE }, worker))
    if (wanted.length && !loaded) return unavailable('data_unavailable', problems)

    const businesses = sortNearby(found)
    const [first, ...rest] = problems
    return first
      ? { status: 'incomplete', release: root.release, businesses, problems: [first, ...rest] }
      : { status: 'complete', release: root.release, businesses }
  }

  return {
    search: async (query) => {
      try {
        return await run(query)
      } catch {
        return unavailable('data_unavailable')
      }
    },
  }
}
