import { useEffect, useRef, useState } from 'react'
import { Link, Navigate, useLocation, useSearchParams } from 'react-router-dom'
import { AuthCardLayout } from '../components/auth/AuthCardLayout.tsx'
import { PasswordField, TextField } from '../components/auth/AuthFields.tsx'
import { RoleSelector } from '../components/auth/RoleSelector.tsx'
import { Button } from '../components/ui/Button.tsx'
import { StatusBanner } from '../components/ui/StatusBanner.tsx'
import { useAuth } from '../hooks/useAuth.ts'
import { supabase } from '../lib/supabase.ts'
import type { AuthPageMode, UserRole } from '../types/auth.ts'
import {
  buildAuthRedirectUrl,
  isEmailNotConfirmedError,
  isValidEmail,
  mapSupabaseAuthError,
  resolveSafePostLoginPath,
  validateLoginInputs,
  validateSignupInputs,
} from '../utils/authValidation.ts'

type AuthTabMode = 'login' | 'signup'

const AUTH_TAB_OPTIONS: readonly { value: AuthTabMode; label: string }[] = [
  { value: 'login', label: 'Log in' },
  { value: 'signup', label: 'Sign up' },
]

const FOOTER_ACTION_CLASSES =
  'font-semibold text-accent hover:underline underline-offset-4 rounded-sm cursor-pointer'

function parseAuthMode(rawMode: string | null): AuthPageMode {
  if (rawMode === 'signup') return 'signup'
  if (rawMode === 'forgot') return 'forgot'
  return 'login'
}

export function AuthPage() {
  const location = useLocation()
  const [searchParams, setSearchParams] = useSearchParams()
  const mode = parseAuthMode(searchParams.get('mode'))

  const {
    isConfigured,
    configError,
    isLoading,
    session,
    profile,
    role: authenticatedRole,
    isRecoveryMode,
  } = useAuth()

  const [fullName, setFullName] = useState('')
  const [selectedRole, setSelectedRole] = useState<UserRole | null>('retailer')
  const [organizationName, setOrganizationName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [showConfirmPassword, setShowConfirmPassword] = useState(false)

  const [isSubmitting, setIsSubmitting] = useState(false)
  const isSubmittingRef = useRef(false)
  const isMountedRef = useRef(true)
  const [formError, setFormError] = useState<string | null>(null)
  const [roleError, setRoleError] = useState<string | null>(null)
  const [infoMessage, setInfoMessage] = useState<string | null>(null)

  const [pendingVerificationEmail, setPendingVerificationEmail] = useState<
    string | null
  >(null)
  const [unconfirmedLoginEmail, setUnconfirmedLoginEmail] = useState<
    string | null
  >(null)
  const [resendCooldown, setResendCooldown] = useState(0)
  const [forgotCooldown, setForgotCooldown] = useState(0)
  const [isResending, setIsResending] = useState(false)
  const isResendingRef = useRef(false)

  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
    }
  }, [])

  useEffect(() => {
    if (resendCooldown <= 0) return
    const timerId = window.setInterval(() => {
      setResendCooldown((prev) => (prev <= 1 ? 0 : prev - 1))
    }, 1000)
    return () => window.clearInterval(timerId)
  }, [resendCooldown])

  useEffect(() => {
    if (forgotCooldown <= 0) return
    const timerId = window.setInterval(() => {
      setForgotCooldown((prev) => (prev <= 1 ? 0 : prev - 1))
    }, 1000)
    return () => window.clearInterval(timerId)
  }, [forgotCooldown])

  // If a recovery flow is active, direct the user cleanly to Reset Password
  if (isRecoveryMode) {
    return <Navigate to="/auth/reset-password" replace />
  }

  // Never redirect until both session and public.profiles role have resolved
  if (!isLoading && session && profile && authenticatedRole) {
    const fromState = (location.state as { from?: unknown } | null)?.from
    const safeTarget = resolveSafePostLoginPath(fromState, authenticatedRole)
    return <Navigate to={safeTarget} replace />
  }

  const switchMode = (nextMode: AuthPageMode) => {
    setFormError(null)
    setRoleError(null)
    setInfoMessage(null)
    setPendingVerificationEmail(null)
    setUnconfirmedLoginEmail(null)
    setPassword('')
    setConfirmPassword('')
    setShowPassword(false)
    setShowConfirmPassword(false)
    setSearchParams(
      { mode: nextMode },
      { replace: true, state: location.state },
    )
  }

  const handleResendConfirmation = async (targetEmail: string) => {
    const client = supabase
    if (!client || isResendingRef.current || resendCooldown > 0) {
      return
    }

    isResendingRef.current = true
    setIsResending(true)
    setFormError(null)
    setInfoMessage(null)

    try {
      const { error } = await client.auth.resend({
        type: 'signup',
        email: targetEmail.trim(),
        options: {
          emailRedirectTo: buildAuthRedirectUrl('/auth/callback'),
        },
      })

      if (!isMountedRef.current) return

      if (error) {
        setFormError(mapSupabaseAuthError(error, 'callback'))
      } else {
        setInfoMessage(
          `If ${targetEmail.trim()} is awaiting confirmation, a fresh verification email has been sent.`,
        )
        setResendCooldown(60)
      }
    } catch (err: unknown) {
      if (isMountedRef.current) {
        setFormError(mapSupabaseAuthError(err, 'callback'))
      }
    } finally {
      isResendingRef.current = false
      if (isMountedRef.current) {
        setIsResending(false)
      }
    }
  }

  const handleLoginSubmit = async (
    event: React.FormEvent<HTMLFormElement>,
  ) => {
    event.preventDefault()
    if (isSubmittingRef.current) return

    const validationError = validateLoginInputs({ email, password })
    if (validationError) {
      setFormError(validationError)
      return
    }

    const client = supabase
    if (!client) {
      setFormError(
        configError ?? 'Authentication service is not configured.',
      )
      return
    }

    isSubmittingRef.current = true
    setIsSubmitting(true)
    setFormError(null)
    setInfoMessage(null)
    setUnconfirmedLoginEmail(null)

    const trimmedEmail = email.trim()

    try {
      const { error } = await client.auth.signInWithPassword({
        email: trimmedEmail,
        password,
      })

      if (!isMountedRef.current) return

      if (error) {
        setFormError(mapSupabaseAuthError(error, 'login'))
        if (isEmailNotConfirmedError(error)) {
          setUnconfirmedLoginEmail(trimmedEmail)
        }
        return
      }

      setInfoMessage('Signed in. Loading your workspace profile…')
    } catch (err: unknown) {
      if (isMountedRef.current) {
        setFormError(mapSupabaseAuthError(err, 'login'))
      }
    } finally {
      isSubmittingRef.current = false
      if (isMountedRef.current) {
        setIsSubmitting(false)
      }
    }
  }

  const handleSignupSubmit = async (
    event: React.FormEvent<HTMLFormElement>,
  ) => {
    event.preventDefault()
    if (isSubmittingRef.current) return

    setFormError(null)
    setRoleError(null)
    setInfoMessage(null)

    if (selectedRole !== 'retailer' && selectedRole !== 'investor') {
      setRoleError(
        'Select whether you are registering as a Retailer or an Investor.',
      )
      return
    }

    const validationError = validateSignupInputs({
      fullName,
      email,
      password,
      confirmPassword,
      role: selectedRole,
      organizationName,
    })
    if (validationError) {
      setFormError(validationError)
      return
    }

    const client = supabase
    if (!client) {
      setFormError(
        configError ?? 'Authentication service is not configured.',
      )
      return
    }

    isSubmittingRef.current = true
    setIsSubmitting(true)

    const trimmedEmail = email.trim()
    const trimmedName = fullName.trim()
    const trimmedOrg = organizationName.trim()

    try {
      const { data, error } = await client.auth.signUp({
        email: trimmedEmail,
        password,
        options: {
          data: {
            role: selectedRole,
            full_name: trimmedName,
            organization_name: trimmedOrg,
          },
          emailRedirectTo: buildAuthRedirectUrl('/auth/callback'),
        },
      })

      if (!isMountedRef.current) return

      if (error) {
        setFormError(mapSupabaseAuthError(error, 'signup'))
        return
      }

      // If Supabase requires email confirmation, session is null until verified
      if (!data.session) {
        setPendingVerificationEmail(trimmedEmail)
        setResendCooldown(60)
        setInfoMessage(
          `If ${trimmedEmail} is eligible for registration, a verification email has been sent. Open the link in your inbox to confirm your account.`,
        )
        return
      }

      setInfoMessage('Account created. Loading your workspace profile…')
    } catch (err: unknown) {
      if (isMountedRef.current) {
        setFormError(mapSupabaseAuthError(err, 'signup'))
      }
    } finally {
      isSubmittingRef.current = false
      if (isMountedRef.current) {
        setIsSubmitting(false)
      }
    }
  }

  const handleForgotSubmit = async (
    event: React.FormEvent<HTMLFormElement>,
  ) => {
    event.preventDefault()
    if (isSubmittingRef.current || forgotCooldown > 0) return

    const trimmedEmail = email.trim()
    if (!isValidEmail(trimmedEmail)) {
      setFormError('Enter a valid email address.')
      return
    }

    const client = supabase
    if (!client) {
      setFormError(
        configError ?? 'Authentication service is not configured.',
      )
      return
    }

    isSubmittingRef.current = true
    setIsSubmitting(true)
    setFormError(null)
    setInfoMessage(null)

    try {
      const { error } = await client.auth.resetPasswordForEmail(trimmedEmail, {
        redirectTo: buildAuthRedirectUrl('/auth/reset-password'),
      })

      if (!isMountedRef.current) return

      if (error) {
        setFormError(mapSupabaseAuthError(error, 'forgot'))
        return
      }

      // Non-enumerating confirmation message regardless of account existence
      setForgotCooldown(60)
      setInfoMessage(
        `If an account exists for ${trimmedEmail}, a password reset link has been sent. Check your inbox and spam folder.`,
      )
    } catch (err: unknown) {
      if (isMountedRef.current) {
        setFormError(mapSupabaseAuthError(err, 'forgot'))
      }
    } finally {
      isSubmittingRef.current = false
      if (isMountedRef.current) {
        setIsSubmitting(false)
      }
    }
  }

  const cardHeader = pendingVerificationEmail
    ? { title: 'Check your email' }
    : mode === 'signup'
      ? { title: 'Create an account' }
      : mode === 'forgot'
        ? {
            title: 'Reset your password',
            description: 'Enter your email and we will send you a link.',
          }
        : {
            title: 'Welcome back',
            description: 'Log in with the email you signed up with.',
          }

  const isFormDisabled = isSubmitting || !isConfigured

  return (
    <AuthCardLayout
      {...cardHeader}
      sidePanel={
        mode === 'forgot'
          ? {
              title: 'The link comes by email',
              text: 'Open it in this browser, then choose a new password. Check your spam folder if you cannot find it.',
            }
          : undefined
      }
      topSlot={
        mode !== 'forgot' && !pendingVerificationEmail ? (
          <div
            role="group"
            aria-label="Authentication mode"
            className="self-start grid w-full max-w-[250px] grid-cols-2 rounded-md bg-surface-container-highest p-1"
          >
            {AUTH_TAB_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                aria-pressed={mode === option.value}
                onClick={() => switchMode(option.value)}
                className={`h-11 rounded font-label text-[16px] font-semibold transition-colors duration-state-change ease-state-change cursor-pointer ${
                  mode === option.value ? 'bg-cream' : 'hover:bg-cream/40'
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>
        ) : undefined
      }
      footer={
        <div className="flex flex-col items-center gap-gutter-md text-center font-body text-body-lg">
          {mode === 'forgot' ? (
            <button
              type="button"
              onClick={() => switchMode('login')}
              className={FOOTER_ACTION_CLASSES}
            >
              Back to log in
            </button>
          ) : mode === 'login' ? (
            <p>
              New here?{' '}
              <button
                type="button"
                onClick={() => switchMode('signup')}
                className={FOOTER_ACTION_CLASSES}
              >
                Create an account
              </button>
            </p>
          ) : (
            <p>
              Already have an account?{' '}
              <button
                type="button"
                onClick={() => switchMode('login')}
                className={FOOTER_ACTION_CLASSES}
              >
                Log in instead
              </button>
            </p>
          )}
          <Link
            to="/"
            className="text-body-md text-on-surface-variant hover:underline underline-offset-4 rounded-sm"
          >
            Back to home page
          </Link>
        </div>
      }
    >
      {!isConfigured ? (
        <StatusBanner
          tone="error"
          description={
            configError ??
            'Supabase is not configured. Check .env.local and restart the dev server.'
          }
        />
      ) : null}

      {formError ? (
        <StatusBanner
          tone="error"
          description={formError}
          actions={
            unconfirmedLoginEmail ? (
              <Button
                variant="secondary"
                size="sm"
                isLoading={isResending}
                disabled={resendCooldown > 0 || !isConfigured}
                onClick={() => {
                  void handleResendConfirmation(unconfirmedLoginEmail)
                }}
              >
                {resendCooldown > 0
                  ? `Resend in ${resendCooldown}s`
                  : 'Send the email again'}
              </Button>
            ) : undefined
          }
        />
      ) : null}

      {infoMessage && !pendingVerificationEmail ? (
        <StatusBanner tone="success" announce description={infoMessage} />
      ) : null}

      {pendingVerificationEmail ? (
        <>
          <StatusBanner
            tone="info"
            announce
            description={
              infoMessage ??
              `Check ${pendingVerificationEmail} for your confirmation link.`
            }
          />
          <p className="font-body text-body-lg">
            Open the link in this browser. It confirms your account and opens your
            workspace.
          </p>
          <div className="flex flex-col gap-gutter-sm">
            <Button
              variant="primary"
              size="lg"
              fullWidth
              className="min-h-14! text-[17px]!"
              onClick={() => switchMode('login')}
            >
              Go to log in
            </Button>
            <Button
              variant="secondary"
              size="lg"
              fullWidth
              isLoading={isResending}
              loadingText="Sending…"
              disabled={resendCooldown > 0 || !isConfigured}
              onClick={() => {
                void handleResendConfirmation(pendingVerificationEmail)
              }}
            >
              {resendCooldown > 0
                ? `Send the email again (${resendCooldown}s)`
                : 'Send the email again'}
            </Button>
          </div>
        </>
      ) : mode === 'login' ? (
        <form
          key="login"
          onSubmit={(e) => {
            void handleLoginSubmit(e)
          }}
          noValidate
          className="flex flex-col gap-gutter-lg"
        >
          <TextField
            label="Email address"
            type="email"
            required
            autoComplete="email"
            value={email}
            onValueChange={setEmail}
            disabled={isFormDisabled}
            placeholder={
              selectedRole === 'investor' ? 'you@fund.in' : 'you@store.in'
            }
          />
          <PasswordField
            label="Password"
            required
            autoComplete="current-password"
            value={password}
            onValueChange={setPassword}
            isVisible={showPassword}
            onToggleVisible={() => setShowPassword((prev) => !prev)}
            disabled={isFormDisabled}
            placeholder="Enter your password"
          />
          <Button
            type="submit"
            variant="primary"
            size="lg"
            fullWidth
            className="min-h-14! text-[17px]!"
            isLoading={isSubmitting}
            loadingText="Logging in…"
            disabled={!isConfigured}
          >
            Log in
          </Button>
          <button
            type="button"
            onClick={() => switchMode('forgot')}
            className={`self-center text-body-lg ${FOOTER_ACTION_CLASSES}`}
          >
            Forgot password?
          </button>
        </form>
      ) : mode === 'signup' ? (
        <form
          key="signup"
          onSubmit={(e) => {
            void handleSignupSubmit(e)
          }}
          noValidate
          className="flex flex-col gap-gutter-lg"
        >
          <RoleSelector
            value={selectedRole}
            onChange={(nextRole) => {
              setSelectedRole(nextRole)
              setRoleError(null)
            }}
            disabled={isFormDisabled}
            error={roleError}
          />
          <TextField
            label="Full name"
            type="text"
            required
            maxLength={200}
            autoComplete="name"
            value={fullName}
            onValueChange={setFullName}
            disabled={isFormDisabled}
          />
          <TextField
            label={
              selectedRole === 'investor'
                ? 'Firm name (optional)'
                : 'Shop name (optional)'
            }
            type="text"
            maxLength={200}
            autoComplete="organization"
            value={organizationName}
            onValueChange={setOrganizationName}
            disabled={isFormDisabled}
          />
          <TextField
            label="Email address"
            type="email"
            required
            autoComplete="email"
            value={email}
            onValueChange={setEmail}
            disabled={isFormDisabled}
            placeholder={
              selectedRole === 'investor' ? 'you@fund.in' : 'you@store.in'
            }
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-gutter-md gap-y-gutter-lg">
            <PasswordField
              label="Password"
              required
              minLength={8}
              autoComplete="new-password"
              value={password}
              onValueChange={setPassword}
              isVisible={showPassword}
              onToggleVisible={() => setShowPassword((prev) => !prev)}
              disabled={isFormDisabled}
              placeholder="At least 8 characters"
            />
            <PasswordField
              label="Confirm password"
              toggleName="confirm password"
              required
              minLength={8}
              autoComplete="new-password"
              value={confirmPassword}
              onValueChange={setConfirmPassword}
              isVisible={showConfirmPassword}
              onToggleVisible={() => setShowConfirmPassword((prev) => !prev)}
              disabled={isFormDisabled}
              placeholder="Type it again"
            />
          </div>
          <Button
            type="submit"
            variant="primary"
            size="lg"
            fullWidth
            className="min-h-14! text-[17px]!"
            isLoading={isSubmitting}
            loadingText="Creating account…"
            disabled={!isConfigured}
          >
            Create account
          </Button>
        </form>
      ) : (
        <form
          key="forgot"
          onSubmit={(e) => {
            void handleForgotSubmit(e)
          }}
          noValidate
          className="flex flex-col gap-gutter-lg"
        >
          <TextField
            label="Email address"
            type="email"
            required
            autoComplete="email"
            value={email}
            onValueChange={setEmail}
            disabled={isFormDisabled}
            placeholder={
              selectedRole === 'investor' ? 'you@fund.in' : 'you@store.in'
            }
          />
          <Button
            type="submit"
            variant="primary"
            size="lg"
            fullWidth
            className="min-h-14! text-[17px]!"
            isLoading={isSubmitting}
            loadingText="Sending reset link…"
            disabled={!isConfigured || forgotCooldown > 0}
          >
            {forgotCooldown > 0
              ? `Send reset link (${forgotCooldown}s)`
              : 'Send reset link'}
          </Button>
        </form>
      )}
    </AuthCardLayout>
  )
}
