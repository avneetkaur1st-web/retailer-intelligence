import type { AuthError, Session } from '@supabase/supabase-js'
import { isDemoTab } from '../demo/demoMode.ts'

const RECOVERY_MARKER_STORAGE_KEY = 'ri.auth.recovery_user_id'

interface RecoveryMarkerPayload {
  readonly userId: string
}

export interface RecoveryStorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

export interface RecoveryMarkerStore {
  read(): string | null
  write(userId: string): void
  clear(): void
  matchesSession(nextSession: Pick<Session, 'user'> | null): boolean
}

/**
 * Tracks the active PASSWORD_RECOVERY user in both sessionStorage and an
 * in-memory fallback so restricted-storage browsers do not lose recovery mode
 * on subsequent TOKEN_REFRESHED / USER_UPDATED auth events.
 */
export function createRecoveryMarkerStore(
  getStorage: () => RecoveryStorageLike | null,
): RecoveryMarkerStore {
  let memoryUserId: string | null = null

  const clearStorageOnly = (): void => {
    const storage = getStorage()
    if (!storage) return
    try {
      storage.removeItem(RECOVERY_MARKER_STORAGE_KEY)
    } catch {
      // Ignore sessionStorage cleanup failures in restricted environments.
    }
  }

  const clear = (): void => {
    memoryUserId = null
    clearStorageOnly()
  }

  const write = (userId: string): void => {
    const trimmed = userId.trim()
    if (!trimmed) return
    memoryUserId = trimmed

    const storage = getStorage()
    if (!storage) return
    try {
      const payload: RecoveryMarkerPayload = { userId: trimmed }
      storage.setItem(RECOVERY_MARKER_STORAGE_KEY, JSON.stringify(payload))
    } catch {
      // In-memory fallback preserves recovery lock for the tab lifetime.
    }
  }

  const read = (): string | null => {
    const storage = getStorage()
    if (storage) {
      try {
        const raw = storage.getItem(RECOVERY_MARKER_STORAGE_KEY)
        if (raw) {
          const parsed: unknown = JSON.parse(raw)
          if (
            typeof parsed === 'object' &&
            parsed !== null &&
            'userId' in parsed &&
            typeof (parsed as RecoveryMarkerPayload).userId === 'string' &&
            (parsed as RecoveryMarkerPayload).userId.trim().length > 0
          ) {
            memoryUserId = (parsed as RecoveryMarkerPayload).userId
            return memoryUserId
          }
          clearStorageOnly()
        }
      } catch {
        clearStorageOnly()
      }
    }

    return memoryUserId
  }

  const matchesSession = (nextSession: Pick<Session, 'user'> | null): boolean => {
    const sessionUserId = nextSession?.user?.id
    if (!sessionUserId) {
      return false
    }
    const markedUserId = read()
    return markedUserId !== null && markedUserId === sessionUserId
  }

  return { read, write, clear, matchesSession }
}

export interface SignOutClientLike {
  auth: {
    signOut(options?: { scope: 'local' }): Promise<{ error: AuthError | null }>
  }
}

export interface SafeSignOutHandlers {
  onSuccess(): void
  onError(error: unknown): void
}

/**
 * Executes Supabase sign-out and invokes `onSuccess` (clearing recovery mode,
 * marker, session, and profile) ONLY after sign-out succeeds. If sign-out
 * returns an error or throws, recovery restrictions remain strictly intact.
 */
export async function executeSafeSignOut(
  client: SignOutClientLike | null,
  handlers: SafeSignOutHandlers,
): Promise<{ error: AuthError | null }> {
  if (!client) {
    handlers.onSuccess()
    return { error: null }
  }

  try {
    // The default scope is global. A demo visitor only ever ends their own session.
    const { error } = await client.auth.signOut(isDemoTab() ? { scope: 'local' } : undefined)
    if (error) {
      handlers.onError(error)
      return { error }
    }
    handlers.onSuccess()
    return { error: null }
  } catch (err: unknown) {
    handlers.onError(err)
    const authError =
      err instanceof Error
        ? (err as AuthError)
        : ({
            name: 'AuthError',
            message: 'Sign out failed. Please try again.',
          } as AuthError)
    return { error: authError }
  }
}

/**
 * Returns true when an auth state event requires re-fetching public.profiles
 * even though the signed-in user ID has not changed (e.g., email change).
 */
export function shouldRefreshProfileOnAuthEvent(
  event: string,
  nextSession: Pick<Session, 'user'> | null,
): boolean {
  return event === 'USER_UPDATED' && Boolean(nextSession?.user?.id)
}
