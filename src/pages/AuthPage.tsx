import { CheckCircle2, Eye, EyeOff, Lock, Mail, RefreshCw } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { Link, Navigate, useLocation, useSearchParams } from 'react-router-dom'
import { AuthCardLayout } from '../components/auth/AuthCardLayout.tsx'
import { RoleSelector } from '../components/auth/RoleSelector.tsx'
import { Badge } from '../components/ui/Badge.tsx'
import { Button } from '../components/ui/Button.tsx'
import {
  SegmentedToggle,
  type SegmentedOption,
} from '../components/ui/SegmentedToggle.tsx'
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

const AUTH_TAB_OPTIONS: readonly SegmentedOption<AuthTabMode>[] = [
  { value: 'login', label: 'Log In' },
  { value: 'signup', label: 'Sign Up' },
]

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

  const fullNameId = useId()
  const orgNameId = useId()
  const emailId = useId()
  const passwordId = useId()
  const confirmPasswordId = useId()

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
        setFormError(mapSupabaseAuthError(error))
      } else {
        setInfoMessage(
          `If ${targetEmail.trim()} is awaiting confirmation, a fresh verification email has been sent.`,
        )
        setResendCooldown(60)
      }
    } catch (err: unknown) {
      if (isMountedRef.current) {
        setFormError(mapSupabaseAuthError(err))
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
        setFormError(mapSupabaseAuthError(error))
        if (isEmailNotConfirmedError(error)) {
          setUnconfirmedLoginEmail(trimmedEmail)
        }
        return
      }

      setInfoMessage('Signed in. Loading your workspace profile...')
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
        setFormError(mapSupabaseAuthError(error))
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

      setInfoMessage('Account created. Loading your workspace profile...')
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
        setFormError(mapSupabaseAuthError(error))
        return
      }

      // Non-enumerating confirmation message regardless of account existence
      setForgotCooldown(60)
      setInfoMessage(
        `If an account exists for ${trimmedEmail}, a password reset link has been sent. Check your inbox and spam folder.`,
      )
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

  const cardHeaderMeta =
    mode === 'signup'
      ? {
          eyebrow: 'CREATE ACCOUNT',
          title: 'Get Started with Retailer Intelligence',
          description:
            'Sign up with email and password as a Retailer or Investor.',
        }
      : mode === 'forgot'
        ? {
            eyebrow: 'PASSWORD RECOVERY',
            title: 'Reset Your Password',
            description:
              'Enter your account email to receive a secure password recovery link.',
          }
        : {
            eyebrow: 'EMAIL AUTHENTICATION',
            title: 'Sign In to Your Workspace',
            description:
              'Access your Retailer or Investor account using your verified email.',
        }

  const inputClasses =
    'w-full h-10 rounded bg-surface-container-low border border-outline-variant px-gutter-md text-body-md text-on-surface placeholder:text-on-surface-variant focus:outline-none focus:border-accent focus:ring-1 focus:ring-accent transition-colors duration-state-change ease-state-change disabled:opacity-50 disabled:cursor-not-allowed'

  return (
    <AuthCardLayout
      eyebrow={cardHeaderMeta.eyebrow}
      title={cardHeaderMeta.title}
      description={cardHeaderMeta.description}
      badge={<Badge variant="neutral">Email Auth</Badge>}
      footer={
        <div className="flex flex-wrap items-center justify-between gap-gutter-sm font-label text-label-sm text-on-surface-variant">
          {mode === 'forgot' ? (
            <button
              type="button"
              onClick={() => switchMode('login')}
              className="text-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded cursor-pointer"
            >
              ← Back to Sign In
            </button>
          ) : mode === 'login' ? (
            <>
              <span>New to Retailer Intelligence?</span>
              <button
                type="button"
                onClick={() => switchMode('signup')}
                className="text-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded cursor-pointer"
              >
                Create an account
              </button>
            </>
          ) : (
            <>
              <span>Already have an account?</span>
              <button
                type="button"
                onClick={() => switchMode('login')}
                className="text-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded cursor-pointer"
              >
                Sign in instead
              </button>
            </>
          )}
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

      {mode !== 'forgot' && !pendingVerificationEmail ? (
        <div className="flex justify-center">
          <SegmentedToggle<AuthTabMode>
            ariaLabel="Authentication mode"
            options={AUTH_TAB_OPTIONS}
            value={mode}
            onChange={(nextTab) => switchMode(nextTab)}
            className="w-full grid grid-cols-2"
          />
        </div>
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
                leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
                isLoading={isResending}
                disabled={resendCooldown > 0 || !isConfigured}
                onClick={() => {
                  void handleResendConfirmation(unconfirmedLoginEmail)
                }}
              >
                {resendCooldown > 0
                  ? `Resend in ${resendCooldown}s`
                  : 'Resend Verification'}
              </Button>
            ) : undefined
          }
        />
      ) : null}

      {infoMessage && !pendingVerificationEmail ? (
        <StatusBanner tone="success" announce description={infoMessage} />
      ) : null}

      {/* Email Confirmation Pending Panel */}
      {pendingVerificationEmail ? (
        <div className="flex flex-col gap-gutter-md">
          <StatusBanner
            tone="info"
            announce
            icon={<Mail className="w-4 h-4 text-accent" />}
            title="Verify Your Email Address"
            description={
              infoMessage ??
              `Check ${pendingVerificationEmail} for your confirmation link.`
            }
          />

          <div className="rounded-md bg-surface-container-low border border-outline-variant p-gutter-md flex flex-col gap-gutter-xs">
            <p className="font-label text-label-sm text-on-surface flex items-center gap-gutter-xs">
              <CheckCircle2
                className="w-4 h-4 text-accent shrink-0"
                aria-hidden="true"
              />
              <span>Next steps</span>
            </p>
            <p className="font-body text-body-md text-on-surface-variant">
              Open the confirmation link from your email in this browser to activate your session and open your workspace.
            </p>
          </div>

          <div className="flex flex-col gap-gutter-sm">
            <Button
              variant="secondary"
              size="md"
              fullWidth
              leftIcon={<RefreshCw className="w-4 h-4" />}
              isLoading={isResending}
              loadingText="Sending verification..."
              disabled={resendCooldown > 0 || !isConfigured}
              onClick={() => {
                void handleResendConfirmation(pendingVerificationEmail)
              }}
            >
              {resendCooldown > 0
                ? `Resend Confirmation Email (${resendCooldown}s)`
                : 'Resend Confirmation Email'}
            </Button>

            <Button
              variant="primary"
              size="md"
              fullWidth
              onClick={() => switchMode('login')}
            >
              Go to Sign In
            </Button>
          </div>
        </div>
      ) : mode === 'login' ? (
        <form
          onSubmit={(e) => {
            void handleLoginSubmit(e)
          }}
          noValidate
          className="flex flex-col gap-gutter-md"
        >
          <div className="flex flex-col gap-gutter-xs">
            <label
              htmlFor={emailId}
              className="font-label text-label-sm text-on-surface"
            >
              Email Address
            </label>
            <input
              id={emailId}
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              disabled={isSubmitting || !isConfigured}
              placeholder="you@store.in"
              className={inputClasses}
            />
          </div>

          <div className="flex flex-col gap-gutter-xs">
            <div className="flex items-center justify-between gap-gutter-sm">
              <label
                htmlFor={passwordId}
                className="font-label text-label-sm text-on-surface"
              >
                Password
              </label>
              <button
                type="button"
                onClick={() => switchMode('forgot')}
                className="font-label text-label-sm text-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded cursor-pointer"
              >
                Forgot password?
              </button>
            </div>
            <div className="relative">
              <input
                id={passwordId}
                type={showPassword ? 'text' : 'password'}
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={isSubmitting || !isConfigured}
                placeholder="Enter your password"
                className={`${inputClasses} pr-10`}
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

          <Button
            type="submit"
            variant="primary"
            size="md"
            fullWidth
            isLoading={isSubmitting}
            loadingText="Signing in..."
            disabled={!isConfigured}
            leftIcon={<Lock className="w-4 h-4" />}
          >
            Sign In
          </Button>
        </form>
      ) : mode === 'signup' ? (
        <form
          onSubmit={(e) => {
            void handleSignupSubmit(e)
          }}
          noValidate
          className="flex flex-col gap-gutter-md"
        >
          <div className="flex flex-col gap-gutter-xs">
            <label
              htmlFor={fullNameId}
              className="font-label text-label-sm text-on-surface"
            >
              Full Name
            </label>
            <input
              id={fullNameId}
              type="text"
              required
              maxLength={200}
              autoComplete="name"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              disabled={isSubmitting || !isConfigured}
              placeholder="e.g., Rajesh Kulkarni"
              className={inputClasses}
            />
          </div>

          <RoleSelector
            value={selectedRole}
            onChange={(nextRole) => {
              setSelectedRole(nextRole)
              setRoleError(null)
            }}
            disabled={isSubmitting || !isConfigured}
            error={roleError}
          />

          <div className="flex flex-col gap-gutter-xs">
            <label
              htmlFor={orgNameId}
              className="font-label text-label-sm text-on-surface"
            >
              {selectedRole === 'investor'
                ? 'Firm / Organization Name (Optional)'
                : 'Store / Business Name (Optional)'}
            </label>
            <input
              id={orgNameId}
              type="text"
              maxLength={200}
              autoComplete="organization"
              value={organizationName}
              onChange={(e) => setOrganizationName(e.target.value)}
              disabled={isSubmitting || !isConfigured}
              placeholder={
                selectedRole === 'investor'
                  ? 'e.g., Bharat Kirana Ventures'
                  : 'e.g., Shree Ganesh Supermart'
              }
              className={inputClasses}
            />
          </div>

          <div className="flex flex-col gap-gutter-xs">
            <label
              htmlFor={emailId}
              className="font-label text-label-sm text-on-surface"
            >
              Email Address
            </label>
            <input
              id={emailId}
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              disabled={isSubmitting || !isConfigured}
              placeholder="you@store.in"
              className={inputClasses}
            />
          </div>

          <div className="flex flex-col gap-gutter-xs">
            <label
              htmlFor={passwordId}
              className="font-label text-label-sm text-on-surface"
            >
              Password (minimum 8 characters)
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
                disabled={isSubmitting || !isConfigured}
                placeholder="At least 8 characters"
                className={`${inputClasses} pr-10`}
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
              Confirm Password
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
                disabled={isSubmitting || !isConfigured}
                placeholder="Re-enter your password"
                className={`${inputClasses} pr-10`}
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
            loadingText="Creating account..."
            disabled={!isConfigured}
          >
            Create Account
          </Button>
        </form>
      ) : (
        <form
          onSubmit={(e) => {
            void handleForgotSubmit(e)
          }}
          noValidate
          className="flex flex-col gap-gutter-md"
        >
          <div className="flex flex-col gap-gutter-xs">
            <label
              htmlFor={emailId}
              className="font-label text-label-sm text-on-surface"
            >
              Account Email Address
            </label>
            <input
              id={emailId}
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              disabled={isSubmitting || !isConfigured}
              placeholder="you@store.in"
              className={inputClasses}
            />
          </div>

          <Button
            type="submit"
            variant="primary"
            size="md"
            fullWidth
            isLoading={isSubmitting}
            loadingText="Sending reset link..."
            disabled={!isConfigured || forgotCooldown > 0}
            leftIcon={<Mail className="w-4 h-4" />}
          >
            {forgotCooldown > 0
              ? `Send Reset Link (${forgotCooldown}s)`
              : 'Send Reset Link'}
          </Button>
        </form>
      )}

      <p className="font-label text-label-sm text-on-surface-variant text-center">
        <Link
          to="/"
          className="hover:text-on-surface transition-colors duration-state-change ease-state-change"
        >
          Return to Retailer Intelligence overview
        </Link>
      </p>
    </AuthCardLayout>
  )
}
