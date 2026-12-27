import { Loader2, LogOut, RefreshCw } from 'lucide-react'
import { Link, Navigate, useLocation } from 'react-router-dom'
import { AuthCardLayout } from '../components/auth/AuthCardLayout.tsx'
import { Button } from '../components/ui/Button.tsx'
import { StatusBanner } from '../components/ui/StatusBanner.tsx'
import { getButtonClasses } from '../components/ui/buttonStyles.ts'
import { useAuth } from '../hooks/useAuth.ts'
import {
  getRoleHomePath,
  parseAuthUrlError,
  parseAuthUrlMessage,
} from '../utils/authValidation.ts'

export function AuthCallbackPage() {
  const location = useLocation()
  const {
    isConfigured,
    configError,
    isLoading,
    isSessionInitialized,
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

  const urlError = parseAuthUrlError(location.search, location.hash)
  const urlMessage = parseAuthUrlMessage(location.search, location.hash)

  if (!isConfigured) {
    return (
      <AuthCardLayout
        eyebrow="Configuration required"
        title="Email Verification Unavailable"
        description="Supabase environment variables are not configured."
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
          Back to Home
        </Link>
      </AuthCardLayout>
    )
  }

  if (urlError) {
    return (
      <AuthCardLayout
        eyebrow="Verification failed"
        title="Confirmation Link Invalid or Expired"
        description="We could not confirm your email address with this link."
      >
        <StatusBanner
          tone="error"
          description={
            urlError.description ??
            'This confirmation link has expired or has already been used. Request a fresh verification email from Sign In.'
          }
        />
        <div className="flex flex-col sm:flex-row gap-gutter-sm">
          <Link
            to="/auth?mode=login"
            className={getButtonClasses({
              variant: 'primary',
              size: 'md',
              fullWidth: true,
            })}
          >
            Back to Sign In
          </Link>
          <Link
            to="/auth?mode=signup"
            className={getButtonClasses({
              variant: 'secondary',
              size: 'md',
              fullWidth: true,
            })}
          >
            Create Account
          </Link>
        </div>
      </AuthCardLayout>
    )
  }

  // Wait for automatic PKCE detection / session hydration and profile loading
  if (!isSessionInitialized || isLoading) {
    return (
      <AuthCardLayout
        title="Confirming your email"
        description="We are checking your link and opening your workspace."
        sidePanel={{
          title: 'Almost there',
          text: 'Keep this page open. It moves on by itself.',
        }}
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
            Verifying email and loading profile…
          </span>
        </div>
      </AuthCardLayout>
    )
  }

  if (isRecoveryMode) {
    return <Navigate to="/auth/reset-password" replace />
  }

  if (!session || !user) {
    if (urlMessage) {
      return (
        <AuthCardLayout
          eyebrow="Confirmation step recorded"
          title="Email Confirmation Step Accepted"
          description="Your confirmation link was accepted. Follow the remaining instruction below to complete the change."
        >
          <StatusBanner tone="info" description={urlMessage} />
          <div className="flex flex-col sm:flex-row gap-gutter-sm">
            <Link
              to="/auth?mode=login"
              className={getButtonClasses({
                variant: 'primary',
                size: 'md',
                fullWidth: true,
              })}
            >
              Go to Sign In
            </Link>
            <Link
              to="/"
              className={getButtonClasses({
                variant: 'secondary',
                size: 'md',
                fullWidth: true,
              })}
            >
              Back to Home
            </Link>
          </div>
        </AuthCardLayout>
      )
    }

    return (
      <AuthCardLayout
        eyebrow="Verification incomplete"
        title="Confirmation Link Invalid or Expired"
        description="No active session was created from this confirmation link."
      >
        <StatusBanner
          tone="error"
          description={
            authError ??
            'The verification link may have expired, already been used, or been opened in a different browser than the one used for signup.'
          }
        />
        <div className="flex flex-col sm:flex-row gap-gutter-sm">
          <Link
            to="/auth?mode=login"
            className={getButtonClasses({
              variant: 'primary',
              size: 'md',
              fullWidth: true,
            })}
          >
            Back to Sign In
          </Link>
          <Link
            to="/auth?mode=signup"
            className={getButtonClasses({
              variant: 'secondary',
              size: 'md',
              fullWidth: true,
            })}
          >
            Create Account
          </Link>
        </div>
      </AuthCardLayout>
    )
  }

  if (!profile || !role) {
    return (
      <AuthCardLayout
        eyebrow="Profile error"
        title="Unable to Load Account Role"
        description="Your email is confirmed, but we could not load your database profile."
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

  return <Navigate to={getRoleHomePath(role)} replace />
}
