import { sign as signJwt } from 'jsonwebtoken'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import appConfig from '@/config/app'
import loginWithSelectedSgid from '@/graphql/mutations/login-with-selected-sgid'
import { SGID_MULTI_HAT_COOKIE_NAME } from '@/helpers/sgid'
import type { PublicOfficerEmployment } from '@/helpers/sgid'
import User from '@/models/user'
import { buildExpressResponse } from '@/test/express-response'
import type Context from '@/types/express/context'

const mocks = vi.hoisted(() => ({
  setAuthCookie: vi.fn<(typeof import('@/helpers/auth'))['setAuthCookie']>(),
  getOrCreateUser:
    vi.fn<(typeof import('@/helpers/auth'))['getOrCreateUser']>(),
  sendOnboardingEmail:
    vi.fn<(typeof import('@/helpers/auth'))['sendOnboardingEmail']>(),
  updateLastLogin:
    vi.fn<(typeof import('@/helpers/auth'))['updateLastLogin']>(),
  logError: vi.fn<(typeof import('@/helpers/logger'))['default']['error']>(),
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

const EMPLOYMENTS: PublicOfficerEmployment[] = [
  {
    workEmail: 'loong_loong@coffee.gov.sg',
    agencyName: 'Ministry of Coffee',
    departmentName: 'Baristas',
    employmentType: 'Permanent',
    employmentTitle: 'Chief Barista',
  },
  {
    workEmail: 'weeeeeeeee@potato.gov.sg',
    agencyName: 'Ministry of Potato Chips',
    departmentName: 'Flavouring',
    employmentType: 'Permanent',
    employmentTitle: 'Sea Salt Scientist',
  },
]

describe('Login with selected SGID', () => {
  let context: Context

  // Signed the way the sgid login sets the multi-hat cookie.
  const setMultiHatCookie = (data: string) => {
    context.req.cookies = { [SGID_MULTI_HAT_COOKIE_NAME]: data }
  }

  beforeEach(() => {
    const res = buildExpressResponse()

    context = {
      req: res.req,
      res,
      // The generated resolver type requires a user. This resolver never reads it.
      currentUser: User.fromJson({ id: 'no-user' }, { skipValidation: true }),
      isAdminOperation: false,
    }
    setMultiHatCookie(
      signJwt(
        { publicOfficerEmployments: EMPLOYMENTS },
        appConfig.sessionSecretKey,
      ),
    )
  })

  afterEach(() => {
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  it('should log user in if multi-hat user provided a valid work email', async () => {
    const user = User.fromJson({ id: 'abc-def' }, { skipValidation: true })
    mocks.getOrCreateUser.mockResolvedValueOnce(user)

    const result = await loginWithSelectedSgid(
      {},
      {
        input: {
          workEmail: 'loong_loong@coffee.gov.sg',
        },
      },
      context,
    )

    expect(mocks.getOrCreateUser).toHaveBeenCalledWith(
      'loong_loong@coffee.gov.sg',
    )
    expect(mocks.sendOnboardingEmail).toHaveBeenCalledWith(user)
    expect(mocks.updateLastLogin).toHaveBeenCalledWith('abc-def')
    expect(mocks.setAuthCookie).toHaveBeenCalledWith(expect.anything(), {
      userId: 'abc-def',
    })
    expect(result.success).toStrictEqual(true)
  })

  it('should throw error if multi-hat user provided an invalid work email', async () => {
    await expect(
      loginWithSelectedSgid(
        {},
        {
          input: {
            workEmail: 'not_loong@coffee.gov.sg',
          },
        },
        context,
      ),
    ).rejects.toThrow('Invalid work email')

    expect(mocks.getOrCreateUser).not.toHaveBeenCalled()
    expect(mocks.sendOnboardingEmail).not.toHaveBeenCalled()
    expect(mocks.updateLastLogin).not.toHaveBeenCalled()
    expect(mocks.setAuthCookie).not.toHaveBeenCalled()
  })

  it('should log error if JWT validation failed', async () => {
    setMultiHatCookie('test cookie data')

    await expect(
      loginWithSelectedSgid(
        {},
        {
          input: {
            workEmail: 'not_loong@coffee.gov.sg',
          },
        },
        context,
      ),
    ).rejects.toThrow('jwt malformed')

    expect(mocks.logError).toHaveBeenCalledWith(
      'Could not validate sgid multi-hat cookie',
      {
        event: 'sgid-login-failed-cookie-validation',
        cookieData: 'test cookie data',
      },
    )
  })
})
