import type { IGlobalVariable } from '@plumber/types'
import { fromPartial } from '@total-typescript/shoehorn'
import type { InternalAxiosRequestConfig } from 'axios'
import { describe, expect, it, vi } from 'vitest'

import addAuthHeader from '../../common/add-auth-header'
import { getApiBaseUrl } from '../../common/api'

describe('Add auth headers', async () => {
  it('should correctly set the api key and base url', async () => {
    const $ = fromPartial<IGlobalVariable>({
      auth: {
        data: {
          apiKey: 'paysg_stag_abcd',
          paymentServiceId: 'sample-payment-service-id',
        },
        set: vi.fn<IGlobalVariable['auth']['set']>(),
      },
      flow: {
        id: 'hihi',
      },
    })

    const requestConfig = fromPartial<InternalAxiosRequestConfig<any>>({
      headers: {
        set: vi.fn(),
      },
    }) // cant be bothered casting

    const actual = await addAuthHeader($, requestConfig)

    expect(actual.baseURL === getApiBaseUrl($.auth.data.apiKey as string))
    expect(requestConfig.headers.set).toHaveBeenCalledWith(
      'x-api-key',
      $.auth.data.apiKey,
    )
  })

  it('should throw an error if api key is missing', async () => {
    const $ = fromPartial<IGlobalVariable>({
      auth: {
        data: {
          paymentServiceId: 'sample-payment-service-id',
        },
        set: vi.fn<IGlobalVariable['auth']['set']>(),
      },
      flow: {
        id: 'hihi',
      },
    })

    await expect(addAuthHeader($, {} as any)).rejects.toThrow(
      'Missing API key or payment service ID',
    )
  })

  it('should throw an error if payment service id is missing', async () => {
    const $ = fromPartial<IGlobalVariable>({
      auth: {
        data: {
          apiKey: 'paysg_stag_abcd',
        },
        set: vi.fn<IGlobalVariable['auth']['set']>(),
      },
      flow: {
        id: 'hihi',
      },
    })

    await expect(addAuthHeader($, {} as any)).rejects.toThrow(
      'Missing API key or payment service ID',
    )
  })

  it('should throw an error is no base url is obtained from the api key', async () => {
    const $ = fromPartial<IGlobalVariable>({
      auth: {
        data: {
          apiKey: 'invalid_key',
          paymentServiceId: 'sample-payment-service-id',
        },
        set: vi.fn<IGlobalVariable['auth']['set']>(),
      },
      flow: {
        id: 'hihi',
      },
    })

    const requestConfig = fromPartial<InternalAxiosRequestConfig<any>>({
      headers: {
        set: vi.fn(),
      },
    }) // cant be bothered casting

    await expect(addAuthHeader($, requestConfig)).rejects.toThrow(
      'API key has unrecognized prefix!',
    )
  })
})
