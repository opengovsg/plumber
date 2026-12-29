import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import startSsoLogin from '@/graphql/mutations/start-sso-login'
import User from '@/models/user'
import { buildExpressResponse } from '@/test/express-response'
import type Context from '@/types/express/context'

const mocks = vi.hoisted(() => ({
  getLdFlagValue:
    vi.fn<(typeof import('@/helpers/launch-darkly'))['getLdFlagValue']>(),
  createAuthorizationRequest:
    vi.fn<
      (typeof import('@/helpers/sso-client'))['ssoClient']['createAuthorizationRequest']
    >(),
  setSsoLoginCookie:
    vi.fn<(typeof import('@/helpers/sso-login'))['setSsoLoginCookie']>(),
}))

vi.mock('@/config/app', async (importOriginal) => {
  const { default: appConfig } =
    await importOriginal<typeof import('@/config/app')>()

  return {
    default: {
      ...appConfig,
      sso: { ...appConfig.sso, issuer: 'https://one.gov.sg/api/auth' },
    },
  }
})

vi.mock('@/helpers/launch-darkly', () => ({
  getLdFlagValue: mocks.getLdFlagValue,
}))

vi.mock('@/helpers/sso-client', () => ({
  ssoClient: {
    createAuthorizationRequest: mocks.createAuthorizationRequest,
  },
}))

vi.mock('@/helpers/sso-login', () => ({
  setSsoLoginCookie: mocks.setSsoLoginCookie,
}))

describe('Start SSO login', () => {
  let context: Context

  beforeEach(() => {
    const res = buildExpressResponse()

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

  it('stores the login transaction server-side and returns the authorize URL', async () => {
    mocks.getLdFlagValue.mockResolvedValueOnce('all')
    mocks.createAuthorizationRequest.mockResolvedValueOnce({
      url: 'https://one.gov.sg/api/auth/oauth2/authorize?client_id=plumber',
      transaction: {
        state: 'state',
        nonce: 'nonce',
        codeVerifier: 'verifier',
      },
    })

    const result = await startSsoLogin({}, {}, context)

    expect(mocks.createAuthorizationRequest).toHaveBeenCalledWith()
    expect(mocks.setSsoLoginCookie).toHaveBeenCalledWith(context.res, {
      state: 'state',
      nonce: 'nonce',
      codeVerifier: 'verifier',
    })
    expect(result).toStrictEqual({
      authorizationUrl:
        'https://one.gov.sg/api/auth/oauth2/authorize?client_id=plumber',
    })
  })

  it('rejects initiate-login requests whose iss does not match the configured issuer', async () => {
    mocks.getLdFlagValue.mockResolvedValueOnce('all')

    await expect(
      startSsoLogin({}, { input: { iss: 'https://one.gov.sg' } }, context),
    ).rejects.toThrow('SSO issuer mismatch')
    expect(mocks.createAuthorizationRequest).not.toHaveBeenCalled()
  })

  it('starts SSO when the initiate-login iss matches the configured issuer', async () => {
    mocks.getLdFlagValue.mockResolvedValueOnce('all')
    mocks.createAuthorizationRequest.mockResolvedValueOnce({
      url: 'https://one.gov.sg/api/auth/oauth2/authorize?client_id=plumber',
      transaction: {
        state: 'state',
        nonce: 'nonce',
        codeVerifier: 'verifier',
      },
    })

    const result = await startSsoLogin(
      {},
      { input: { iss: 'https://one.gov.sg/api/auth' } },
      context,
    )

    expect(result.authorizationUrl).toContain('oauth2/authorize')
    expect(mocks.setSsoLoginCookie).toHaveBeenCalled()
  })

  it('does not start SSO when the feature flag is off', async () => {
    mocks.getLdFlagValue.mockResolvedValueOnce('off')

    await expect(startSsoLogin({}, {}, context)).rejects.toThrow(
      'SSO is not enabled',
    )
    expect(mocks.createAuthorizationRequest).not.toHaveBeenCalled()
  })

  it('starts SSO when the feature flag is ogp', async () => {
    mocks.getLdFlagValue.mockResolvedValueOnce('ogp')
    mocks.createAuthorizationRequest.mockResolvedValueOnce({
      url: 'https://one.gov.sg/api/auth/oauth2/authorize?client_id=plumber',
      transaction: { state: 'state', nonce: 'nonce', codeVerifier: 'verifier' },
    })

    const result = await startSsoLogin({}, {}, context)

    expect(result.authorizationUrl).toContain('oauth2/authorize')
  })
})
