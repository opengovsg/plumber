import type { IGlobalVariable } from '@plumber/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { makeHttpError } from '../../../../test/utils/make-http-error'
import isStillVerified from '../auth/is-still-verified'
import verifyCredentials from '../auth/verify-credentials'
import { PostmanEnv } from '../common/constants'

const mocks = vi.hoisted(() => ({
  authSet: vi.fn<IGlobalVariable['auth']['set']>(),
  httpGet: vi.fn<IGlobalVariable['http']['get']>(),
  getPostmanEnv: vi.fn<($: IGlobalVariable) => PostmanEnv>(
    () => PostmanEnv.Test,
  ),
}))

vi.mock(import('../common/get-postman-env'), () => ({
  default: mocks.getPostmanEnv,
}))

describe('Postman SMS auth', () => {
  let $: IGlobalVariable

  beforeEach(() => {
    $ = {
      auth: {
        data: {},
        set: mocks.authSet,
      },
      http: {
        get: mocks.httpGet,
      },
    } as unknown as IGlobalVariable
  })

  afterEach(() => {
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  describe('verify credentials', () => {
    beforeEach(() => {
      $.auth.data = {
        screenName: 'My Campaign',
        campaignId: 'test-campaign-id',
        apiKey: 'test-api-key',
      }

      mocks.authSet.mockImplementation((obj) => {
        $.auth.data = {
          ...$.auth.data,
          ...obj,
        }

        return Promise.resolve(null)
      })
    })

    it('adds a [TEST] prefix to the label if user is adding a test env campaign, unless user added that prefix themselves already', async () => {
      $.auth.data.screenName = 'My Campaign'
      mocks.getPostmanEnv.mockReturnValue(PostmanEnv.Test)

      await verifyCredentials!($)
      expect(mocks.authSet).toHaveBeenCalledWith(
        expect.objectContaining({
          screenName: '[TEST] My Campaign',
        }),
      )
    })

    it('Does not modify the label for test env campaigns which already have a [TEST] prefix', async () => {
      $.auth.data.screenName = '[TEST] My Campaign'
      mocks.getPostmanEnv.mockReturnValue(PostmanEnv.Test)

      await verifyCredentials!($)
      expect(mocks.authSet).not.toHaveBeenCalled()
    })

    it('Does not modify the label for campaigns in prod', async () => {
      mocks.getPostmanEnv.mockReturnValue(PostmanEnv.Prod)

      await verifyCredentials!($)
      expect(mocks.authSet).not.toHaveBeenCalled()
    })
  })

  describe('is still verified', () => {
    beforeEach(() => {
      $.auth.data = {
        env: 'test',
        screenName: 'test-label',
        campaignId: 'campaign_123456',
        apiKey: 'test-api-key',
      }
    })

    it('returns true if HTTP request is made successfully', async () => {
      await expect(isStillVerified($)).resolves.toStrictEqual(true)
    })

    it("throws descriptive error message if user did not whitelist Plumber's IPs", async () => {
      mocks.httpGet.mockRejectedValue(
        makeHttpError({
          status: 400,
          data: {
            error: {
              code: 'invalid_ip_address_used',
            },
          },
        }),
      )

      await expect(isStillVerified($)).rejects.toThrow(
        "Plumber's IPs are not whitelisted in your campaign",
      )
    })

    it('throws descriptive error message if user provided wrong campaign ID or API key', async () => {
      mocks.httpGet.mockRejectedValue(
        makeHttpError({
          status: 401,
        }),
      )

      await expect(isStillVerified($)).rejects.toThrow(
        'Provided API key is not for the provided campaign',
      )
    })

    it.each([
      new Error('non-http error'),
      makeHttpError({
        status: 500,
      }),
      makeHttpError({
        status: 400,
        data: {
          error: {
            code: 'some_weird_code',
          },
        },
      }),
      makeHttpError({
        status: 400,
        data: {
          // Missing error
        },
      }),
    ])(
      'throws the underlying error if request failed due to another reason',
      async (error) => {
        mocks.httpGet.mockRejectedValue(error)
        await expect(isStillVerified($)).rejects.toThrow(error)
      },
    )
  })
})
