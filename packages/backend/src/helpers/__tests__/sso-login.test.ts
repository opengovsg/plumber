import { describe, expect, it, vi } from 'vitest'

import { buildExpressResponse } from '@/test/express-response'

const TEST_SECRET = 'sample-app-secret-key'

vi.mock(import('@/config/app'), () => ({
  default: {
    sessionSecretKey: TEST_SECRET,
    isDev: false,
  },
}))

describe('sso login cookie', () => {
  it('clears the cookie with the same SameSite and Secure flags used to set it', async () => {
    const { setSsoLoginCookie, consumeSsoLoginCookie } =
      await import('../sso-login')

    const res = buildExpressResponse()
    const setCookie = vi.spyOn(res, 'cookie')
    const clearCookie = vi.spyOn(res, 'clearCookie')

    const transaction = {
      state: 'state',
      nonce: 'nonce',
      codeVerifier: 'verifier',
    }

    setSsoLoginCookie(res, transaction)

    const cookieOptions = {
      httpOnly: true,
      sameSite: 'strict',
      secure: true,
    }

    expect(setCookie).toHaveBeenCalledWith(
      'plumber-sso-login',
      expect.any(String),
      expect.objectContaining(cookieOptions),
    )

    const [[, token]] = setCookie.mock.calls
    const { req } = res
    req.cookies = { 'plumber-sso-login': token }

    expect(consumeSsoLoginCookie(req, res)).toMatchObject(transaction)
    expect(clearCookie).toHaveBeenCalledWith('plumber-sso-login', cookieOptions)
  })
})
