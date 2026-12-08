import type {
  IGlobalVariable,
  IHttpClient,
  TBeforeRequest,
} from '@plumber/types'
import type { AxiosAdapter, CreateAxiosDefaults } from 'axios'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import HttpError from '@/errors/http'

import createHttpClient from '../http-client'

const mocks = vi.hoisted(() => ({
  axiosAdapter: vi.fn<AxiosAdapter>(),
}))

vi.mock('axios', async (importOriginal) => {
  const actualAxios = await importOriginal<typeof import('axios')>()

  const mockCreate: typeof actualAxios.create = (
    createConfig?: CreateAxiosDefaults,
  ) =>
    actualAxios.create({
      ...createConfig,
      adapter: mocks.axiosAdapter.mockImplementation(async (requestConfig) => {
        const response = {
          data: '',
          status: 200,
          statusText: 'OK',
          headers: new actualAxios.AxiosHeaders(),
          config: requestConfig,
        }

        if (requestConfig.url?.startsWith('/fail')) {
          throw new actualAxios.AxiosError(
            'Request failed',
            actualAxios.AxiosError.ERR_BAD_RESPONSE,
            requestConfig,
            {},
            { ...response, status: 500, statusText: 'Internal Server Error' },
          )
        }

        return response
      }),
    })

  return {
    default: {
      ...actualAxios,
      create: mockCreate,
    },
  }
})

describe('Http client', () => {
  let $: IGlobalVariable
  beforeEach(() => {
    $ = {
      app: {
        auth: {},
      },
    } as unknown as IGlobalVariable
  })
  afterEach(() => {
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  describe('HttpError request config', () => {
    let http: IHttpClient
    beforeEach(() => {
      http = createHttpClient({
        $,
        baseURL: 'http://localhost',
        beforeRequest: [],
        requestErrorHandler: undefined,
      })
    })

    it('drops the path of an absolute URL', async () => {
      const error = await http
        .get('https://hooks.example.com/fail/path-secret?key=query-secret')
        .catch((e: unknown) => e)

      expect(error).toBeInstanceOf(HttpError)
      expect((error as HttpError).response.config).toStrictEqual({
        method: 'get',
        url: undefined,
        baseURL: 'https://hooks.example.com',
      })
    })

    it('keeps the path of a relative URL without its query', async () => {
      const error = await http
        .get('/fail/items?key=query-secret')
        .catch((e: unknown) => e)

      expect(error).toBeInstanceOf(HttpError)
      expect((error as HttpError).response.config).toStrictEqual({
        method: 'get',
        url: '/fail/items',
        baseURL: 'http://localhost',
      })
    })
  })

  describe('Processes URL path params', () => {
    let http: IHttpClient
    beforeEach(() => {
      http = createHttpClient({
        $,
        baseURL: 'http://localhost',
        beforeRequest: [],
        requestErrorHandler: undefined,
      })
    })

    it('performs substitution if urlPathParams is provided in request config', async () => {
      await http.get('/drive/:userId/:folderName', {
        urlPathParams: {
          userId: 1234,
          folderName: 'test folder name',
        },
      })

      expect(mocks.axiosAdapter).toHaveBeenCalledWith(
        expect.objectContaining({ url: '/drive/1234/test%20folder%20name' }),
      )
    })

    it('is no-op if urlPathParams is not in request config', async () => {
      await http.get('/drive/:userId/:folderName')

      expect(mocks.axiosAdapter).toHaveBeenCalledWith(
        expect.objectContaining({ url: '/drive/:userId/:folderName' }),
      )
    })

    // We should never do this, but just in case...
    it('correctly substitutes sequential parameters', async () => {
      await http.get('/drive/:userId-:folderName/', {
        urlPathParams: {
          userId: 1234,
          folderName: 'test folder name',
        },
      })

      expect(mocks.axiosAdapter).toHaveBeenCalledWith(
        expect.objectContaining({ url: '/drive/1234-test%20folder%20name/' }),
      )
    })

    it('errors out if there are missing parameters', async () => {
      await expect(
        http.get('/drive/:userId/:folderName', { urlPathParams: {} }),
      ).rejects.toThrow(/Missing value for path parameter .+/u)
    })

    it('replaces URL path params before the "beforeRequest" callbacks are invoked', async () => {
      const beforeRequestCallback = vi.fn<TBeforeRequest>((_, requestConfig) =>
        Promise.resolve(requestConfig),
      )

      http = createHttpClient({
        $,
        baseURL: 'http://localhost',
        beforeRequest: [beforeRequestCallback],
        requestErrorHandler: undefined,
      })

      await http.get('/drive/:userId/:folderName', {
        urlPathParams: {
          userId: 1234,
          folderName: 'test folder name',
        },
      })

      expect(beforeRequestCallback).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ url: '/drive/1234/test%20folder%20name' }),
      )
    })
  })
})
