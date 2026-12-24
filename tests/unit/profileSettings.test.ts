import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  changePassword,
  fetchBusinessAddress,
  requestEmailChange,
  updateBusinessCoordinates,
  updateBusinessProfile,
  updatePersonalProfile,
  type ProfileClient,
} from '../../src/services/profileService.ts'
import {
  canEditBusinessProfile,
  canEditOrganization,
  validateBusinessCoordinatesInput,
  validateBusinessProfileInput,
  validateEmailChangeInput,
  validatePasswordChangeInput,
  validatePersonalProfileInput,
} from '../../src/utils/profileValidation.ts'

test('role separation distinguishes retailer business editing from investor organization editing', () => {
  assert.equal(canEditBusinessProfile('retailer'), true)
  assert.equal(canEditOrganization('retailer'), false)
  assert.equal(canEditBusinessProfile('investor'), false)
  assert.equal(canEditOrganization('investor'), true)
  assert.equal(canEditBusinessProfile(null), false)
  assert.equal(canEditOrganization(null), false)
})

test('validation rejects invalid personal, business, email, and password inputs', () => {
  assert.equal(validatePersonalProfileInput({ fullName: '  ', phone: '', organizationName: '' }).ok, false)
  assert.equal(validatePersonalProfileInput({ fullName: 'Asha', phone: '1234567890123456789012345', organizationName: '' }).ok, false)
  assert.equal(validatePersonalProfileInput({ fullName: 'Asha', phone: 'abc', organizationName: '' }).ok, false)
  assert.deepEqual(
    validatePersonalProfileInput({ fullName: ' Asha Patel ', phone: ' +91 98765 43210 ', organizationName: ' Fund ' }),
    { ok: true, value: { fullName: 'Asha Patel', phone: '+91 98765 43210', organizationName: 'Fund' } },
  )

  assert.equal(validateBusinessProfileInput({ storeName: 'A', businessCategory: 'fmcg_kirana', address: '', city: 'Pune', state: 'MH' }).ok, false)
  assert.equal(validateBusinessProfileInput({ storeName: 'Shop', businessCategory: 'fmcg_kirana', address: 'x'.repeat(301), city: 'Pune', state: 'MH' }).ok, false)
  assert.equal(
    validateBusinessProfileInput({ storeName: 'CCD', businessCategory: 'fmcg_kirana', address: 'MI Road', city: 'Jaipur', state: 'Rajasthan' }).ok,
    true,
  )

  assert.equal(validateEmailChangeInput('bad-email', 'a@b.com').ok, false)
  assert.equal(validateEmailChangeInput('a@b.com', 'A@B.COM').ok, false)
  assert.equal(validateEmailChangeInput('new@b.com', 'a@b.com').ok, true)

  assert.equal(validatePasswordChangeInput('short', 'short').ok, false)
  assert.equal(validatePasswordChangeInput('Password123!', 'Mismatch123!').ok, false)
  assert.equal(validatePasswordChangeInput('Password123!', 'Password123!').ok, true)
})

test('profileService enforces owner-scoped updates, Auth email/password calls, and pre-022 fallbacks', async () => {
  const calls: { op: string; table?: string; filters?: [string, string][]; payload?: unknown }[] = []

  const makeClient = (opts: { addressMissing?: boolean; phoneBlocked?: boolean } = {}) =>
    ({
      from: (table: string) => ({
        select: () => ({
          eq: (c1: string, v1: string) => ({
            eq: (c2: string, v2: string) => ({
              maybeSingle: async () => {
                calls.push({ op: 'select', table, filters: [[c1, v1], [c2, v2]] })
                if (opts.addressMissing) {
                  return { data: null, error: { code: '42703', message: 'column businesses.address does not exist' } }
                }
                return { data: { address: '12 MG Road' }, error: null }
              },
            }),
          }),
        }),
        update: (values: Record<string, unknown>) => ({
          eq: (c1: string, v1: string) => ({
            select: () => ({
              single: async () => {
                calls.push({ op: 'update', table, filters: [[c1, v1]], payload: values })
                if (opts.phoneBlocked) {
                  return { data: null, error: { code: '42501', message: 'Profile phone cannot be modified directly.' } }
                }
                return { data: { id: v1 }, error: null }
              },
            }),
            eq: (c2: string, v2: string) => ({
              select: () => ({
                single: async () => {
                  calls.push({ op: 'update', table, filters: [[c1, v1], [c2, v2]], payload: values })
                  return { data: { id: v1 }, error: null }
                },
              }),
            }),
          }),
        }),
      }),
      auth: {
        updateUser: async (attrs: unknown, options?: unknown) => {
          calls.push({ op: 'auth.updateUser', payload: { attrs, options } })
          return { data: {}, error: null }
        },
      },
    }) as unknown as ProfileClient

  const r1 = await updatePersonalProfile(makeClient(), 'user-1', {
    fullName: 'Sejal',
    phone: '+91 99999 00000',
    organizationName: 'CCD',
  })
  assert.equal(r1.ok, true)
  assert.deepEqual(calls.at(-1), {
    op: 'update',
    table: 'profiles',
    filters: [['id', 'user-1']],
    payload: { full_name: 'Sejal', phone: '+91 99999 00000', organization_name: 'CCD' },
  })

  const rPhoneBlocked = await updatePersonalProfile(makeClient({ phoneBlocked: true }), 'user-1', {
    fullName: 'Sejal',
    phone: '+91 99999 00000',
    organizationName: 'CCD',
  })
  assert.equal(rPhoneBlocked.ok, false)
  if (!rPhoneBlocked.ok) assert.match(rPhoneBlocked.error, /migration 022/i)

  const rBiz = await updateBusinessProfile(makeClient(), 'biz-1', 'user-1', {
    storeName: 'CCD',
    businessCategory: 'fmcg_kirana',
    address: 'MI Road',
    city: 'Jaipur',
    state: 'Rajasthan',
  })
  assert.equal(rBiz.ok, true)
  assert.deepEqual(calls.at(-1)?.filters, [['id', 'biz-1'], ['owner_user_id', 'user-1']])

  const rAddrFallback = await fetchBusinessAddress(makeClient({ addressMissing: true }), 'biz-1', 'user-1')
  assert.deepEqual(rAddrFallback, { ok: true, data: { address: null, supported: false } })

  const rEmail = await requestEmailChange(makeClient(), 'new@example.com')
  assert.equal(rEmail.ok, true)
  assert.deepEqual(calls.at(-1)?.payload, {
    attrs: { email: 'new@example.com' },
    options: { emailRedirectTo: '/auth/callback' },
  })

  const rPw = await changePassword(makeClient(), 'NewSecure123!')
  assert.equal(rPw.ok, true)
  assert.deepEqual(calls.at(-1)?.payload, {
    attrs: { password: 'NewSecure123!' },
    options: undefined,
  })
})

test('migration 022 preserves immutable profile columns and adds businesses.address safely', () => {
  const sql = readFileSync(new URL('../../supabase/migrations/022_profile_and_business_address.sql', import.meta.url), 'utf8')
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.protect_profile_immutable_columns\(\)/)
  assert.match(sql, /NEW\.id IS DISTINCT FROM OLD\.id/)
  assert.match(sql, /NEW\.role IS DISTINCT FROM OLD\.role/)
  assert.match(sql, /NEW\.email IS DISTINCT FROM OLD\.email/)
  assert.match(sql, /NEW\.created_at IS DISTINCT FROM OLD\.created_at/)
  assert.match(sql, /ADD COLUMN IF NOT EXISTS address text/)
  assert.match(sql, /businesses_address_len_check/)
})

test('validateBusinessCoordinatesInput enforces null-pair, finite numbers, and India bounds', () => {
  assert.deepEqual(validateBusinessCoordinatesInput({ latitude: null, longitude: null }), {
    ok: true,
    value: { latitude: null, longitude: null },
  })
  assert.deepEqual(validateBusinessCoordinatesInput({ latitude: 26.9124344, longitude: 75.7872709 }), {
    ok: true,
    value: { latitude: 26.912434, longitude: 75.787271 },
  })
  assert.deepEqual(validateBusinessCoordinatesInput({ latitude: 6, longitude: 68 }), {
    ok: true,
    value: { latitude: 6, longitude: 68 },
  })
  assert.deepEqual(validateBusinessCoordinatesInput({ latitude: 37.6, longitude: 97.6 }), {
    ok: true,
    value: { latitude: 37.6, longitude: 97.6 },
  })

  for (const partial of [
    { latitude: 26.91, longitude: null },
    { latitude: null, longitude: 75.78 },
  ]) {
    const res = validateBusinessCoordinatesInput(partial)
    assert.equal(res.ok, false)
    if (!res.ok) assert.match(res.error, /both latitude and longitude/i)
  }

  for (const nonFinite of [
    { latitude: Number.NaN, longitude: 75.78 },
    { latitude: 26.91, longitude: Number.POSITIVE_INFINITY },
    { latitude: Number.NEGATIVE_INFINITY, longitude: 75.78 },
  ]) {
    const res = validateBusinessCoordinatesInput(nonFinite)
    assert.equal(res.ok, false)
    if (!res.ok) assert.match(res.error, /finite numbers/i)
  }

  for (const outOfBounds of [
    { latitude: 5.999999, longitude: 75.78 },
    { latitude: 37.600001, longitude: 75.78 },
    { latitude: 26.91, longitude: 67.999999 },
    { latitude: 26.91, longitude: 97.600001 },
  ]) {
    const res = validateBusinessCoordinatesInput(outOfBounds)
    assert.equal(res.ok, false)
    if (!res.ok) assert.match(res.error, /within India/i)
  }
})

test('updateBusinessCoordinates scopes by owner, updates only coordinates, and handles pre-023 fallback', async () => {
  const calls: Array<{ filters: Array<[string, string]>; payload: Record<string, unknown> }> = []
  const makeCoordClient = (error?: { code?: string; message: string }): ProfileClient => ({
    from() {
      return {
        select() {
          throw new Error('unexpected select')
        },
        update(values) {
          return {
            eq(c1, v1) {
              return {
                select() {
                  throw new Error('expected owner filter')
                },
                eq(c2, v2) {
                  calls.push({ filters: [[c1, v1], [c2, v2]], payload: values })
                  return {
                    select() {
                      return {
                        async single() {
                          return error ? { data: null, error } : { data: { id: v1 }, error: null }
                        },
                      }
                    },
                  }
                },
              }
            },
          }
        },
      }
    },
    auth: {
      async updateUser() {
        return { data: null, error: null }
      },
    },
  })

  const okRes = await updateBusinessCoordinates(makeCoordClient(), 'biz-1', 'user-1', {
    latitude: 26.912434,
    longitude: 75.787271,
  })
  assert.equal(okRes.ok, true)
  assert.deepEqual(calls.at(-1), {
    filters: [['id', 'biz-1'], ['owner_user_id', 'user-1']],
    payload: { latitude: 26.912434, longitude: 75.787271 },
  })

  const nullRes = await updateBusinessCoordinates(makeCoordClient(), 'biz-1', 'user-1', {
    latitude: null,
    longitude: null,
  })
  assert.equal(nullRes.ok, true)
  assert.deepEqual(calls.at(-1)?.payload, { latitude: null, longitude: null })

  const missingColRes = await updateBusinessCoordinates(
    makeCoordClient({ code: '42703', message: 'column businesses.latitude does not exist' }),
    'biz-1',
    'user-1',
    { latitude: 26.912434, longitude: 75.787271 },
  )
  assert.equal(missingColRes.ok, false)
  if (!missingColRes.ok) assert.match(missingColRes.error, /migration 023/i)

  const unrelatedErrRes = await updateBusinessCoordinates(
    makeCoordClient({ code: '42501', message: 'new row violates row-level security policy' }),
    'biz-1',
    'user-1',
    { latitude: 26.912434, longitude: 75.787271 },
  )
  assert.equal(unrelatedErrRes.ok, false)
  if (!unrelatedErrRes.ok) assert.match(unrelatedErrRes.error, /row-level security policy/i)
})

test('migration 023 adds shop coordinates cleanly without altering protect_business_columns', () => {
  const sql = readFileSync(new URL('../../supabase/migrations/023_business_shop_coordinates.sql', import.meta.url), 'utf8')
  assert.match(sql, /ADD COLUMN IF NOT EXISTS latitude numeric\(9, 6\)/)
  assert.match(sql, /ADD COLUMN IF NOT EXISTS longitude numeric\(9, 6\)/)
  assert.match(sql, /businesses_coordinates_pair_check/)
  assert.match(sql, /businesses_latitude_india_check/)
  assert.match(sql, /businesses_longitude_india_check/)
  assert.match(sql, /GRANT UPDATE \(latitude, longitude\) ON public\.businesses TO authenticated/)
  assert.doesNotMatch(sql, /CREATE OR REPLACE FUNCTION public\.protect_business_columns/i)
})
