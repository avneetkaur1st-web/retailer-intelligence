import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  isEmailNotConfirmedError,
  mapSupabaseAuthError,
  parseAuthUrlError,
  resolveSafePostLoginPath,
  validateLoginInputs,
  validateResetPasswordInputs,
  validateSignupInputs,
} from '../../src/utils/authValidation.ts'

describe('mapSupabaseAuthError', () => {
  it('maps invalid API key errors to a config error rather than an expired link', () => {
    const loginMsg = mapSupabaseAuthError(
      { message: 'Invalid API key' },
      'login',
    )
    const signupMsg = mapSupabaseAuthError(
      { message: 'Invalid API key' },
      'signup',
    )
    assert.match(loginMsg, /invalid API key/i)
    assert.doesNotMatch(loginMsg, /verification or recovery link/i)
    assert.equal(loginMsg, signupMsg)
  })

  it('maps invalid credentials cleanly', () => {
    const byCode = mapSupabaseAuthError(
      { code: 'invalid_credentials', message: 'Invalid login credentials' },
      'login',
    )
    assert.equal(
      byCode,
      'Invalid email or password. Please check your credentials and try again.',
    )
  })

  it('maps invalid email messages to email error, not expired link', () => {
    const byMsg = mapSupabaseAuthError(
      { message: 'Email address "foo@invalid" is invalid' },
      'signup',
    )
    assert.match(byMsg, /email address cannot be used/i)
    assert.doesNotMatch(byMsg, /expired/i)
  })

  it('surfaces other errors containing "invalid" without misclassifying as expired link', () => {
    const msg = mapSupabaseAuthError(
      { message: 'Invalid redirect URL' },
      'signup',
    )
    assert.equal(msg, 'Invalid redirect URL')
    assert.doesNotMatch(msg, /verification or recovery link/i)
  })

  it('distinguishes verification vs recovery expired links by context', () => {
    const callbackMsg = mapSupabaseAuthError(
      { code: 'otp_expired', message: 'Email link is invalid or has expired' },
      'callback',
    )
    const recoveryMsg = mapSupabaseAuthError(
      { code: 'otp_expired', message: 'Email link is invalid or has expired' },
      'recovery',
    )
    const pkceMsg = mapSupabaseAuthError(
      { code: 'bad_code_verifier', message: 'invalid code verifier' },
      'callback',
    )
    assert.match(callbackMsg, /verification link is invalid or has expired/i)
    assert.match(recoveryMsg, /password recovery link is invalid or has expired/i)
    assert.match(pkceMsg, /verification link is invalid or has expired/i)
  })

  it('maps session expiry separately from email link expiry', () => {
    const msg = mapSupabaseAuthError(
      { code: 'refresh_token_not_found', message: 'Invalid Refresh Token' },
      'general',
    )
    assert.equal(msg, 'Your session has expired. Please log in again.')
  })

  it('maps unconfirmed email, existing account, weak/same password, rate limit, and network errors', () => {
    assert.equal(
      isEmailNotConfirmedError({ code: 'email_not_confirmed' }),
      true,
    )
    assert.match(
      mapSupabaseAuthError({ code: 'email_not_confirmed' }, 'login'),
      /not confirmed yet/i,
    )
    assert.match(
      mapSupabaseAuthError({ code: 'user_already_exists' }, 'signup'),
      /already exists/i,
    )
    assert.match(
      mapSupabaseAuthError({ code: 'weak_password' }, 'signup'),
      /stronger password/i,
    )
    assert.match(
      mapSupabaseAuthError({ code: 'same_password' }, 'recovery'),
      /different from your current password/i,
    )
    assert.match(
      mapSupabaseAuthError({ code: 'over_email_send_rate_limit' }, 'forgot'),
      /wait a minute/i,
    )
    assert.match(
      mapSupabaseAuthError({ message: 'Failed to fetch' }, 'login'),
      /Network error/i,
    )
  })
})

describe('parseAuthUrlError and validators', () => {
  it('parses error_code and error_description from query or hash', () => {
    assert.deepEqual(
      parseAuthUrlError(
        '?error=access_denied&error_code=otp_expired&error_description=Link+expired',
        '',
      ),
      { code: 'otp_expired', description: 'Link expired' },
    )
    assert.deepEqual(
      parseAuthUrlError('', '#error=server_error&error_description=Boom'),
      { code: 'server_error', description: 'Boom' },
    )
    assert.equal(parseAuthUrlError('', ''), null)
  })

  it('validates login, signup, reset inputs and safe redirect paths', () => {
    assert.equal(
      validateLoginInputs({ email: 'owner@shop.in', password: 'secret' }),
      null,
    )
    assert.notEqual(
      validateLoginInputs({ email: 'bad-email', password: 'secret' }),
      null,
    )
    assert.equal(
      validateSignupInputs({
        fullName: 'Asha',
        email: 'asha@shop.in',
        password: 'password123',
        confirmPassword: 'password123',
        role: 'retailer',
        organizationName: 'Asha Mart',
      }),
      null,
    )
    assert.equal(
      validateResetPasswordInputs({
        password: 'newpassword1',
        confirmPassword: 'newpassword1',
      }),
      null,
    )
    assert.equal(resolveSafePostLoginPath('/inventory', 'retailer'), '/inventory')
    assert.equal(resolveSafePostLoginPath('//evil.example', 'retailer'), '/dashboard')
    assert.equal(resolveSafePostLoginPath('/inventory', 'investor'), '/marketplace')
  })
})
