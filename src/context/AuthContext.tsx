import type { Session, SupabaseClient } from '@supabase/supabase-js'
import { clearAllSessionState } from '../utils/sessionState.ts'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import {
  isSupabaseConfigured,
  supabase,
  supabaseConfigError,
} from '../lib/supabase.ts'
import type { AuthContextValue, UserProfile, UserRole } from '../types/auth.ts'
import { mapSupabaseAuthError } from '../utils/authValidation.ts'
import {
  createRecoveryMarkerStore,
  executeSafeSignOut,
  shouldRefreshProfileOnAuthEvent,
} from './authHelpers.ts'
import { AuthContext } from './authStore.ts'

interface ProfileRow {
  id: string
  role: string
  full_name: string
  organization_name: string
  email: string | null
  phone: string | null
  created_at: string
  updated_at: string
}

interface ProfileFetchState {
  readonly userId: string | null
  readonly profile: UserProfile | null
  readonly error: string | null
  readonly resolved: boolean
}

function isValidRole(value: unknown): value is UserRole {
  return value === 'retailer' || value === 'investor'
}

function mapProfileRow(row: ProfileRow): UserProfile | null {
  if (!isValidRole(row.role)) {
    return null
  }
  return {
    id: row.id,
    role: row.role,
    fullName: row.full_name,
    organizationName: row.organization_name,
    email: row.email,
    phone: row.phone,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

async function fetchUserProfile(
  client: SupabaseClient,
  userId: string,
): Promise<{ profile: UserProfile | null; error: string | null }> {
  try {
    const { data, error } = await client
      .from('profiles')
      .select(
        'id, role, full_name, organization_name, email, phone, created_at, updated_at',
      )
      .eq('id', userId)
      .single()

    if (error) {
      return {
        profile: null,
        error:
          error.code === 'PGRST116'
            ? 'Your user profile was not found in public.profiles. Please contact support or verify account setup.'
            : `Failed to load user profile: ${error.message}`,
      }
    }

    const mapped = mapProfileRow(data as ProfileRow)
    if (!mapped) {
      return {
        profile: null,
        error: 'Invalid account role detected in user profile.',
      }
    }

    return { profile: mapped, error: null }
  } catch (err: unknown) {
    const detail =
      err instanceof Error && err.message
        ? err.message
        : mapSupabaseAuthError(err)
    return {
      profile: null,
      error: `Failed to load user profile: ${detail}`,
    }
  }
}

const EMPTY_PROFILE_STATE: ProfileFetchState = {
  userId: null,
  profile: null,
  error: null,
  resolved: false,
}

function getRecoveryStorage(): Storage | null {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) {
      return null
    }
    return window.sessionStorage
  } catch {
    return null
  }
}

const recoveryMarkerStore = createRecoveryMarkerStore(getRecoveryStorage)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [isSessionInitialized, setIsSessionInitialized] = useState(
    !isSupabaseConfigured,
  )
  const [isRecoveryMode, setIsRecoveryMode] = useState(false)
  const [authError, setAuthError] = useState<string | null>(supabaseConfigError)
  const [profileState, setProfileState] =
    useState<ProfileFetchState>(EMPTY_PROFILE_STATE)
  const [profileRefreshSeq, setProfileRefreshSeq] = useState(0)

  // Monotonic counters prevent stale getSession() or profile fetches from
  // overwriting newer onAuthStateChange or signOut state.
  const authVersionRef = useRef(0)
  const profileRequestSeqRef = useRef(0)

  useEffect(() => {
    const client = supabase
    if (!client) {
      return
    }

    let isDisposed = false
    const initVersionSnapshot = authVersionRef.current

    const syncRecoveryModeForSession = (nextSession: Session | null) => {
      const hasMatchingMarker = recoveryMarkerStore.matchesSession(nextSession)
      if (!hasMatchingMarker) {
        recoveryMarkerStore.clear()
      }
      setIsRecoveryMode(hasMatchingMarker)
    }

    // Keep onAuthStateChange strictly synchronous; profile fetching runs in
    // its own effect below to avoid Supabase JS auth-lock deadlocks.
    const {
      data: { subscription },
    } = client.auth.onAuthStateChange((event, nextSession) => {
      if (isDisposed) return

      authVersionRef.current += 1
      setSession(nextSession)
      setIsSessionInitialized(true)
      setAuthError(null)

      if (event === 'PASSWORD_RECOVERY') {
        if (nextSession?.user?.id) {
          recoveryMarkerStore.write(nextSession.user.id)
          setIsRecoveryMode(true)
        } else {
          recoveryMarkerStore.clear()
          setIsRecoveryMode(false)
        }
      } else if (event === 'SIGNED_OUT') {
        clearAllSessionState()
        recoveryMarkerStore.clear()
        setIsRecoveryMode(false)
        profileRequestSeqRef.current += 1
        setProfileState(EMPTY_PROFILE_STATE)
      } else {
        syncRecoveryModeForSession(nextSession)
        if (shouldRefreshProfileOnAuthEvent(event, nextSession)) {
          setProfileRefreshSeq((prev) => prev + 1)
        }
      }
    })

    void client.auth
      .getSession()
      .then(({ data, error }) => {
        if (isDisposed) return
        // Never overwrite session state if onAuthStateChange already delivered a newer event.
        if (authVersionRef.current !== initVersionSnapshot) {
          return
        }

        if (error) {
          recoveryMarkerStore.clear()
          setIsRecoveryMode(false)
          setAuthError(mapSupabaseAuthError(error))
          setSession(null)
        } else {
          syncRecoveryModeForSession(data.session)
          setSession(data.session)
          setAuthError(null)
        }
        setIsSessionInitialized(true)
      })
      .catch((err: unknown) => {
        if (isDisposed || authVersionRef.current !== initVersionSnapshot) {
          return
        }
        recoveryMarkerStore.clear()
        setIsRecoveryMode(false)
        setAuthError(mapSupabaseAuthError(err))
        setSession(null)
        setIsSessionInitialized(true)
      })

    return () => {
      isDisposed = true
      subscription.unsubscribe()
    }
  }, [])

  const activeUserId = session?.user?.id ?? null

  useEffect(() => {
    const client = supabase
    if (!client || !activeUserId) {
      return
    }

    let isCancelled = false
    const requestId = ++profileRequestSeqRef.current

    void fetchUserProfile(client, activeUserId)
      .then((result) => {
        if (isCancelled || requestId !== profileRequestSeqRef.current) {
          return
        }
        setProfileState({
          userId: activeUserId,
          profile: result.profile,
          error: result.error,
          resolved: true,
        })
      })
      .catch((err: unknown) => {
        if (isCancelled || requestId !== profileRequestSeqRef.current) {
          return
        }
        const detail =
          err instanceof Error && err.message
            ? err.message
            : mapSupabaseAuthError(err)
        setProfileState({
          userId: activeUserId,
          profile: null,
          error: `Failed to load user profile: ${detail}`,
          resolved: true,
        })
      })

    return () => {
      isCancelled = true
    }
  }, [activeUserId, profileRefreshSeq])

  const clearRecoveryMode = useCallback(() => {
    recoveryMarkerStore.clear()
    setIsRecoveryMode(false)
  }, [])

  const refreshProfile = useCallback(async (): Promise<UserProfile | null> => {
    const client = supabase
    if (!client || !activeUserId) {
      return null
    }

    const requestId = ++profileRequestSeqRef.current
    const result = await fetchUserProfile(client, activeUserId)

    if (requestId === profileRequestSeqRef.current) {
      setProfileState({
        userId: activeUserId,
        profile: result.profile,
        error: result.error,
        resolved: true,
      })
    }

    return result.profile
  }, [activeUserId])

  const signOut = useCallback(async () => {
    return executeSafeSignOut(supabase, {
      onSuccess: () => {
        authVersionRef.current += 1
        profileRequestSeqRef.current += 1
        clearAllSessionState()
        recoveryMarkerStore.clear()
        setIsRecoveryMode(false)
        setSession(null)
        setAuthError(null)
        setProfileState(EMPTY_PROFILE_STATE)
      },
      onError: (err) => {
        setAuthError(mapSupabaseAuthError(err))
      },
    })
  }, [])

  const isCurrentProfileResolved =
    activeUserId !== null &&
    profileState.resolved &&
    profileState.userId === activeUserId

  const isProfileLoading =
    isSupabaseConfigured && activeUserId !== null && !isCurrentProfileResolved

  const isLoading =
    isSupabaseConfigured && (!isSessionInitialized || isProfileLoading)

  const profile =
    activeUserId !== null && profileState.userId === activeUserId
      ? profileState.profile
      : null

  const profileError =
    activeUserId !== null && profileState.userId === activeUserId
      ? profileState.error
      : null

  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      user: session?.user ?? null,
      profile,
      role: profile?.role ?? null,
      isConfigured: isSupabaseConfigured,
      configError: supabaseConfigError,
      isLoading,
      isSessionInitialized,
      isProfileLoading,
      isRecoveryMode,
      authError,
      profileError,
      clearRecoveryMode,
      refreshProfile,
      signOut,
    }),
    [
      session,
      profile,
      isLoading,
      isSessionInitialized,
      isProfileLoading,
      isRecoveryMode,
      authError,
      profileError,
      clearRecoveryMode,
      refreshProfile,
      signOut,
    ],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
