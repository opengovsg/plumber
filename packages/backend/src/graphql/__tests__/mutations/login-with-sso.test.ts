import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ForbiddenError } from '@/errors/graphql-errors'
import loginWithSso from '@/graphql/mutations/login-with-sso'
import User from '@/models/user'
import { buildExpressResponse } from '@/test/express-response'
import type Context from '@/types/express/context'

const mocks = vi.hoisted(() => ({
  getLdFlagValue:
    vi.fn<(typeof import('@/helpers/launch-darkly'))['getLdFlagValue']>(),
  ssoCallback:
    vi.fn<(typeof import('@/helpers/sso-client'))['ssoClient']['callback']>(),
  consumeSsoLoginCookie:
    vi.fn<(typeof import('@/helpers/sso-login'))['consumeSsoLoginCookie']>(),
  validateAndParseEmail:
    vi.fn<
      (typeof import('@/helpers/email-validator'))['validateAndParseEmail']
    >(),
  setAuthCookie: vi.fn<(typeof import('@/helpers/auth'))['setAuthCookie']>(),
  getOrCreateUser:
    vi.fn<(typeof import('@/helpers/auth'))['getOrCreateUser']>(),
  sendOnboardingEmail:
    vi.fn<(typeof import('@/helpers/auth'))['sendOnboardingEmail']>(),
  updateLastLogin:
    vi.fn<(typeof import('@/helpers/auth'))['updateLastLogin']>(),
  logError: vi.fn<(typeof import('@/helpers/logger'))['default']['error']>(),
}))

const STUB_PARAMS = {
  input: {
    authCode: 'auth-code',
    state: 'csrf-state',
    iss: 'https://one.gov.sg/api/auth',
  },
}

vi.mock(import('@/helpers/launch-darkly'), () => ({
  getLdFlagValue: mocks.getLdFlagValue,
}))

vi.mock(import('@/helpers/sso-client'), () => ({
  ssoClient: {
    callback: mocks.ssoCallback,
  },
}))

vi.mock(import('@/helpers/sso-login'), () => ({
  consumeSsoLoginCookie: mocks.consumeSsoLoginCookie,
}))

vi.mock(import('@/helpers/email-validator'), () => ({
  validateAndParseEmail: mocks.validateAndParseEmail,
}))

vi.mock(import('@/helpers/auth'), () => ({
  setAuthCookie: mocks.setAuthCookie,
  getOrCreateUser: mocks.getOrCreateUser,
  sendOnboardingEmail: mocks.sendOnboardingEmail,
  updateLastLogin: mocks.updateLastLogin,
}))

vi.mock(import('@/helpers/logger'), () => ({
  default: {
    error: mocks.logError,
  },
}))

describe('Login with SSO', () => {
  let context: Context

  beforeEach(() => {
    const res = buildExpressResponse()

    res.req.cookies = {}
    context = {
      req: res.req,
      res,
      // The generated resolver type requires a user. This resolver never reads it.
      currentUser: User.fromJson({ id: 'no-user' }, { skipValidation: true }),
      isAdminOperation: false,
    }
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  it('logs in officers who pass the existing RP allowlist', async () => {
    mocks.getLdFlagValue.mockResolvedValueOnce('all')
    mocks.consumeSsoLoginCookie.mockReturnValueOnce({
      state: 'csrf-state',
      nonce: 'nonce',
      codeVerifier: 'verifier',
    })
    mocks.ssoCallback.mockResolvedValueOnce({
      sub: 'officer@agency.gov.sg',
      email: 'officer@agency.gov.sg',
    })
    mocks.validateAndParseEmail.mockResolvedValueOnce('officer@agency.gov.sg')
    mocks.getOrCreateUser.mockResolvedValueOnce(
      User.fromJson({ id: 'user-1' }, { skipValidation: true }),
    )

    const result = await loginWithSso({}, STUB_PARAMS, context)

    expect(mocks.ssoCallback).toHaveBeenCalledWith({
      code: 'auth-code',
      state: 'csrf-state',
      iss: 'https://one.gov.sg/api/auth',
      nonce: 'nonce',
      codeVerifier: 'verifier',
    })
    expect(mocks.getOrCreateUser).toHaveBeenCalledWith('officer@agency.gov.sg')
    expect(mocks.setAuthCookie).toHaveBeenCalledWith(expect.anything(), {
      userId: 'user-1',
      isSso: true,
    })
    expect(result).toBe(true)
  })

  it('returns 403 without creating a session when the RP allowlist rejects the email', async () => {
    mocks.getLdFlagValue.mockResolvedValueOnce('all')
    mocks.consumeSsoLoginCookie.mockReturnValueOnce({
      state: 'csrf-state',
      nonce: 'nonce',
      codeVerifier: 'verifier',
    })
    mocks.ssoCallback.mockResolvedValueOnce({
      sub: 'outsider@example.com',
      email: 'outsider@example.com',
    })
    mocks.validateAndParseEmail.mockResolvedValueOnce(false)

    await expect(loginWithSso({}, STUB_PARAMS, context)).rejects.toBeInstanceOf(
      ForbiddenError,
    )
    expect(mocks.getOrCreateUser).not.toHaveBeenCalled()
    expect(mocks.setAuthCookie).not.toHaveBeenCalled()
    expect(mocks.logError).not.toHaveBeenCalled()
  })

  it('rejects reused or mismatched login transactions', async () => {
    mocks.getLdFlagValue.mockResolvedValueOnce('all')
    mocks.consumeSsoLoginCookie.mockReturnValueOnce({
      state: 'other-state',
      nonce: 'nonce',
      codeVerifier: 'verifier',
    })

    await expect(loginWithSso({}, STUB_PARAMS, context)).rejects.toThrow(
      'SSO login session is invalid or expired',
    )
    expect(mocks.ssoCallback).not.toHaveBeenCalled()
  })

  it('does not start SSO when the feature flag is off', async () => {
    mocks.getLdFlagValue.mockResolvedValueOnce('off')

    await expect(loginWithSso({}, STUB_PARAMS, context)).rejects.toThrow(
      'SSO is not enabled',
    )
    expect(mocks.consumeSsoLoginCookie).not.toHaveBeenCalled()
  })
})
