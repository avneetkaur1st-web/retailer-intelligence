import { Check, Loader2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { AuthCardLayout } from '../components/auth/AuthCardLayout.tsx'
import { PasswordField } from '../components/auth/AuthFields.tsx'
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

const LINK_HELP_PANEL = {
  title: 'Each link works once',
  text: 'Ask for a new link, then open it in this browser soon after it arrives.',
} as const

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
        title="Password reset is unavailable"
        sidePanel={LINK_HELP_PANEL}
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
          Back to home page
        </Link>
      </AuthCardLayout>
    )
  }

  if (urlError && !isCompleted) {
    return (
      <AuthCardLayout
        title="This reset link does not work"
        description="It may be old, or already used. Ask for a new one."
        sidePanel={LINK_HELP_PANEL}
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
            Send a new link
          </Link>
          <Link
            to="/auth?mode=login"
            className={getButtonClasses({
              variant: 'secondary',
              size: 'md',
              fullWidth: true,
            })}
          >
            Back to log in
          </Link>
        </div>
      </AuthCardLayout>
    )
  }

  if (!isCompleted && (!isSessionInitialized || isLoading)) {
    return (
      <AuthCardLayout
        title="Checking your link"
        description="This takes a moment."
        sidePanel={LINK_HELP_PANEL}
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
            Loading recovery session…
          </span>
        </div>
      </AuthCardLayout>
    )
  }

  if (!isCompleted && (!session || !user)) {
    return (
      <AuthCardLayout
        title="Your reset link has ended"
        description="Open the link from your email, or ask for a new one."
        sidePanel={LINK_HELP_PANEL}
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
            Send a new link
          </Link>
          <Link
            to="/auth?mode=login"
            className={getButtonClasses({
              variant: 'secondary',
              size: 'md',
              fullWidth: true,
            })}
          >
            Back to log in
          </Link>
        </div>
      </AuthCardLayout>
    )
  }

  const handleSignOutTo = async (
    targetPath: '/auth?mode=forgot' | '/auth?mode=login',
  ) => {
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
      navigate(targetPath, { replace: true })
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
        title="You need a reset link"
        description="You are already logged in. To change your password, log out and ask for a reset link by email."
        sidePanel={LINK_HELP_PANEL}
        footer={
          <p className="font-body text-body-md text-on-surface-variant break-words">
            Signed in as {user?.email ?? 'authenticated user'}
          </p>
        }
      >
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
            Back to my workspace
          </Link>
          <Button
            type="button"
            variant="secondary"
            size="md"
            fullWidth
            isLoading={isSigningOut}
            loadingText="Signing out…"
            onClick={() => {
              void handleSignOutTo('/auth?mode=forgot')
            }}
          >
            Log out and reset password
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
          setFormError(mapSupabaseAuthError(error, 'recovery'))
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
        setFormError(mapSupabaseAuthError(err, 'recovery'))
      }
    } finally {
      isSubmittingRef.current = false
      if (isMountedRef.current) {
        setIsSubmitting(false)
      }
    }
  }

  const isPasswordReady =
    validateResetPasswordInputs({ password, confirmPassword }) === null

  if (isCompleted) {
    return (
      <AuthCardLayout
        title="Your password is updated"
        description={profileError ?? 'Use it the next time you log in.'}
        sidePanel={{
          title: 'All done',
          text: 'Your new password is saved.',
          isDone: true,
        }}
      >
        <Link
          to={role ? getRoleHomePath(role) : '/auth?mode=login'}
          className={getButtonClasses({
            variant: 'primary',
            size: 'lg',
            fullWidth: true,
          })}
        >
          {role ? 'Open my workspace' : 'Go to log in'}
        </Link>
      </AuthCardLayout>
    )
  }

  return (
    <AuthCardLayout
      title="Set a new password"
      description="Your reset link worked. Choose something only you know."
      sidePanel={{
        title: 'Your link is confirmed',
        text: 'Save your new password and we will open your workspace.',
        isDone: true,
      }}
      footer={
        <div className="flex flex-col items-center gap-gutter-md text-center font-body">
          <button
            type="button"
            disabled={isSigningOut || isSubmitting}
            onClick={() => {
              void handleSignOutTo('/auth?mode=login')
            }}
            className="text-body-lg font-semibold text-accent hover:underline underline-offset-4 rounded-sm cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
          >
            {isSigningOut ? 'Signing out…' : 'Sign out and return to log in'}
          </button>
          <p className="max-w-full text-body-md text-on-surface-variant break-words">
            Signed in as {user?.email ?? 'verified user'}
          </p>
        </div>
      }
    >
      {formError ?? signOutError ? (
        <StatusBanner tone="error" description={formError ?? signOutError ?? ''} />
      ) : null}

      <form
        onSubmit={(e) => {
          void handleSubmit(e)
        }}
        noValidate
        className="flex flex-col gap-gutter-lg"
      >
        <PasswordField
          label="New password"
          required
          minLength={8}
          autoComplete="new-password"
          value={password}
          onValueChange={setPassword}
          isVisible={showPassword}
          onToggleVisible={() => setShowPassword((prev) => !prev)}
          disabled={isSubmitting}
        />
        <PasswordField
          label="Type it again"
          toggleName="confirm password"
          required
          minLength={8}
          autoComplete="new-password"
          value={confirmPassword}
          onValueChange={setConfirmPassword}
          isVisible={showConfirmPassword}
          onToggleVisible={() => setShowConfirmPassword((prev) => !prev)}
          disabled={isSubmitting}
        />
        <p
          className={`flex items-center gap-gutter-sm font-body text-body-lg ${
            isPasswordReady ? 'text-success' : 'text-on-surface-variant'
          }`}
        >
          {isPasswordReady ? (
            <Check className="w-5 h-5 shrink-0" aria-hidden="true" />
          ) : null}
          {isPasswordReady
            ? 'At least 8 characters, and both match'
            : 'Use at least 8 characters, the same in both'}
        </p>
        <Button
          type="submit"
          variant="primary"
          size="lg"
          fullWidth
          className="min-h-14! text-[17px]!"
          isLoading={isSubmitting}
          loadingText="Updating password…"
        >
          Update password
        </Button>
      </form>
    </AuthCardLayout>
  )
}
