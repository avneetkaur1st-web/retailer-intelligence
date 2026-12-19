import { Loader2, LogOut, RefreshCw } from 'lucide-react'
import type { ReactNode } from 'react'
import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { useAuth } from '../../hooks/useAuth.ts'
import { resolveSafePostLoginPath } from '../../utils/authValidation.ts'
import { Button } from '../ui/Button.tsx'
import { StatusBanner } from '../ui/StatusBanner.tsx'
import { AuthCardLayout } from './AuthCardLayout.tsx'

export interface GuestOnlyRouteProps {
  children?: ReactNode
}

export function GuestOnlyRoute({ children }: GuestOnlyRouteProps) {
  const location = useLocation()
  const {
    isConfigured,
    isLoading,
    session,
    user,
    profile,
    role,
    isRecoveryMode,
    authError,
    profileError,
    refreshProfile,
    signOut,
  } = useAuth()

  if (isConfigured && isLoading) {
    return (
      <AuthCardLayout
        eyebrow="SESSION CHECK"
        title="Checking Authentication"
        description="Please wait while we check your current session."
      >
        <div
          role="status"
          aria-live="polite"
          className="flex items-center justify-center gap-gutter-sm rounded-md bg-surface-container-low border border-outline-variant p-gutter-lg text-on-surface-variant"
        >
          <Loader2
            className="w-5 h-5 animate-spin text-accent shrink-0"
            aria-hidden="true"
          />
          <span className="font-label text-label-lg">
            Verifying active session...
          </span>
        </div>
      </AuthCardLayout>
    )
  }

  // Never interfere with an active password-recovery flow
  if (isRecoveryMode) {
    return <>{children ?? <Outlet />}</>
  }

  if (session && user) {
    if (!profile || !role) {
      return (
        <AuthCardLayout
          eyebrow="PROFILE ERROR"
          title="Unable to Load Account Role"
          description="Your session is active, but your profile role could not be retrieved from the database."
        >
          <StatusBanner
            tone="error"
            description={
              profileError ??
              authError ??
              'User profile is missing or invalid in public.profiles.'
            }
          />
          <div className="flex flex-col sm:flex-row gap-gutter-sm">
            <Button
              variant="primary"
              size="md"
              fullWidth
              leftIcon={<RefreshCw className="w-4 h-4" />}
              onClick={() => {
                void refreshProfile()
              }}
            >
              Retry Profile Load
            </Button>
            <Button
              variant="secondary"
              size="md"
              fullWidth
              leftIcon={<LogOut className="w-4 h-4" />}
              onClick={() => {
                void signOut()
              }}
            >
              Sign Out
            </Button>
          </div>
        </AuthCardLayout>
      )
    }

    const fromState = (location.state as { from?: unknown } | null)?.from
    const targetPath = resolveSafePostLoginPath(fromState, role)
    return <Navigate to={targetPath} replace />
  }

  return <>{children ?? <Outlet />}</>
}
