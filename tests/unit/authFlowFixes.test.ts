import '../fixtures/tsxLoader.ts'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import type { AuthError } from '@supabase/supabase-js'
import {
  createRecoveryMarkerStore,
  executeSafeSignOut,
  shouldRefreshProfileOnAuthEvent,
  type RecoveryStorageLike,
} from '../../src/context/authHelpers.ts'
import { AuthContext } from '../../src/context/authStore.ts'
import type { AuthContextValue } from '../../src/types/auth.ts'
import {
  parseAuthUrlMessage,
  resolveSafePostLoginPath,
} from '../../src/utils/authValidation.ts'

const { AuthCallbackPage } = await import('../../src/pages/AuthCallbackPage.tsx')

function makeAuthContextValue(
  overrides: Partial<AuthContextValue> = {},
): AuthContextValue {
  return {
    session: null,
    user: null,
    profile: null,
    role: null,
    isConfigured: true,
    configError: null,
    isLoading: false,
    isSessionInitialized: true,
    isProfileLoading: false,
    isRecoveryMode: false,
    authError: null,
    profileError: null,
    clearRecoveryMode: () => {},
    refreshProfile: async () => null,
    signOut: async () => ({ error: null }),
    ...overrides,
  }
}

describe('Step 3.1 — Authentication Flow Fixes', () => {
  it('preserves recovery mode and marker when signOut fails or throws', async () => {
    const store = createRecoveryMarkerStore(() => null)
    store.write('user-recovery-1')
    let isRecoveryMode = true
    let errorCaptured: unknown = null

    const failingClient = {
      auth: {
        signOut: async () => ({
          error: {
            name: 'AuthApiError',
            message: 'Network error during signOut',
          } as AuthError,
        }),
      },
    }

    const res1 = await executeSafeSignOut(failingClient, {
      onSuccess: () => {
        store.clear()
        isRecoveryMode = false
      },
      onError: (err) => {
        errorCaptured = err
      },
    })

    assert.ok(res1.error)
    assert.ok(errorCaptured)
    assert.equal(isRecoveryMode, true)
    assert.equal(store.read(), 'user-recovery-1')
    assert.equal(
      store.matchesSession({ user: { id: 'user-recovery-1' } as never }),
      true,
    )

    const throwingClient = {
      auth: {
        signOut: async () => {
          throw new Error('Failed to fetch')
        },
      },
    }

    const res2 = await executeSafeSignOut(throwingClient, {
      onSuccess: () => {
        store.clear()
        isRecoveryMode = false
      },
      onError: () => {},
    })

    assert.ok(res2.error)
    assert.equal(isRecoveryMode, true)
    assert.equal(store.read(), 'user-recovery-1')
  })

  it('clears recovery mode and marker only after signOut succeeds, and ResetPasswordPage exits via sign-out', async () => {
    const store = createRecoveryMarkerStore(() => null)
    store.write('user-recovery-2')
    let isRecoveryMode = true

    const okClient = {
      auth: {
        signOut: async () => ({ error: null }),
      },
    }

    const res = await executeSafeSignOut(okClient, {
      onSuccess: () => {
        store.clear()
        isRecoveryMode = false
      },
      onError: () => {
        assert.fail('onError must not be called when signOut succeeds')
      },
    })

    assert.equal(res.error, null)
    assert.equal(isRecoveryMode, false)
    assert.equal(store.read(), null)

    const resetSrc = readFileSync('src/pages/ResetPasswordPage.tsx', 'utf8')
    const recoveryFooter = resetSrc.slice(resetSrc.indexOf('title="Set a new password"'))
    assert.match(recoveryFooter, /handleSignOutTo\('\/auth\?mode=login'\)/)
    assert.match(recoveryFooter, /Sign out and return to log in/)
    assert.equal(recoveryFooter.includes('to="/auth?mode=login"'), false)
    assert.match(recoveryFooter, /formError \?\? signOutError/)
  })

  it('preserves recovery mode via in-memory fallback when sessionStorage is unavailable or throws', () => {
    const noStorageStore = createRecoveryMarkerStore(() => null)
    noStorageStore.write('user-no-storage')
    assert.equal(
      noStorageStore.matchesSession({ user: { id: 'user-no-storage' } as never }),
      true,
    )
    assert.equal(
      noStorageStore.matchesSession({ user: { id: 'other-user' } as never }),
      false,
    )
    noStorageStore.clear()
    assert.equal(
      noStorageStore.matchesSession({ user: { id: 'user-no-storage' } as never }),
      false,
    )

    const throwingStorage: RecoveryStorageLike = {
      getItem: () => {
        throw new Error('SecurityError')
      },
      setItem: () => {
        throw new Error('QuotaExceededError')
      },
      removeItem: () => {
        throw new Error('SecurityError')
      },
    }
    const restrictedStore = createRecoveryMarkerStore(() => throwingStorage)
    restrictedStore.write('user-restricted')
    assert.equal(
      restrictedStore.matchesSession({
        user: { id: 'user-restricted' } as never,
      }),
      true,
    )
    restrictedStore.clear()
    assert.equal(restrictedStore.read(), null)
  })

  it('triggers profile refresh on USER_UPDATED but not on TOKEN_REFRESHED', () => {
    const session = { user: { id: 'user-123' } as never }
    assert.equal(shouldRefreshProfileOnAuthEvent('USER_UPDATED', session), true)
    assert.equal(shouldRefreshProfileOnAuthEvent('USER_UPDATED', null), false)
    assert.equal(
      shouldRefreshProfileOnAuthEvent('TOKEN_REFRESHED', session),
      false,
    )
    assert.equal(
      shouldRefreshProfileOnAuthEvent('SIGNED_IN', session),
      false,
    )

    const authCtxSrc = readFileSync('src/context/AuthContext.tsx', 'utf8')
    assert.match(authCtxSrc, /shouldRefreshProfileOnAuthEvent\(event, nextSession\)/)
    assert.match(authCtxSrc, /\[activeUserId, profileRefreshSeq\]/)
  })

  it('handles Supabase #message= and ?message= informational confirmation callbacks without showing expired-link error', () => {
    const msg =
      'Confirmation link accepted. Please proceed to confirm link sent to the other email'
    assert.equal(
      parseAuthUrlMessage('', `#message=${encodeURIComponent(msg)}`),
      msg,
    )
    assert.equal(
      parseAuthUrlMessage(`?message=${encodeURIComponent(msg)}`, ''),
      msg,
    )
    assert.equal(parseAuthUrlMessage('', ''), null)

    const html = renderToStaticMarkup(
      h(
        MemoryRouter,
        {
          initialEntries: [
            `/auth/callback#message=${encodeURIComponent(msg)}`,
          ],
        },
        h(
          AuthContext.Provider,
          { value: makeAuthContextValue({ session: null, user: null }) },
          h(AuthCallbackPage),
        ),
      ),
    )

    assert.match(html, /Email Confirmation Step Accepted/)
    assert.match(html, /Confirmation link accepted/)
    assert.equal(html.includes('Confirmation Link Invalid or Expired'), false)
  })

  it('preserves safe post-login redirect protections against open redirects and cross-role paths', () => {
    assert.equal(
      resolveSafePostLoginPath('/approvals', 'retailer'),
      '/approvals',
    )
    assert.equal(
      resolveSafePostLoginPath('/marketplace/interests', 'investor'),
      '/marketplace/interests',
    )
    assert.equal(
      resolveSafePostLoginPath('//evil.example/phish', 'retailer'),
      '/dashboard',
    )
    assert.equal(
      resolveSafePostLoginPath('https://evil.example', 'investor'),
      '/marketplace',
    )
    assert.equal(
      resolveSafePostLoginPath('/approvals', 'investor'),
      '/marketplace',
    )
    assert.equal(
      resolveSafePostLoginPath('/marketplace', 'retailer'),
      '/dashboard',
    )
  })
})
