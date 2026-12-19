import type { AuthError, Session, User } from '@supabase/supabase-js'

export type UserRole = 'retailer' | 'investor'

export type AuthPageMode = 'login' | 'signup' | 'forgot'

export interface UserProfile {
  readonly id: string
  readonly role: UserRole
  readonly fullName: string
  readonly organizationName: string
  readonly email: string | null
  readonly phone: string | null
  readonly createdAt: string
  readonly updatedAt: string
}

export interface AuthContextValue {
  readonly session: Session | null
  readonly user: User | null
  readonly profile: UserProfile | null
  readonly role: UserRole | null
  readonly isConfigured: boolean
  readonly configError: string | null
  readonly isLoading: boolean
  readonly isSessionInitialized: boolean
  readonly isProfileLoading: boolean
  readonly isRecoveryMode: boolean
  readonly authError: string | null
  readonly profileError: string | null
  readonly clearRecoveryMode: () => void
  readonly refreshProfile: () => Promise<UserProfile | null>
  readonly signOut: () => Promise<{ error: AuthError | null }>
}
