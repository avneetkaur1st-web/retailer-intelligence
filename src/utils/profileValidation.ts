import type { UserRole } from '../types/auth.ts'
import type { BusinessCategory } from '../types/business.ts'
import { isValidEmail, validateResetPasswordInputs } from './authValidation.ts'

export const BUSINESS_CATEGORY_LABELS: Readonly<Record<BusinessCategory, string>> = {
  fmcg_kirana: 'FMCG & Kirana',
  pharmacy_wellness: 'Pharmacy & Wellness',
  electronics: 'Electronics',
  apparel: 'Apparel',
  food_cold_chain: 'Food & Cold Chain',
  other: 'Other Retail',
}

export const canEditBusinessProfile = (role: UserRole | null): boolean => role === 'retailer'
export const canEditOrganization = (role: UserRole | null): boolean => role === 'investor'

export interface PersonalProfileFormInput {
  readonly fullName: string
  readonly phone: string
  readonly organizationName: string
}

/** Why this phone number cannot be saved, or null. Empty is allowed. */
export function phoneError(phone: string): string | null {
  const value = phone.trim()
  if (!value) return null
  const digits = value.replace(/\D/g, '').length
  if (value.length > 24 || !/^\+?[0-9\-()\s]+$/.test(value) || digits < 6 || digits > 15) {
    return 'Enter a phone number with 6 to 15 digits. Spaces, hyphens, brackets and a leading + are allowed.'
  }
  return null
}

export function validatePersonalProfileInput(
  input: PersonalProfileFormInput,
): { readonly ok: true; readonly value: { fullName: string; phone: string | null; organizationName: string } } | { readonly ok: false; readonly error: string } {
  const fullName = input.fullName.trim()
  if (fullName.length < 1 || fullName.length > 200) {
    return { ok: false, error: 'Full name must be between 1 and 200 characters.' }
  }
  const phoneTrimmed = input.phone.trim()
  const badPhone = phoneError(phoneTrimmed)
  if (badPhone) return { ok: false, error: badPhone }
  const organizationName = input.organizationName.trim()
  if (organizationName.length > 200) {
    return { ok: false, error: 'Organization name must be 200 characters or fewer.' }
  }
  return {
    ok: true,
    value: {
      fullName,
      phone: phoneTrimmed.length > 0 ? phoneTrimmed : null,
      organizationName,
    },
  }
}

export interface BusinessProfileFormInput {
  readonly storeName: string
  readonly businessCategory: BusinessCategory
  readonly address: string
  readonly city: string
  readonly state: string
}

export function validateBusinessProfileInput(
  input: BusinessProfileFormInput,
): { readonly ok: true; readonly value: { storeName: string; businessCategory: BusinessCategory; address: string | null; city: string; state: string } } | { readonly ok: false; readonly error: string } {
  const storeName = input.storeName.trim()
  if (storeName.length < 2 || storeName.length > 160) {
    return { ok: false, error: 'Store name must be between 2 and 160 characters.' }
  }
  if (!(input.businessCategory in BUSINESS_CATEGORY_LABELS)) {
    return { ok: false, error: 'Choose a valid business type.' }
  }
  const addressTrimmed = input.address.trim()
  if (addressTrimmed.length > 300) {
    return { ok: false, error: 'Address must be 300 characters or fewer.' }
  }
  const city = input.city.trim()
  if (city.length < 2 || city.length > 100) {
    return { ok: false, error: 'City must be between 2 and 100 characters.' }
  }
  const state = input.state.trim()
  if (state.length < 2 || state.length > 100) {
    return { ok: false, error: 'State must be between 2 and 100 characters.' }
  }
  return {
    ok: true,
    value: {
      storeName,
      businessCategory: input.businessCategory,
      address: addressTrimmed.length > 0 ? addressTrimmed : null,
      city,
      state,
    },
  }
}

export function validateEmailChangeInput(
  newEmail: string,
  currentEmail: string | null,
): { readonly ok: true; readonly email: string } | { readonly ok: false; readonly error: string } {
  const trimmed = newEmail.trim()
  if (!isValidEmail(trimmed)) {
    return { ok: false, error: 'Enter a valid email address.' }
  }
  if (currentEmail && trimmed.toLowerCase() === currentEmail.trim().toLowerCase()) {
    return { ok: false, error: 'New email address must differ from your current email.' }
  }
  return { ok: true, email: trimmed }
}

export function validatePasswordChangeInput(
  password: string,
  confirmPassword: string,
): { readonly ok: true } | { readonly ok: false; readonly error: string } {
  const err = validateResetPasswordInputs({ password, confirmPassword })
  return err ? { ok: false, error: err } : { ok: true }
}

const INDIA_LAT_MIN = 6
const INDIA_LAT_MAX = 37.6
const INDIA_LON_MIN = 68
const INDIA_LON_MAX = 97.6

export interface BusinessCoordinatesInput {
  readonly latitude: number | null
  readonly longitude: number | null
}

export function validateBusinessCoordinatesInput(
  input: BusinessCoordinatesInput,
): { readonly ok: true; readonly value: BusinessCoordinatesInput } | { readonly ok: false; readonly error: string } {
  const { latitude, longitude } = input
  if (latitude === null && longitude === null) {
    return { ok: true, value: { latitude: null, longitude: null } }
  }
  if (latitude === null || longitude === null) {
    return { ok: false, error: 'Enter both latitude and longitude, or leave both empty.' }
  }
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    return { ok: false, error: 'Coordinates must be valid finite numbers.' }
  }
  if (
    latitude < INDIA_LAT_MIN ||
    latitude > INDIA_LAT_MAX ||
    longitude < INDIA_LON_MIN ||
    longitude > INDIA_LON_MAX
  ) {
    return {
      ok: false,
      error: `Coordinates must be within India (latitude ${INDIA_LAT_MIN} to ${INDIA_LAT_MAX}, longitude ${INDIA_LON_MIN} to ${INDIA_LON_MAX}).`,
    }
  }
  return {
    ok: true,
    value: {
      latitude: Number(latitude.toFixed(6)),
      longitude: Number(longitude.toFixed(6)),
    },
  }
}

/** A message under each coordinate box. Both empty means no saved location. */
export function coordinateFieldErrors(latText: string, lonText: string): { latitude?: string; longitude?: string } {
  const errors: { latitude?: string; longitude?: string } = {}
  const lat = latText.trim()
  const lon = lonText.trim()
  if (!lat && !lon) return errors
  const check = (text: string, name: string, min: number, max: number) => {
    if (!text) return `Enter the ${name} too, or clear both.`
    const value = Number(text)
    if (!Number.isFinite(value)) return `Enter the ${name} as a number.`
    if (value < min || value > max) return `In India the ${name} is between ${min} and ${max}.`
    return undefined
  }
  const latitude = check(lat, 'latitude', INDIA_LAT_MIN, INDIA_LAT_MAX)
  const longitude = check(lon, 'longitude', INDIA_LON_MIN, INDIA_LON_MAX)
  if (latitude) errors.latitude = latitude
  if (longitude) errors.longitude = longitude
  return errors
}
