import type { SgidClient } from '@opengovsg/sgid-client'
import type { Response } from 'express'
import { verify as verifyJwt } from 'jsonwebtoken'
import type { MockInstance } from 'vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

import appConfig from '@/config/app'
import loginWithSgid from '@/graphql/mutations/login-with-sgid'
import { SGID_MULTI_HAT_COOKIE_NAME } from '@/helpers/sgid'
import User from '@/models/user'
import { buildExpressResponse } from '@/test/express-response'
import type Context from '@/types/express/context'

const mocks = vi.hoisted(() => ({
  sgidCallback: vi.fn<SgidClient['callback']>(),
  sgidUserInfo: vi.fn<SgidClient['userinfo']>(),
  setAuthCookie: vi.fn<(typeof import('@/helpers/auth'))['setAuthCookie']>(),
  getOrCreateUser:
    vi.fn<(typeof import('@/helpers/auth'))['getOrCreateUser']>(),
  sendOnboardingEmail:
    vi.fn<(typeof import('@/helpers/auth'))['sendOnboardingEmail']>(),
  updateLastLogin:
    vi.fn<(typeof import('@/helpers/auth'))['updateLastLogin']>(),
  isWhitelistedEmail:
    vi.fn<
      (typeof import('@/models/login-whitelist-entry'))['default']['isWhitelisted']
    >(),
  logError: vi.fn<(typeof import('@/helpers/logger'))['default']['error']>(),
}))

const STUB_PARAMS = {
  input: {
    authCode: 'abcde',
    nonce: '12345',
    verifier: 'wxyz',
  },
}

const SGID_SUB = 'abc'

vi.mock('@opengovsg/sgid-client', () => ({
  SgidClient: class {
    callback = mocks.sgidCallback
    userinfo = mocks.sgidUserInfo
  },
}))

vi.mock('@/helpers/auth', () => ({
  setAuthCookie: mocks.setAuthCookie,
  getOrCreateUser: mocks.getOrCreateUser,
  sendOnboardingEmail: mocks.sendOnboardingEmail,
  updateLastLogin: mocks.updateLastLogin,
}))

vi.mock('@/models/login-whitelist-entry', () => ({
  default: {
    isWhitelisted: mocks.isWhitelistedEmail,
  },
}))

vi.mock('@/helpers/logger', () => ({
  default: {
    error: mocks.logError,
  },
}))

describe('Login with SGID', () => {
  let context: Context
  let setCookie: MockInstance<Response['cookie']>

  beforeEach(() => {
    const res = buildExpressResponse()

    setCookie = vi.spyOn(res, 'cookie')
    context = {
      req: res.req,
      res,
      // The generated resolver type requires a user. This resolver never reads it.
      currentUser: User.fromJson({ id: 'no-user' }, { skipValidation: true }),
      isAdminOperation: false,
    }
    mocks.sgidCallback.mockResolvedValue({
      accessToken: '123',
      sub: SGID_SUB,
      idToken: 'id-token',
    })
  })

  afterEach(() => {
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  it('should log users in directly if they only have 1 pocdex entry', async () => {
    const pocdexData = [
      {
        work_email: 'loong_loong@coffee.gov.sg',
        agency_name: 'Ministry of Coffee',
        department_name: 'Baristas',
        employment_type: 'Permanent',
        employment_title: 'Chief Barista',
      },
    ]

    mocks.sgidUserInfo.mockResolvedValueOnce({
      sub: SGID_SUB,
      data: {
        'pocdex.public_officer_details': JSON.stringify(pocdexData),
      },
    })
    mocks.getOrCreateUser.mockResolvedValueOnce(
      User.fromJson({ id: 'abc-def' }, { skipValidation: true }),
    )

    const result = await loginWithSgid({}, STUB_PARAMS, context)

    expect(mocks.getOrCreateUser).toHaveBeenCalledWith(
      'loong_loong@coffee.gov.sg',
    )
    expect(mocks.sendOnboardingEmail).toHaveBeenCalledWith({ id: 'abc-def' })
    expect(mocks.updateLastLogin).toHaveBeenCalledWith('abc-def')
    expect(mocks.setAuthCookie).toHaveBeenCalledWith(expect.anything(), {
      userId: 'abc-def',
    })
    expect(result.publicOfficerEmployments).toStrictEqual([
      {
        workEmail: 'loong_loong@coffee.gov.sg',
        agencyName: 'Ministry of Coffee',
        departmentName: 'Baristas',
        employmentType: 'Permanent',
        employmentTitle: 'Chief Barista',
      },
    ])
  })

  it.each<Record<string, string>>([
    // No pocdex data at all
    {},
    // Empty array from pocdex
    { 'pocdex.public_officer_details': '[]' },
  ])(
    'should return an empty array if there is nothing from pocdex',
    async (data) => {
      mocks.sgidUserInfo.mockResolvedValueOnce({ sub: SGID_SUB, data })

      const result = await loginWithSgid({}, STUB_PARAMS, context)

      expect(mocks.getOrCreateUser).not.toHaveBeenCalled()
      expect(mocks.setAuthCookie).not.toHaveBeenCalled()
      expect(result.publicOfficerEmployments).toStrictEqual([])
    },
  )

  it('should exclude pocdex entries with missing / NA work emails (failed due to no other emails scenario)', async () => {
    mocks.sgidUserInfo.mockResolvedValueOnce({
      sub: SGID_SUB,
      data: {
        'pocdex.public_officer_details': JSON.stringify([
          {
            work_email: 'NA',
            agency_name: 'Ministry of Coffee',
            department_name: 'Baristas',
            employment_type: 'Permanent',
            employment_title: 'Chief Barista',
          },
        ]),
      },
    })

    const result = await loginWithSgid({}, STUB_PARAMS, context)

    expect(mocks.getOrCreateUser).not.toHaveBeenCalled()
    expect(mocks.sendOnboardingEmail).not.toHaveBeenCalled()
    expect(mocks.updateLastLogin).not.toHaveBeenCalled()
    expect(mocks.setAuthCookie).not.toHaveBeenCalled()
    expect(result.publicOfficerEmployments).toStrictEqual([])
  })

  it('should exclude pocdex entries with missing / NA work emails (direct login due to one other email scenario)', async () => {
    mocks.sgidUserInfo.mockResolvedValueOnce({
      sub: SGID_SUB,
      data: {
        'pocdex.public_officer_details': JSON.stringify([
          {
            work_email: 'NA',
            agency_name: 'Ministry of Coffee',
            department_name: 'Baristas',
            employment_type: 'Permanent',
            employment_title: 'Chief Barista',
          },
          {
            work_email: 'NA',
            agency_name: 'Ministry of Macarons',
            department_name: 'Tasting',
            employment_type: 'Permanent',
            employment_title: 'Chief Taste Tester',
          },
          {
            work_email: 'loong@tea.gov.sg',
            agency_name: 'Ministry of Tea',
            department_name: 'Drinkers',
            employment_type: 'Permanent',
            employment_title: 'Tea Chugger Extraordinaire',
          },
        ]),
      },
    })
    mocks.getOrCreateUser.mockResolvedValueOnce(
      User.fromJson({ id: 'abc-def' }, { skipValidation: true }),
    )

    const result = await loginWithSgid({}, STUB_PARAMS, context)

    expect(mocks.getOrCreateUser).toHaveBeenCalledWith('loong@tea.gov.sg')
    expect(mocks.sendOnboardingEmail).toHaveBeenCalledWith({ id: 'abc-def' })
    expect(mocks.updateLastLogin).toHaveBeenCalledWith('abc-def')
    expect(mocks.setAuthCookie).toHaveBeenCalledWith(expect.anything(), {
      userId: 'abc-def',
    })
    expect(result.publicOfficerEmployments).toStrictEqual([
      {
        workEmail: 'loong@tea.gov.sg',
        agencyName: 'Ministry of Tea',
        departmentName: 'Drinkers',
        employmentType: 'Permanent',
        employmentTitle: 'Tea Chugger Extraordinaire',
      },
    ])
  })

  const NON_GOV_POCDEX_DATA = [
    {
      work_email: 'loong_loong@gahmen-coffee.com.sg',
      agency_name: 'Coffee Research Institute',
      department_name: 'Beanology',
      employment_type: 'Permanent',
      employment_title: 'Bean Scientist',
    },
  ]

  it('should account for whitelisting of non-gov emails (isWhitelisted: true)', async () => {
    mocks.isWhitelistedEmail.mockResolvedValueOnce(true)
    mocks.sgidUserInfo.mockResolvedValueOnce({
      sub: SGID_SUB,
      data: {
        'pocdex.public_officer_details': JSON.stringify(NON_GOV_POCDEX_DATA),
      },
    })
    mocks.getOrCreateUser.mockResolvedValueOnce(
      User.fromJson({ id: 'abc-def' }, { skipValidation: true }),
    )
    const result = await loginWithSgid({}, STUB_PARAMS, context)

    expect(mocks.getOrCreateUser).toHaveBeenCalledWith(
      'loong_loong@gahmen-coffee.com.sg',
    )
    expect(mocks.setAuthCookie).toHaveBeenCalledWith(expect.anything(), {
      userId: 'abc-def',
    })
    expect(result.publicOfficerEmployments).toStrictEqual([
      {
        workEmail: 'loong_loong@gahmen-coffee.com.sg',
        agencyName: 'Coffee Research Institute',
        departmentName: 'Beanology',
        employmentType: 'Permanent',
        employmentTitle: 'Bean Scientist',
      },
    ])
  })

  it('should account for whitelisting of non-gov emails (isWhitelisted: false)', async () => {
    mocks.isWhitelistedEmail.mockResolvedValueOnce(false)
    mocks.sgidUserInfo.mockResolvedValueOnce({
      sub: SGID_SUB,
      data: {
        'pocdex.public_officer_details': JSON.stringify(NON_GOV_POCDEX_DATA),
      },
    })
    mocks.getOrCreateUser.mockResolvedValueOnce(
      User.fromJson({ id: 'abc-def' }, { skipValidation: true }),
    )
    const result = await loginWithSgid({}, STUB_PARAMS, context)

    expect(mocks.getOrCreateUser).not.toHaveBeenCalled()
    expect(mocks.setAuthCookie).not.toHaveBeenCalled()
    expect(result.publicOfficerEmployments).toStrictEqual([])
  })

  it('should log error when POCDEX parsing fails', async () => {
    mocks.sgidUserInfo.mockResolvedValueOnce({
      sub: SGID_SUB,
      data: {
        'pocdex.public_officer_details': '[Invalid JSON string',
      },
    })

    await expect(loginWithSgid({}, STUB_PARAMS, context)).rejects.toThrow(
      'Received malformed data from POCDEX',
    )

    expect(mocks.logError).toHaveBeenCalledWith(
      'Received malformed data from POCDEX',
      {
        event: 'sgid-login-malformed-pocdex',
        pocdexString: '[Invalid JSON string',
      },
    )
    expect(mocks.getOrCreateUser).not.toHaveBeenCalled()
    expect(mocks.sendOnboardingEmail).not.toHaveBeenCalled()
    expect(mocks.updateLastLogin).not.toHaveBeenCalled()
    expect(mocks.setAuthCookie).not.toHaveBeenCalled()
  })

  it('should log error when user info querying process fails', async () => {
    mocks.sgidCallback.mockImplementationOnce(() => {
      throw new Error('derp')
    })

    await expect(loginWithSgid({}, STUB_PARAMS, context)).rejects.toThrow(
      'derp',
    )

    expect(mocks.logError).toHaveBeenCalledWith('Unable to query user info', {
      event: 'sgid-login-failed-user-info',
    })
    expect(mocks.getOrCreateUser).not.toHaveBeenCalled()
    expect(mocks.sendOnboardingEmail).not.toHaveBeenCalled()
    expect(mocks.updateLastLogin).not.toHaveBeenCalled()
    expect(mocks.setAuthCookie).not.toHaveBeenCalled()
  })

  it('should only cookie-fy and return filtered entries if user has multiple POCDEX entries', async () => {
    const pocdexData = [
      // Should be included.
      {
        work_email: 'loong_loong@potato.gov.sg',
        agency_name: 'Ministry of Potato Chips',
        department_name: 'Flavouring',
        employment_type: 'Permanent',
        employment_title: 'Sea Salt Scientist',
      },
      {
        work_email: 'loong@tea.gov.sg',
        agency_name: 'Ministry of Tea',
        department_name: 'Drinkers',
        employment_type: 'Permanent',
        employment_title: 'Tea Chugger Extraordinaire',
      },

      // Should be filtered out
      {
        work_email: 'NA',
        agency_name: 'Ministry of Macarons',
        department_name: 'Tasting',
        employment_type: 'Permanent',
        employment_title: 'Chief Taste Tester',
      },
      {
        work_email: 'wee@non-whitelisted-glc.com.sg',
        agency_name: 'Non-whitelisted GLC',
        department_name: 'Herp',
        employment_type: 'Permanent',
        employment_title: 'Derp',
      },
    ]

    mocks.sgidUserInfo.mockResolvedValueOnce({
      sub: SGID_SUB,
      data: {
        'pocdex.public_officer_details': JSON.stringify(pocdexData),
      },
    })

    const expectedEntries = [
      {
        workEmail: 'loong_loong@potato.gov.sg',
        agencyName: 'Ministry of Potato Chips',
        departmentName: 'Flavouring',
        employmentType: 'Permanent',
        employmentTitle: 'Sea Salt Scientist',
      },
      {
        workEmail: 'loong@tea.gov.sg',
        agencyName: 'Ministry of Tea',
        departmentName: 'Drinkers',
        employmentType: 'Permanent',
        employmentTitle: 'Tea Chugger Extraordinaire',
      },
    ]

    const result = await loginWithSgid({}, STUB_PARAMS, context)

    expect(result.publicOfficerEmployments).toStrictEqual(expectedEntries)
    expect(setCookie).toHaveBeenCalledOnce()
    expect(setCookie.mock.calls[0][0]).toBe(SGID_MULTI_HAT_COOKIE_NAME)

    const token = z.string().parse(setCookie.mock.calls[0][1])

    expect(verifyJwt(token, appConfig.sessionSecretKey)).toMatchObject({
      publicOfficerEmployments: expectedEntries,
    })

    expect(mocks.setAuthCookie).not.toHaveBeenCalled()
  })

  it("should convert non-email 'NA' values to null before returning POCDEX entries", async () => {
    mocks.sgidUserInfo.mockResolvedValueOnce({
      sub: SGID_SUB,
      data: {
        'pocdex.public_officer_details': JSON.stringify([
          {
            work_email: 'loong_loong@potato.gov.sg',
            agency_name: 'NA',
            department_name: 'NA',
            employment_type: 'NA',
            employment_title: 'NA',
          },
          {
            work_email: 'loong@tea.gov.sg',
            agency_name: 'Ministry of Tea',
            department_name: 'NA',
            employment_type: 'NA',
            employment_title: 'Tea Chugger Extraordinaire',
          },
        ]),
      },
    })

    const result = await loginWithSgid({}, STUB_PARAMS, context)

    expect(result.publicOfficerEmployments).toStrictEqual([
      {
        workEmail: 'loong_loong@potato.gov.sg',
        agencyName: null,
        departmentName: null,
        employmentType: null,
        employmentTitle: null,
      },
      {
        workEmail: 'loong@tea.gov.sg',
        agencyName: 'Ministry of Tea',
        departmentName: null,
        employmentType: null,
        employmentTitle: 'Tea Chugger Extraordinaire',
      },
    ])
  })
})
