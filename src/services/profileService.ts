import type { AnnualTurnoverBand, BusinessCategory } from '../types/business.ts'
import { buildAuthRedirectUrl, mapSupabaseAuthError } from '../utils/authValidation.ts'

export interface ProfileQueryError {
  readonly code?: string
  readonly message: string
}

export interface ProfileClient {
  from(table: string): {
    select(columns: string): {
      eq(col: string, val: string): {
        eq(col2: string, val2: string): {
          maybeSingle(): PromiseLike<{ data: Record<string, unknown> | null; error: ProfileQueryError | null }>
        }
      }
    }
    update(values: Record<string, unknown>): {
      eq(col: string, val: string): {
        select(cols: string): {
          single(): PromiseLike<{ data: Record<string, unknown> | null; error: ProfileQueryError | null }>
        }
        eq(col2: string, val2: string): {
          select(cols: string): {
            single(): PromiseLike<{ data: Record<string, unknown> | null; error: ProfileQueryError | null }>
          }
        }
      }
    }
  }
  auth: {
    updateUser(
      attributes: { readonly email?: string; readonly password?: string },
      options?: { readonly emailRedirectTo?: string },
    ): PromiseLike<{ data: unknown; error: ProfileQueryError | null }>
  }
}

export type ProfileResult<T = null> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly error: string }

export async function updatePersonalProfile(
  client: ProfileClient | null,
  userId: string,
  input: {
    readonly fullName: string
    readonly phone: string | null
    readonly organizationName: string
  },
): Promise<ProfileResult> {
  if (!client) return { ok: false, error: 'Supabase client is not configured.' }
  try {
    const { data, error } = await client
      .from('profiles')
      .update({
        full_name: input.fullName,
        phone: input.phone,
        organization_name: input.organizationName,
      })
      .eq('id', userId)
      .select('id')
      .single()

    if (error) {
      if (error.code === '42501' && error.message.toLowerCase().includes('phone')) {
        return {
          ok: false,
          error: 'Phone updates require database migration 022. Save without changing phone or apply migration 022 first.',
        }
      }
      return { ok: false, error: 'Could not save your profile. Please try again.' }
    }
    if (!data) return { ok: false, error: 'Profile could not be updated.' }
    return { ok: true, data: null }
  } catch {
    return { ok: false, error: 'Unable to update profile.' }
  }
}

export async function requestEmailChange(
  client: ProfileClient | null,
  newEmail: string,
): Promise<ProfileResult> {
  if (!client) return { ok: false, error: 'Supabase client is not configured.' }
  try {
    const { error } = await client.auth.updateUser(
      { email: newEmail.trim() },
      { emailRedirectTo: buildAuthRedirectUrl('/auth/callback') },
    )
    if (error) return { ok: false, error: mapSupabaseAuthError(error) }
    return { ok: true, data: null }
  } catch (err: unknown) {
    return { ok: false, error: mapSupabaseAuthError(err) }
  }
}

export async function changePassword(
  client: ProfileClient | null,
  newPassword: string,
): Promise<ProfileResult> {
  if (!client) return { ok: false, error: 'Supabase client is not configured.' }
  try {
    const { error } = await client.auth.updateUser({ password: newPassword })
    if (error) return { ok: false, error: mapSupabaseAuthError(error) }
    return { ok: true, data: null }
  } catch (err: unknown) {
    return { ok: false, error: mapSupabaseAuthError(err) }
  }
}

export async function fetchBusinessAddress(
  client: ProfileClient | null,
  businessId: string,
  ownerUserId: string,
): Promise<ProfileResult<{ readonly address: string | null; readonly supported: boolean }>> {
  if (!client) return { ok: false, error: 'Supabase client is not configured.' }
  try {
    const { data, error } = await client
      .from('businesses')
      .select('address')
      .eq('id', businessId)
      .eq('owner_user_id', ownerUserId)
      .maybeSingle()

    if (error) {
      if (error.code === '42703' || error.message.includes('address')) {
        return { ok: true, data: { address: null, supported: false } }
      }
      return { ok: false, error: 'Unable to load business address.' }
    }
    const addr = data && typeof data.address === 'string' ? data.address : null
    return { ok: true, data: { address: addr, supported: true } }
  } catch {
    return { ok: false, error: 'Unable to load business address.' }
  }
}

export async function updateBusinessProfile(
  client: ProfileClient | null,
  businessId: string,
  ownerUserId: string,
  input: {
    readonly storeName: string
    readonly businessCategory: BusinessCategory
    readonly address?: string | null
    readonly city: string
    readonly state: string
    readonly annualTurnoverBand?: AnnualTurnoverBand
    readonly udyamRegistered?: boolean
    readonly nicCode?: string | null
  },
): Promise<ProfileResult> {
  if (!client) return { ok: false, error: 'Supabase client is not configured.' }
  try {
    const payload: Record<string, unknown> = {
      store_name: input.storeName,
      business_category: input.businessCategory,
      city: input.city,
      state: input.state,
      ...(input.address !== undefined ? { address: input.address } : {}),
      ...(input.annualTurnoverBand !== undefined ? { annual_turnover_band: input.annualTurnoverBand } : {}),
      ...(input.udyamRegistered !== undefined ? { udyam_registered: input.udyamRegistered } : {}),
      ...(input.nicCode !== undefined ? { nic_code: input.nicCode } : {}),
    }
    const { data, error } = await client
      .from('businesses')
      .update(payload)
      .eq('id', businessId)
      .eq('owner_user_id', ownerUserId)
      .select('id')
      .single()

    if (error) return { ok: false, error: 'Could not save your business details. Please try again.' }
    if (!data) return { ok: false, error: 'Business could not be updated.' }
    return { ok: true, data: null }
  } catch {
    return { ok: false, error: 'Unable to update business details.' }
  }
}

export async function updateBusinessCoordinates(
  client: ProfileClient | null,
  businessId: string,
  ownerUserId: string,
  input: { readonly latitude: number | null; readonly longitude: number | null },
): Promise<ProfileResult> {
  if (!client) return { ok: false, error: 'Supabase client is not configured.' }
  try {
    const { data, error } = await client
      .from('businesses')
      .update({
        latitude: input.latitude,
        longitude: input.longitude,
      })
      .eq('id', businessId)
      .eq('owner_user_id', ownerUserId)
      .select('id')
      .single()

    if (error) {
      const msg = error.message.toLowerCase()
      if (
        (error.code === '42703' || error.code === 'PGRST204' || error.code === '42501') &&
        (msg.includes('latitude') || msg.includes('longitude'))
      ) {
        return {
          ok: false,
          error: 'Shop coordinates require database migration 023.',
        }
      }
      return { ok: false, error: error.message }
    }
    if (!data) return { ok: false, error: 'Shop coordinates could not be updated.' }
    return { ok: true, data: null }
  } catch (err: unknown) {
    return { ok: false, error: err instanceof Error ? err.message : 'Unable to update shop coordinates.' }
  }
}
