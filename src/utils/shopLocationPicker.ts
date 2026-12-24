import type { ProfileClient, ProfileResult } from '../services/profileService.ts'
import { updateBusinessCoordinates } from '../services/profileService.ts'
import type { BusinessRecord } from '../types/business.ts'
import {
  validateBusinessCoordinatesInput,
  type BusinessCoordinatesInput,
} from './profileValidation.ts'

export const INDIA_DEFAULT_CENTER = { latitude: 22.5, longitude: 79.0 } as const
export const INDIA_DEFAULT_ZOOM = 5
export const SHOP_PIN_ZOOM = 16
export const NOMINATIM_MIN_INTERVAL_MS = 1100

export interface AddressSearchResult {
  readonly id: string
  readonly displayName: string
  readonly latitude: number
  readonly longitude: number
}

export type AddressSearchOutcome =
  | { readonly ok: true; readonly results: readonly AddressSearchResult[] }
  | { readonly ok: false; readonly error: string }

export function createInitialShopLocationDraft(
  business: Pick<BusinessRecord, 'latitude' | 'longitude'> | null | undefined,
): BusinessCoordinatesInput {
  const lat = business?.latitude ?? null
  const lon = business?.longitude ?? null
  if (lat !== null && lon !== null && Number.isFinite(lat) && Number.isFinite(lon)) {
    return { latitude: lat, longitude: lon }
  }
  return { latitude: null, longitude: null }
}

export function formatCoordinateInput(value: number | null): string {
  return value === null || !Number.isFinite(value) ? '' : value.toFixed(6)
}

export function coordsEqual(
  a: BusinessCoordinatesInput,
  b: BusinessCoordinatesInput,
): boolean {
  return a.latitude === b.latitude && a.longitude === b.longitude
}

export function parseManualCoordinateInputs(
  latText: string,
  lonText: string,
):
  | { readonly ok: true; readonly value: BusinessCoordinatesInput }
  | { readonly ok: false; readonly error: string } {
  const latTrimmed = latText.trim()
  const lonTrimmed = lonText.trim()

  if (!latTrimmed && !lonTrimmed) {
    return { ok: true, value: { latitude: null, longitude: null } }
  }
  if (!latTrimmed || !lonTrimmed) {
    return { ok: false, error: 'Enter both latitude and longitude, or leave both empty.' }
  }

  const lat = Number(latTrimmed)
  const lon = Number(lonTrimmed)
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    return { ok: false, error: 'Coordinates must be valid finite numbers.' }
  }

  return validateBusinessCoordinatesInput({ latitude: lat, longitude: lon })
}

export function mapGeolocationError(code: number | undefined): string {
  if (code === 1) {
    return 'Location permission was denied. Enable browser location access or pick your shop on the map.'
  }
  if (code === 2) {
    return 'Your current location is unavailable. Try searching your address or clicking on the map.'
  }
  if (code === 3) {
    return 'Location request timed out. Try again or pick your shop on the map.'
  }
  return 'Unable to read your current location. Pick your shop on the map or enter coordinates manually.'
}

export interface GeolocationLike {
  getCurrentPosition(
    success: (pos: { readonly coords: { readonly latitude: number; readonly longitude: number } }) => void,
    error: (err: { readonly code?: number; readonly message?: string }) => void,
    options?: { readonly enableHighAccuracy?: boolean; readonly timeout?: number; readonly maximumAge?: number },
  ): void
}

export function requestCurrentShopPosition(
  geolocation: GeolocationLike | undefined | null,
): Promise<
  | { readonly ok: true; readonly coords: BusinessCoordinatesInput }
  | { readonly ok: false; readonly error: string }
> {
  if (!geolocation) {
    return Promise.resolve({
      ok: false,
      error: 'Browser location is not supported here. Search your address or click on the map.',
    })
  }
  return new Promise((resolve) => {
    geolocation.getCurrentPosition(
      (pos) => {
        const check = validateBusinessCoordinatesInput({
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
        })
        if (!check.ok) {
          resolve({ ok: false, error: check.error })
          return
        }
        resolve({ ok: true, coords: check.value })
      },
      (err) => {
        resolve({ ok: false, error: mapGeolocationError(err.code) })
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 },
    )
  })
}

export interface NominatimRateLimiter {
  lastRequestAt: number
}

const NOMINATIM_SESSION_CACHE = new Map<string, readonly AddressSearchResult[]>()

export async function searchIndiaAddresses(
  query: string,
  options?: {
    readonly fetchFn?: typeof fetch
    readonly rateLimiter?: NominatimRateLimiter
    readonly now?: () => number
    readonly cache?: Map<string, readonly AddressSearchResult[]>
  },
): Promise<AddressSearchOutcome> {
  const trimmed = query.trim()
  if (trimmed.length < 2) {
    return { ok: false, error: 'Enter at least 2 characters to search for an address.' }
  }

  const cache = options?.cache ?? NOMINATIM_SESSION_CACHE
  const cacheKey = trimmed.toLowerCase()
  const cached = cache.get(cacheKey)
  if (cached) {
    return { ok: true, results: cached }
  }

  const now = options?.now ?? Date.now
  if (options?.rateLimiter) {
    const elapsed = now() - options.rateLimiter.lastRequestAt
    if (options.rateLimiter.lastRequestAt > 0 && elapsed < NOMINATIM_MIN_INTERVAL_MS) {
      return { ok: false, error: 'Please wait a moment before searching again.' }
    }
    options.rateLimiter.lastRequestAt = now()
  }

  const fetchFn = options?.fetchFn ?? fetch
  const url =
    `https://nominatim.openstreetmap.org/search?format=jsonv2&countrycodes=in&limit=5&q=${encodeURIComponent(trimmed)}`

  try {
    const response = await fetchFn(url, {
      headers: { Accept: 'application/json' },
    })
    if (response.status === 429) {
      return {
        ok: false,
        error: 'Address search is temporarily busy. Click on the map or enter coordinates manually.',
      }
    }
    if (!response.ok) {
      return {
        ok: false,
        error: 'Address search is unavailable right now. Click on the map or enter coordinates manually.',
      }
    }
    const raw = (await response.json()) as unknown
    if (!Array.isArray(raw)) {
      return { ok: false, error: 'Unexpected response from address search.' }
    }

    const results: AddressSearchResult[] = []
    for (let i = 0; i < raw.length; i += 1) {
      const item = raw[i] as Record<string, unknown> | null
      if (!item || typeof item !== 'object') continue
      const lat = Number(item.lat)
      const lon = Number(item.lon)
      const check = validateBusinessCoordinatesInput({ latitude: lat, longitude: lon })
      if (!check.ok || check.value.latitude === null || check.value.longitude === null) continue
      const displayName = typeof item.display_name === 'string' ? item.display_name.trim() : ''
      if (!displayName) continue
      results.push({
        id: String(item.place_id ?? `${i}-${check.value.latitude}-${check.value.longitude}`),
        displayName,
        latitude: check.value.latitude,
        longitude: check.value.longitude,
      })
    }

    if (results.length === 0) {
      return {
        ok: false,
        error: 'No matching Indian locations found. Try a broader area or click directly on the map.',
      }
    }
    cache.set(cacheKey, results)
    return { ok: true, results }
  } catch {
    return {
      ok: false,
      error: 'Could not reach address search. Check your connection or click on the map.',
    }
  }
}

export async function saveShopLocationDraft(
  client: ProfileClient | null,
  businessId: string,
  ownerUserId: string,
  draft: BusinessCoordinatesInput,
): Promise<ProfileResult> {
  const check = validateBusinessCoordinatesInput(draft)
  if (!check.ok) {
    return { ok: false, error: check.error }
  }
  return updateBusinessCoordinates(client, businessId, ownerUserId, check.value)
}
