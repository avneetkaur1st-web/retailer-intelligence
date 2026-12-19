import type { Session, SupabaseClient } from '@supabase/supabase-js'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import {
  isSupabaseConfigured,
  supabase,
  supabaseConfigError,
} from '../lib/supabase.ts'
import type { AuthContextValue, UserProfile, UserRole } from '../types/auth.ts'
import { mapSupabaseAuthError } from '../utils/authValidation.ts'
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

const RECOVERY_MARKER_STORAGE_KEY = 'ri.auth.recovery_user_id'

interface RecoveryMarkerPayload {
  readonly userId: string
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

function clearRecoveryMarker(): void {
  const storage = getRecoveryStorage()
  if (!storage) {
    return
  }

  try {
    storage.removeItem(RECOVERY_MARKER_STORAGE_KEY)
  } catch {
    // Ignore sessionStorage cleanup failures in restricted environments.
  }
}

function readRecoveryMarkerUserId(): string | null {
  const storage = getRecoveryStorage()
  if (!storage) {
    return null
  }

  try {
    const raw = storage.getItem(RECOVERY_MARKER_STORAGE_KEY)
    if (!raw) {
      return null
    }

    const parsed: unknown = JSON.parse(raw)
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      'userId' in parsed &&
      typeof (parsed as RecoveryMarkerPayload).userId === 'string' &&
      (parsed as RecoveryMarkerPayload).userId.trim().length > 0
    ) {
      return (parsed as RecoveryMarkerPayload).userId
    }

    clearRecoveryMarker()
    return null
  } catch {
    clearRecoveryMarker()
    return null
  }
}

function writeRecoveryMarker(userId: string): void {
  const storage = getRecoveryStorage()
  if (!storage || !userId.trim()) {
    return
  }

  try {
    const payload: RecoveryMarkerPayload = { userId }
    storage.setItem(RECOVERY_MARKER_STORAGE_KEY, JSON.stringify(payload))
  } catch {
    // Ignore storage quota or restricted-mode errors without crashing auth.
  }
}

function matchesRecoveryMarker(nextSession: Session | null): boolean {
  const sessionUserId = nextSession?.user?.id
  if (!sessionUserId) {
    return false
  }
  const markedUserId = readRecoveryMarkerUserId()
  return markedUserId !== null && markedUserId === sessionUserId
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [isSessionInitialized, setIsSessionInitialized] = useState(
    !isSupabaseConfigured,
  )
  const [isRecoveryMode, setIsRecoveryMode] = useState(false)
  const [authError, setAuthError] = useState<string | null>(supabaseConfigError)
  const [profileState, setProfileState] =
    useState<ProfileFetchState>(EMPTY_PROFILE_STATE)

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
      const hasMatchingMarker = matchesRecoveryMarker(nextSession)
      if (!hasMatchingMarker) {
        clearRecoveryMarker()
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
          writeRecoveryMarker(nextSession.user.id)
          setIsRecoveryMode(true)
        } else {
          clearRecoveryMarker()
          setIsRecoveryMode(false)
        }
      } else if (event === 'SIGNED_OUT') {
        clearRecoveryMarker()
        setIsRecoveryMode(false)
        profileRequestSeqRef.current += 1
        setProfileState(EMPTY_PROFILE_STATE)
      } else {
        syncRecoveryModeForSession(nextSession)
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
          clearRecoveryMarker()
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
        clearRecoveryMarker()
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
  }, [activeUserId])

  const clearRecoveryMode = useCallback(() => {
    clearRecoveryMarker()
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
    const client = supabase
    authVersionRef.current += 1
    profileRequestSeqRef.current += 1
    clearRecoveryMarker()
    setIsRecoveryMode(false)

    if (!client) {
      setSession(null)
      setProfileState(EMPTY_PROFILE_STATE)
      return { error: null }
    }

    const { error } = await client.auth.signOut()
    if (error) {
      setAuthError(mapSupabaseAuthError(error))
      return { error }
    }

    setSession(null)
    setAuthError(null)
    setProfileState(EMPTY_PROFILE_STATE)
    return { error: null }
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
