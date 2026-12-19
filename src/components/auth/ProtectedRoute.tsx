import { Loader2, LogOut, RefreshCw } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link, Navigate, Outlet, useLocation } from 'react-router-dom'
import { useAuth } from '../../hooks/useAuth.ts'
import type { UserRole } from '../../types/auth.ts'
import { getRoleHomePath } from '../../utils/authValidation.ts'
import { Button } from '../ui/Button.tsx'
import { StatusBanner } from '../ui/StatusBanner.tsx'
import { getButtonClasses } from '../ui/buttonStyles.ts'
import { AuthCardLayout } from './AuthCardLayout.tsx'

export interface ProtectedRouteProps {
  allowedRoles: readonly UserRole[]
  children?: ReactNode
}

export function ProtectedRoute({
  allowedRoles,
  children,
}: ProtectedRouteProps) {
  const location = useLocation()
  const {
    isConfigured,
    configError,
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

  if (!isConfigured) {
    return (
      <AuthCardLayout
        eyebrow="CONFIGURATION REQUIRED"
        title="Authentication Unavailable"
        description="Supabase environment variables must be configured before protected workspaces can open."
      >
        <StatusBanner
          tone="error"
          description={
            configError ??
            'Missing Supabase configuration. Check .env.local and restart the dev server.'
          }
        />
        <Link
          to="/"
          className={getButtonClasses({
            variant: 'secondary',
            size: 'md',
            fullWidth: true,
          })}
        >
          Return to Landing Page
        </Link>
      </AuthCardLayout>
    )
  }

  if (isLoading) {
    return (
      <AuthCardLayout
        eyebrow="SESSION CHECK"
        title="Verifying Account Access"
        description="Checking your authentication session and workspace role."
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
            Loading workspace profile...
          </span>
        </div>
      </AuthCardLayout>
    )
  }

  if (!session || !user) {
    const requestedPath = `${location.pathname}${location.search}${location.hash}`
    return (
      <Navigate
        to="/auth?mode=login"
        state={{ from: requestedPath }}
        replace
      />
    )
  }

  if (isRecoveryMode) {
    return <Navigate to="/auth/reset-password" replace />
  }

  if (!profile || !role) {
    return (
      <AuthCardLayout
        eyebrow="PROFILE ERROR"
        title="Unable to Load Account Role"
        description="Your session is active, but your database profile could not be verified."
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

  if (!allowedRoles.includes(role)) {
    return <Navigate to={getRoleHomePath(role)} replace />
  }

  return <>{children ?? <Outlet />}</>
}
