import {
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  LogOut,
  ShieldAlert,
} from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { AuthCardLayout } from '../components/auth/AuthCardLayout.tsx'
import { Badge } from '../components/ui/Badge.tsx'
import { Button } from '../components/ui/Button.tsx'
import { StatusBanner } from '../components/ui/StatusBanner.tsx'
import { getButtonClasses } from '../components/ui/buttonStyles.ts'
import { useAuth } from '../hooks/useAuth.ts'
import { supabase } from '../lib/supabase.ts'
import {
  getRoleHomePath,
  mapSupabaseAuthError,
  parseAuthUrlError,
  validateResetPasswordInputs,
} from '../utils/authValidation.ts'

export function ResetPasswordPage() {
  const location = useLocation()
  const navigate = useNavigate()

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
    clearRecoveryMode,
    refreshProfile,
    signOut,
  } = useAuth()

  const passwordId = useId()
  const confirmPasswordId = useId()

  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [showConfirmPassword, setShowConfirmPassword] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [isSigningOut, setIsSigningOut] = useState(false)
  const [signOutError, setSignOutError] = useState<string | null>(null)
  const isSubmittingRef = useRef(false)
  const isSigningOutRef = useRef(false)
  const isMountedRef = useRef(true)
  const [formError, setFormError] = useState<string | null>(null)
  const [isCompleted, setIsCompleted] = useState(false)

  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
    }
  }, [])

  const urlError = parseAuthUrlError(location.search, location.hash)

  if (!isConfigured) {
    return (
      <AuthCardLayout
        eyebrow="CONFIGURATION REQUIRED"
        title="Password Reset Unavailable"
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

  if (urlError && !isCompleted) {
    return (
      <AuthCardLayout
        eyebrow="RECOVERY ERROR"
        title="Password Reset Link Invalid or Expired"
        description="Request a fresh password reset email to continue."
      >
        <StatusBanner
          tone="error"
          description={
            urlError.description ??
            'This password reset link is invalid or has expired.'
          }
        />
        <div className="flex flex-col sm:flex-row gap-gutter-sm">
          <Link
            to="/auth?mode=forgot"
            className={getButtonClasses({
              variant: 'primary',
              size: 'md',
              fullWidth: true,
            })}
          >
            Request New Reset Link
          </Link>
          <Link
            to="/auth?mode=login"
            className={getButtonClasses({
              variant: 'secondary',
              size: 'md',
              fullWidth: true,
            })}
          >
            Back to Sign In
          </Link>
        </div>
      </AuthCardLayout>
    )
  }

  if (!isCompleted && (!isSessionInitialized || isLoading)) {
    return (
      <AuthCardLayout
        eyebrow="PASSWORD RECOVERY"
        title="Verifying Recovery Link"
        description="Checking your recovery session before updating your password."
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
            Loading recovery session...
          </span>
        </div>
      </AuthCardLayout>
    )
  }

  if (!isCompleted && (!session || !user)) {
    return (
      <AuthCardLayout
        eyebrow="RECOVERY SESSION MISSING"
        title="Password Reset Session Expired"
        description="Open your password reset link from email or request a new one."
      >
        <StatusBanner
          tone="error"
          description={
            authError ??
            'No active recovery session was found. Password reset links expire after a single use or timeout.'
          }
        />
        <div className="flex flex-col sm:flex-row gap-gutter-sm">
          <Link
            to="/auth?mode=forgot"
            className={getButtonClasses({
              variant: 'primary',
              size: 'md',
              fullWidth: true,
            })}
          >
            Request New Reset Link
          </Link>
          <Link
            to="/auth?mode=login"
            className={getButtonClasses({
              variant: 'secondary',
              size: 'md',
              fullWidth: true,
            })}
          >
            Back to Sign In
          </Link>
        </div>
      </AuthCardLayout>
    )
  }

  const handleSignOutToReset = async () => {
    if (isSigningOutRef.current) return
    isSigningOutRef.current = true
    setIsSigningOut(true)
    setSignOutError(null)

    try {
      const { error } = await signOut()
      if (!isMountedRef.current) return
      if (error) {
        setSignOutError(mapSupabaseAuthError(error))
        return
      }
      navigate('/auth?mode=forgot', { replace: true })
    } catch (err: unknown) {
      if (isMountedRef.current) {
        setSignOutError(mapSupabaseAuthError(err))
      }
    } finally {
      isSigningOutRef.current = false
      if (isMountedRef.current) {
        setIsSigningOut(false)
      }
    }
  }

  // Only verified PASSWORD_RECOVERY sessions may render or submit password resets.
  // Ordinary authenticated sessions are blocked from bypassing the recovery flow.
  if (!isCompleted && !isRecoveryMode) {
    const workspacePath = role ? getRoleHomePath(role) : '/'

    return (
      <AuthCardLayout
        eyebrow="RECOVERY VERIFICATION REQUIRED"
        title="Password Recovery Link Required"
        description="Use a verified password-reset email link to set a new password."
        badge={<Badge variant="warning">Recovery Required</Badge>}
        footer={
          <div className="flex items-center justify-between gap-gutter-sm font-label text-label-sm text-on-surface-variant">
            <span>Signed in as {user?.email ?? 'authenticated user'}</span>
            <Link to={workspacePath} className="text-accent hover:underline">
              Workspace
            </Link>
          </div>
        }
      >
        <StatusBanner
          tone="warning"
          icon={<ShieldAlert className="w-4 h-4 text-warning" />}
          title="Active session is not a recovery session"
          description="For account security, ordinary signed-in sessions cannot change passwords directly on this page. Sign out and request a password reset link by email."
        />
        {signOutError ? (
          <StatusBanner tone="error" description={signOutError} />
        ) : null}
        <div className="flex flex-col gap-gutter-sm">
          <Link
            to={workspacePath}
            className={getButtonClasses({
              variant: 'primary',
              size: 'md',
              fullWidth: true,
            })}
          >
            Back to Workspace
          </Link>
          <Button
            type="button"
            variant="secondary"
            size="md"
            fullWidth
            isLoading={isSigningOut}
            loadingText="Signing out..."
            leftIcon={<LogOut className="w-4 h-4" />}
            onClick={() => {
              void handleSignOutToReset()
            }}
          >
            Sign Out to Reset Password
          </Button>
        </div>
      </AuthCardLayout>
    )
  }

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (isSubmittingRef.current) return

    if (!isRecoveryMode) {
      setFormError(
        'Password recovery verification is required before updating your password.',
      )
      return
    }

    const validationError = validateResetPasswordInputs({
      password,
      confirmPassword,
    })
    if (validationError) {
      setFormError(validationError)
      return
    }

    const client = supabase
    if (!client) {
      setFormError('Authentication service is not configured.')
      return
    }

    isSubmittingRef.current = true
    setIsSubmitting(true)
    setFormError(null)

    try {
      const { error } = await client.auth.updateUser({ password })
      if (error) {
        if (isMountedRef.current) {
          setFormError(mapSupabaseAuthError(error))
        }
        return
      }

      // Clear recovery mode ONLY after updateUser succeeds (even if navigated away)
      clearRecoveryMode()
      if (!isMountedRef.current) return

      setIsCompleted(true)

      const resolvedProfile = profile ?? (await refreshProfile())
      if (!isMountedRef.current) return

      const resolvedRole = resolvedProfile?.role ?? role
      if (resolvedRole) {
        navigate(getRoleHomePath(resolvedRole), { replace: true })
      }
    } catch (err: unknown) {
      if (isMountedRef.current) {
        setFormError(mapSupabaseAuthError(err))
      }
    } finally {
      isSubmittingRef.current = false
      if (isMountedRef.current) {
        setIsSubmitting(false)
      }
    }
  }

  const inputClasses =
    'w-full h-10 rounded bg-surface-container-low border border-outline-variant px-gutter-md pr-10 text-body-md text-on-surface placeholder:text-on-surface-variant focus:outline-none focus:border-accent focus:ring-1 focus:ring-accent transition-colors duration-state-change ease-state-change disabled:opacity-50 disabled:cursor-not-allowed'

  return (
    <AuthCardLayout
      eyebrow="PASSWORD RECOVERY"
      title="Set a New Password"
      description="Choose a strong new password for your Retailer Intelligence account."
      badge={<Badge variant="accent">Recovery Active</Badge>}
      footer={
        <div className="flex items-center justify-between gap-gutter-sm font-label text-label-sm text-on-surface-variant">
          <span>Signed in as {user?.email ?? 'verified user'}</span>
          <Link to="/auth?mode=login" className="text-accent hover:underline">
            Sign In
          </Link>
        </div>
      }
    >
      {formError ? <StatusBanner tone="error" description={formError} /> : null}

      {isCompleted ? (
        <div className="flex flex-col gap-gutter-md">
          <StatusBanner
            tone="success"
            announce
            icon={<CheckCircle2 className="w-4 h-4 text-success" />}
            title="Password Updated"
            description={
              profileError ??
              'Your password has been updated. Continue to your workspace.'
            }
          />
          {role ? (
            <Link
              to={getRoleHomePath(role)}
              className={getButtonClasses({
                variant: 'primary',
                size: 'md',
                fullWidth: true,
              })}
            >
              Continue to Workspace
            </Link>
          ) : (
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
          )}
        </div>
      ) : (
        <form
          onSubmit={(e) => {
            void handleSubmit(e)
          }}
          noValidate
          className="flex flex-col gap-gutter-md"
        >
          <div className="flex flex-col gap-gutter-xs">
            <label
              htmlFor={passwordId}
              className="font-label text-label-sm text-on-surface"
            >
              New Password (minimum 8 characters)
            </label>
            <div className="relative">
              <input
                id={passwordId}
                type={showPassword ? 'text' : 'password'}
                required
                minLength={8}
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={isSubmitting}
                placeholder="At least 8 characters"
                className={inputClasses}
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded text-on-surface-variant hover:text-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent cursor-pointer"
              >
                {showPassword ? (
                  <EyeOff className="w-4 h-4" aria-hidden="true" />
                ) : (
                  <Eye className="w-4 h-4" aria-hidden="true" />
                )}
              </button>
            </div>
          </div>

          <div className="flex flex-col gap-gutter-xs">
            <label
              htmlFor={confirmPasswordId}
              className="font-label text-label-sm text-on-surface"
            >
              Confirm New Password
            </label>
            <div className="relative">
              <input
                id={confirmPasswordId}
                type={showConfirmPassword ? 'text' : 'password'}
                required
                minLength={8}
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                disabled={isSubmitting}
                placeholder="Re-enter your new password"
                className={inputClasses}
              />
              <button
                type="button"
                onClick={() => setShowConfirmPassword((prev) => !prev)}
                aria-label={
                  showConfirmPassword
                    ? 'Hide confirm password'
                    : 'Show confirm password'
                }
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded text-on-surface-variant hover:text-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent cursor-pointer"
              >
                {showConfirmPassword ? (
                  <EyeOff className="w-4 h-4" aria-hidden="true" />
                ) : (
                  <Eye className="w-4 h-4" aria-hidden="true" />
                )}
              </button>
            </div>
          </div>

          <Button
            type="submit"
            variant="primary"
            size="md"
            fullWidth
            isLoading={isSubmitting}
            loadingText="Updating password..."
            leftIcon={<KeyRound className="w-4 h-4" />}
          >
            Update Password
          </Button>
        </form>
      )}
    </AuthCardLayout>
  )
}
