import type { AuthPageMode, UserRole } from '../types/auth.ts'

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

const RETAILER_ALLOWED_PATHS = new Set([
  '/business-setup',
  '/dashboard',
  '/pos',
  '/sales',
  '/copilot',
  '/inventory',
  '/production',
  '/staff',
  '/staff/attendance',
  '/staff/payroll',
  '/staff/expenses',
  '/staff/reports',
  '/operating-expenses',
  '/market/buyers',
  '/market/competitors',
  '/market/insights',
  '/schemes',
  '/approvals',
  '/profile',
])

const INVESTOR_ALLOWED_PATHS = new Set([
  '/marketplace',
  '/marketplace/interests',
  '/marketplace/profile',
])

export function getRoleHomePath(role: UserRole): '/dashboard' | '/marketplace' {
  return role === 'retailer' ? '/dashboard' : '/marketplace'
}

export function isPathAllowedForRole(
  pathname: string,
  role: UserRole,
): boolean {
  if (role === 'retailer') {
    return RETAILER_ALLOWED_PATHS.has(pathname)
  }
  return INVESTOR_ALLOWED_PATHS.has(pathname)
}

/**
 * Resolves a safe internal redirect path after authentication, guarding against
 * open redirects and cross-role route leakage.
 */
export function resolveSafePostLoginPath(
  candidatePath: unknown,
  role: UserRole,
): string {
  const fallback = getRoleHomePath(role)
  if (typeof candidatePath !== 'string') {
    return fallback
  }

  const trimmed = candidatePath.trim()
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) {
    return fallback
  }

  const pathnameOnly = trimmed.split(/[?#]/)[0]
  return isPathAllowedForRole(pathnameOnly, role) ? trimmed : fallback
}

/**
 * Builds an absolute redirect URL from the active browser origin so dev
 * environments are never tied to a hardcoded port.
 */
export function buildAuthRedirectUrl(
  path: '/auth/callback' | '/auth/reset-password',
): string {
  if (typeof window === 'undefined') {
    return path
  }
  return new URL(path, window.location.origin).toString()
}

export function isValidEmail(email: string): boolean {
  return EMAIL_REGEX.test(email.trim())
}

export function validateLoginInputs(input: {
  email: string
  password: string
}): string | null {
  if (!isValidEmail(input.email)) {
    return 'Enter a valid email address.'
  }
  if (!input.password) {
    return 'Enter your password.'
  }
  return null
}

export function validateSignupInputs(input: {
  fullName: string
  email: string
  password: string
  confirmPassword: string
  role: UserRole | null
  organizationName: string
}): string | null {
  const trimmedName = input.fullName.trim()
  if (trimmedName.length < 2) {
    return 'Enter your full name (at least 2 characters).'
  }
  if (trimmedName.length > 200) {
    return 'Full name must be 200 characters or fewer.'
  }
  if (input.organizationName.trim().length > 200) {
    return 'Business or organization name must be 200 characters or fewer.'
  }
  if (input.role !== 'retailer' && input.role !== 'investor') {
    return 'Select whether you are registering as a Retailer or an Investor.'
  }
  if (!isValidEmail(input.email)) {
    return 'Enter a valid email address.'
  }
  if (input.password.length < 8) {
    return 'Password must be at least 8 characters long.'
  }
  if (input.password !== input.confirmPassword) {
    return 'Passwords do not match.'
  }
  return null
}

export function validateResetPasswordInputs(input: {
  password: string
  confirmPassword: string
}): string | null {
  if (input.password.length < 8) {
    return 'New password must be at least 8 characters long.'
  }
  if (input.password !== input.confirmPassword) {
    return 'Passwords do not match.'
  }
  return null
}

export interface AuthUrlErrorInfo {
  readonly code: string | null
  readonly description: string | null
}

export function parseAuthUrlError(
  search: string,
  hash: string,
): AuthUrlErrorInfo | null {
  const searchParams = new URLSearchParams(search)
  const hashClean = hash.startsWith('#') ? hash.slice(1) : hash
  const hashParams = new URLSearchParams(hashClean)

  const errorCode =
    searchParams.get('error_code') ??
    hashParams.get('error_code') ??
    searchParams.get('error') ??
    hashParams.get('error')

  const errorDescription =
    searchParams.get('error_description') ??
    hashParams.get('error_description')

  if (!errorCode && !errorDescription) {
    return null
  }

  return {
    code: errorCode,
    description: errorDescription,
  }
}

/**
 * Parses an informational callback message (e.g., Supabase double-confirmation
 * email-change step 1: `#message=Confirmation+link+accepted...` or `?message=...`).
 */
export function parseAuthUrlMessage(
  search: string,
  hash: string,
): string | null {
  const searchParams = new URLSearchParams(search)
  const hashClean = hash.startsWith('#') ? hash.slice(1) : hash
  const hashParams = new URLSearchParams(hashClean)

  const rawMessage =
    searchParams.get('message') ?? hashParams.get('message')
  if (!rawMessage) {
    return null
  }
  const trimmed = rawMessage.trim()
  return trimmed.length > 0 ? trimmed : null
}

export function isEmailNotConfirmedError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false
  }
  const errRecord = error as { code?: unknown; message?: unknown }
  const code = typeof errRecord.code === 'string' ? errRecord.code : ''
  const message =
    typeof errRecord.message === 'string'
      ? errRecord.message.toLowerCase()
      : ''

  return (
    code === 'email_not_confirmed' ||
    message.includes('email not confirmed')
  )
}

export type AuthErrorContext =
  | 'login'
  | 'signup'
  | 'forgot'
  | 'recovery'
  | 'callback'
  | 'general'

const LINK_EXPIRED_ERROR_CODES = new Set([
  'otp_expired',
  'otp_disabled',
  'flow_state_expired',
  'flow_state_not_found',
  'bad_code_verifier',
])

function isLinkOrOtpError(code: string, lowerMessage: string): boolean {
  if (LINK_EXPIRED_ERROR_CODES.has(code)) {
    return true
  }
  return (
    lowerMessage.includes('email link is invalid or has expired') ||
    lowerMessage.includes('token has expired') ||
    lowerMessage.includes('code verifier') ||
    lowerMessage.includes('pkce') ||
    (lowerMessage.includes('otp') &&
      (lowerMessage.includes('expired') || lowerMessage.includes('invalid')))
  )
}

export function mapSupabaseAuthError(
  error: unknown,
  context: AuthErrorContext = 'general',
): string {
  if (!error || typeof error !== 'object') {
    return 'An unexpected authentication error occurred. Please try again.'
  }

  const errRecord = error as { code?: unknown; message?: unknown }
  const code = typeof errRecord.code === 'string' ? errRecord.code : ''
  const rawMessage =
    typeof errRecord.message === 'string' ? errRecord.message.trim() : ''
  const lower = rawMessage.toLowerCase()

  if (
    lower.includes('invalid api key') ||
    lower.includes('no api key found')
  ) {
    return 'Authentication service configuration error (invalid API key). Check the Supabase project URL and publishable/anon key.'
  }
  if (
    code === 'invalid_credentials' ||
    lower.includes('invalid login credentials')
  ) {
    return 'Invalid email or password. Please check your credentials and try again.'
  }
  if (isEmailNotConfirmedError(error)) {
    return 'Your email address is not confirmed yet. Check your inbox or resend the verification email below.'
  }
  if (code === 'user_already_exists' || lower.includes('already registered')) {
    return 'An account with this email already exists. Try signing in instead.'
  }
  if (
    code === 'over_email_send_rate_limit' ||
    code === 'over_request_rate_limit' ||
    lower.includes('rate limit')
  ) {
    return 'Too many requests were sent recently. Please wait a minute and try again.'
  }
  if (isLinkOrOtpError(code, lower)) {
    if (context === 'recovery') {
      return 'This password recovery link is invalid or has expired. Request a new reset email and try again.'
    }
    if (context === 'callback') {
      return 'This verification link is invalid or has expired. Request a fresh verification email and try again.'
    }
    return 'This verification or recovery link is invalid or has expired. Request a fresh email and try again.'
  }
  if (
    code === 'email_address_invalid' ||
    (lower.includes('email address') && lower.includes('invalid')) ||
    lower.includes('unable to validate email address')
  ) {
    return 'This email address cannot be used. Check it for typing mistakes or try another one.'
  }
  if (code === 'weak_password') {
    return 'Choose a stronger password (at least 8 characters with mixed letters and numbers).'
  }
  if (code === 'same_password') {
    return 'Your new password must be different from your current password.'
  }
  if (code === 'signup_disabled' || code === 'email_provider_disabled') {
    return 'Email sign-up is currently disabled for this project.'
  }
  if (
    code === 'refresh_token_not_found' ||
    code === 'session_expired' ||
    lower.includes('refresh token')
  ) {
    return 'Your session has expired. Please log in again.'
  }
  if (lower.includes('failed to fetch') || lower.includes('network')) {
    return 'Network error reaching authentication service. Check your connection and try again.'
  }

  return rawMessage || 'Authentication request failed. Please try again.'
}

export function getAuthEmailPlaceholder(
  mode: AuthPageMode,
  selectedRole: UserRole | null,
): string {
  if (mode !== 'signup') return 'you@example.com'
  return selectedRole === 'investor' ? 'you@fund.in' : 'you@store.in'
}
