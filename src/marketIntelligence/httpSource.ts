// Reads the published files over HTTP, with a time limit and retries. Requests
// carry a file name only: no location, no shop, no cookies.

import type { FileRead, MarketFileSource } from './provider.ts'

export interface HttpSourceOptions {
  /** Address of the folder that holds `index.json`. */
  readonly baseUrl: string
  readonly request?: typeof fetch
  readonly timeoutMs?: number
  readonly tries?: number
  readonly retryDelayMs?: number
}

export function createHttpSource({
  baseUrl,
  request = (...args) => fetch(...args),
  timeoutMs = 30_000,
  tries = 3,
  retryDelayMs = 400,
}: HttpSourceOptions): MarketFileSource {
  return {
    async read(path): Promise<FileRead> {
      for (let attempt = 0; attempt < tries; attempt += 1) {
        if (attempt) await new Promise((resolve) => setTimeout(resolve, retryDelayMs * attempt))
        try {
          const response = await request(`${baseUrl}/${path}`, {
            credentials: 'omit',
            referrerPolicy: 'no-referrer',
            signal: AbortSignal.timeout(timeoutMs),
          })
          if (response.status === 404) return { ok: false, reason: 'missing' }
          if (response.ok) return { ok: true, bytes: new Uint8Array(await response.arrayBuffer()) }
        } catch {
          // Try again; after the last try the file counts as unavailable.
        }
      }
      return { ok: false, reason: 'unavailable' }
    },
  }
}
