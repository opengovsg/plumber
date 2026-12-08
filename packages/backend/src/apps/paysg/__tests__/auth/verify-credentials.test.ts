import type { IGlobalVariable } from '@plumber/types'
import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import app from '../..'
import { makeHttpError } from '../../../../../test/utils/make-http-error'
import verifyCredentials from '../../auth/verify-credentials'

const mocks = vi.hoisted(() => ({
  httpGet: vi.fn(),
}))

describe('Verify credentials', () => {
  let $: IGlobalVariable
  beforeEach(() => {
    $ = fromPartial<IGlobalVariable>({
      auth: {
        set: vi.fn<IGlobalVariable['auth']['set']>(),
        data: {
          apiKey: 'paysg_stag_abcd',
          paymentServiceId: 'sample-payment-service-id',
          screenName: 'my screen name',
        },
      },
      http: fromPartial<IGlobalVariable['http']>({
        get: mocks.httpGet,
      }),
      app,
    })
  })

  afterEach(() => {
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  it('should throw an error if the API key is not set', async () => {
    $.auth.data.apiKey = ''
    await expect(verifyCredentials($)).rejects.toThrow()
  })

  it('should throw an error if payment service id is not set', async () => {
    $.auth.data.paymentServiceId = ''
    await expect(verifyCredentials($)).rejects.toThrow()
  })

  it('should throw an error if test api returns a 401 or 403', async () => {
    mocks.httpGet.mockRejectedValue(
      makeHttpError({
        status: 401,
        message: 'Request failed with status code 401',
      }),
    )
    await expect(verifyCredentials($)).rejects.toThrow('Invalid credentials')
    mocks.httpGet.mockRejectedValue(
      makeHttpError({
        status: 403,
        message: 'Request failed with status code 403',
      }),
    )
    await expect(verifyCredentials($)).rejects.toThrow('Invalid credentials')
  })

  it('should throw an error if test api returns a different error', async () => {
    mocks.httpGet.mockRejectedValue(
      makeHttpError({
        status: 404,
        message: 'Request failed with status code 404',
      }),
    )
    await expect(verifyCredentials($)).rejects.toThrow(
      'Unable to validate payment service id and api key',
    )
  })

  it('should set the screen name and env', async () => {
    mocks.httpGet.mockResolvedValue({})
    await verifyCredentials($)
    expect($.auth.set).toHaveBeenCalledWith({
      screenName: 'my screen name [STAGING]',
      env: 'staging',
    })
  })
})
