import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import logout from '@/graphql/mutations/logout'
import User from '@/models/user'
import { buildExpressResponse } from '@/test/express-response'
import type Context from '@/types/express/context'

const mocks = vi.hoisted(() => ({
  getParsedAuthCookie:
    vi.fn<(typeof import('@/helpers/auth'))['getParsedAuthCookie']>(),
  invalidateAuthCookie:
    vi.fn<(typeof import('@/helpers/auth'))['invalidateAuthCookie']>(),
  deleteAuthCookie:
    vi.fn<(typeof import('@/helpers/auth'))['deleteAuthCookie']>(),
}))

vi.mock(import('@/helpers/auth'), () => ({
  getParsedAuthCookie: mocks.getParsedAuthCookie,
  invalidateAuthCookie: mocks.invalidateAuthCookie,
  deleteAuthCookie: mocks.deleteAuthCookie,
}))

describe(logout, () => {
  let context: Context

  beforeEach(() => {
    const res = buildExpressResponse()

    res.req.cookies = { 'plumber.sid': 'stub-token' }
    context = {
      req: res.req,
      res,
      currentUser: User.fromJson({ id: 'user-1' }, { skipValidation: true }),
      isAdminOperation: false,
    }
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  it('revokes the token server-side before clearing the cookie, then reports isSso', async () => {
    mocks.getParsedAuthCookie.mockReturnValueOnce({
      userId: 'user-1',
      isSso: true,
    })
    const callOrder: string[] = []
    mocks.invalidateAuthCookie.mockImplementationOnce(async () => {
      callOrder.push('invalidate')
    })
    mocks.deleteAuthCookie.mockImplementationOnce(() => {
      callOrder.push('delete')
    })

    const result = await logout({}, {}, context)

    expect(callOrder).toStrictEqual(['invalidate', 'delete'])
    expect(result).toStrictEqual({ isSso: true })
  })

  it('does not clear the cookie and propagates the error when revocation fails', async () => {
    mocks.getParsedAuthCookie.mockReturnValueOnce({ userId: 'user-1' })
    mocks.invalidateAuthCookie.mockRejectedValueOnce(new Error('redis down'))

    await expect(logout({}, {}, context)).rejects.toThrow('redis down')
    expect(mocks.deleteAuthCookie).not.toHaveBeenCalled()
  })
})
