// Avoid cyclic imports when importing m365ExcelApp
import '@/apps'
import type { IGlobalVariable } from '@plumber/types'
import { fromPartial } from '@total-typescript/shoehorn'
import { AxiosError } from 'axios'
import type {
  AxiosPromise,
  AxiosResponse,
  InternalAxiosRequestConfig,
} from 'axios'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import HttpError from '@/errors/http'
import RetriableError, { DEFAULT_DELAY_MS } from '@/errors/retriable-error'
import StepError from '@/errors/step'
import createHttpClient from '@/helpers/http-client'
import type { IHttpClient } from '@/helpers/http-client'

import m365ExcelApp from '../..'
import { EXCEL_504_MAX_ATTEMPTS } from '../../common/interceptors/request-error-handler'

const mockAxiosAdapterToThrowOnce = (
  status: AxiosResponse['status'],
  headers?: AxiosResponse['headers'],
  data?: AxiosResponse['data'],
): void => {
  mocks.axiosAdapter.mockImplementationOnce((config) => {
    throw new AxiosError(
      'Request failed',
      AxiosError.ERR_BAD_RESPONSE,
      config,
      null,
      fromPartial<AxiosResponse>({
        status,
        headers,
        data,
        config,
      }),
    )
  })
}

const mockAxiosAdapterToThrowNetworkErrorOnce = (code: string): void => {
  mocks.axiosAdapter.mockImplementationOnce((config) => {
    throw new AxiosError('Network error', code, config, null, undefined)
  })
}

const mocks = vi.hoisted(() => ({
  axiosAdapter: vi.fn<(config: InternalAxiosRequestConfig) => AxiosPromise>(
    async (config: InternalAxiosRequestConfig): AxiosPromise => ({
      data: 'test-data',
      status: 200,
      statusText: 'OK',
      headers: {},
      config,
    }),
  ),
  logWarning: vi.fn<(typeof import('@/helpers/logger'))['default']['warn']>(),
  logError: vi.fn<(typeof import('@/helpers/logger'))['default']['error']>(),
}))

vi.mock(import('axios'), async (importOriginal) => {
  const actualAxios = await importOriginal<typeof import('axios')>()

  const mockCreate: typeof actualAxios.default.create = (createConfig) =>
    actualAxios.default.create({
      ...createConfig,
      adapter: mocks.axiosAdapter,
    })

  return {
    ...actualAxios,
    default: {
      ...actualAxios.default,
      create: mockCreate,
    },
  }
})

vi.mock(import('@/helpers/logger'), () => ({
  default: {
    warn: mocks.logWarning,
    error: mocks.logError,
  },
}))

describe('M365 request error handlers', () => {
  let http: IHttpClient

  beforeEach(() => {
    const $ = fromPartial<IGlobalVariable>({
      auth: {
        data: {
          tenantKey: 'test-tenant',
        },
      },
      step: {
        position: 1,
      },
      app: {
        name: 'M365 Excel',
      },
    })

    http = createHttpClient({
      $,
      baseURL: 'http://localhost/mock-m365-graph-api',
      beforeRequest: [],
      requestErrorHandler: m365ExcelApp.requestErrorHandler,
    })
  })

  afterEach(() => {
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  it('logs an error and throws a RetriableError with default step delay on the intermittent 404 "Invalid version" blip', async () => {
    mockAxiosAdapterToThrowOnce(404, undefined, {
      error: { code: 'ResourceNotFound', message: 'Invalid version: error' },
    })
    await http
      .get('/test-url')
      .then(() => {
        expect.unreachable()
      })
      .catch((error): void => {
        expect(error).toBeInstanceOf(RetriableError)
        expect(error.delayType).toStrictEqual('step')
        expect(error.delayInMs).toStrictEqual(DEFAULT_DELAY_MS)
        expect(JSON.parse(error.message).error).toStrictEqual(
          'Retrying HTTP 404 from M365 Excel',
        )
        expect(error.kind).toBe('third-party')
      })
    expect(mocks.logError).toHaveBeenCalledWith(
      expect.stringContaining('HTTP 404'),
      expect.objectContaining({ event: 'm365-http-404-invalid-version' }),
    )
  })

  it.each([
    {
      name: 'the error code does not match',
      data: {
        error: { code: 'ItemNotFound', message: 'Invalid version: error' },
      },
    },
    {
      name: 'the error message does not match',
      data: {
        error: { code: 'ResourceNotFound', message: 'Item not found' },
      },
    },
    {
      name: 'the body is not a parseable Graph API error',
      data: { unexpected: 'body' },
    },
  ])(
    'rethrows the original HttpError on a 404 when $name',
    async ({ data }) => {
      mockAxiosAdapterToThrowOnce(404, undefined, data)
      await expect(http.get('/test-url')).rejects.toThrow(HttpError)
      expect(mocks.logError).not.toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ event: 'm365-http-404-invalid-version' }),
      )
    },
  )

  it.each([500, 502, 503])(
    'logs a warning and throws a RetriableError with default step delay on %s',
    async (status) => {
      mockAxiosAdapterToThrowOnce(status)
      await http
        .get('/test-url')
        .then(() => {
          expect.unreachable()
        })
        .catch((error): void => {
          expect(error).toBeInstanceOf(RetriableError)
          expect(error.delayType).toStrictEqual('step')
          expect(error.delayInMs).toStrictEqual(DEFAULT_DELAY_MS)
          expect(error.kind).toBe('third-party')
        })
      expect(mocks.logWarning).toHaveBeenCalledWith(
        expect.stringContaining(`HTTP ${status}`),
        expect.objectContaining({ event: `m365-http-${status}` }),
      )
    },
  )

  it('logs a warning and throws a RetriableError with step delay set to retry-after, on receiving 503', async () => {
    mockAxiosAdapterToThrowOnce(503, { 'retry-after': 123 })
    await http
      .get('/test-url')
      .then(() => {
        expect.unreachable()
      })
      .catch((error): void => {
        expect(error).toBeInstanceOf(RetriableError)
        expect(error.delayType).toStrictEqual('step')
        expect(error.delayInMs).toStrictEqual(123_000)
      })
    expect(mocks.logWarning).toHaveBeenCalledWith(
      expect.stringContaining('HTTP 503'),
      expect.objectContaining({ event: 'm365-http-503' }),
    )
  })

  it('logs a warning and still throws a RetriableError with default step delay on 503, if response has invalid retry-after', async () => {
    mockAxiosAdapterToThrowOnce(503, { 'retry-after': 'corruped' })
    await http
      .get('/test-url')
      .then(() => {
        expect.unreachable()
      })
      .catch((error): void => {
        expect(error).toBeInstanceOf(RetriableError)
        expect(error.delayType).toStrictEqual('step')
        expect(error.delayInMs).toStrictEqual(DEFAULT_DELAY_MS)
      })
    expect(mocks.logWarning).toHaveBeenCalledWith(
      expect.stringContaining('HTTP 503'),
      expect.objectContaining({ event: 'm365-http-503' }),
    )
  })

  it('logs an error and jams the entire queue on 429 from non-excel endpoint', async () => {
    mockAxiosAdapterToThrowOnce(429, { 'retry-after': 123 })
    await http
      .get('/test-url')
      .then(() => {
        expect.unreachable()
      })
      .catch((error): void => {
        expect(error).toBeInstanceOf(RetriableError)
        expect(error.delayType).toStrictEqual('queue')
        expect(JSON.parse(error.message).error).toStrictEqual(
          'Rate limited by Microsoft Graph.',
        )
        expect(error.kind).toBe('internal')
      })
    expect(mocks.logError).toHaveBeenCalledWith(
      expect.stringContaining('HTTP 429'),
      expect.objectContaining({ event: 'm365-http-429' }),
    )
  })

  it('throws a RetriableError with group delay set to Retry-After, on 429 from Excel endpoint', async () => {
    mockAxiosAdapterToThrowOnce(429, { 'retry-after': 123 })
    await http
      .get("/test-url/workbook/cell(address='A1')")
      .then(() => {
        expect.unreachable()
      })
      .catch((error): void => {
        expect(error).toBeInstanceOf(RetriableError)
        expect(error.delayInMs).toStrictEqual(123_000)
        expect(error.delayType).toStrictEqual('group')
        expect(JSON.parse(error.message).error).toStrictEqual(
          'Retrying HTTP 429 from Excel endpoint',
        )
        expect(error.kind).toBe('internal')
      })
  })

  it('logs an error and jams the entire queue on 509', async () => {
    mockAxiosAdapterToThrowOnce(509)
    await http
      .get('/test-url')
      .then(() => {
        expect.unreachable()
      })
      .catch((error): void => {
        expect(error).toBeInstanceOf(RetriableError)
        expect(error.delayType).toStrictEqual('queue')
        expect(JSON.parse(error.message).error).toStrictEqual(
          'Bandwidth limited by Microsoft Graph.',
        )
        expect(error.kind).toBe('internal')
      })
    expect(mocks.logError).toHaveBeenCalledWith(
      expect.stringContaining('HTTP 509'),
      expect.objectContaining({ event: 'm365-http-509' }),
    )
  })

  it.each([
    ['post', '/workbook/tables/t/rows', 'config'],
    ['patch', '/workbook/tables/t/rows/itemAt(index=1)', 'config'],
    ['patch', "/workbook/worksheets/w/range(address='A1')", 'config'],
    ['get', '/workbook/tables/t/range', 'third-party'],
    ['post', '/workbook/createSession', 'third-party'],
    ['post', '/tenant-id/oauth2/v2.0/token', 'third-party'],
    ['post', '/v1.0/sites/s/drive/root/children', 'third-party'],
    ['post', '/v1.0/sites/s/drive/items/f/invite', 'third-party'],
  ])(
    'throws RetriableError with custom max attempts on a 504 from %s %s (live run), with kind %s',
    async (method, url, kind) => {
      // Default $ doesn't have execution.testRun, so this is the live run path
      mockAxiosAdapterToThrowOnce(504)
      await http
        .request({ method, url })
        .then(() => {
          expect.unreachable()
        })
        .catch((error): void => {
          expect(error).toBeInstanceOf(RetriableError)
          expect(error.delayType).toStrictEqual('step')
          expect(error.delayInMs).toStrictEqual(DEFAULT_DELAY_MS)
          expect(error.maxAttempts).toStrictEqual(EXCEL_504_MAX_ATTEMPTS)
          expect(error.kind).toBe(kind)
          // Message contains the user-friendly error (will be saved as errorDetails)
          expect(error.message).toContain('Excel request timed out')
        })
      expect(mocks.logWarning).toHaveBeenCalledWith(
        expect.stringContaining('HTTP 504'),
        expect.objectContaining({ event: 'm365-http-504' }),
      )
    },
  )

  it.each([
    ['post', '/workbook/tables/t/rows', 'config'],
    ['patch', '/workbook/tables/t/rows/itemAt(index=1)', 'config'],
    ['patch', "/workbook/worksheets/w/range(address='A1')", 'config'],
    ['get', '/workbook/tables/t/range', 'third-party'],
    ['post', '/workbook/createSession', 'third-party'],
    ['post', '/tenant-id/oauth2/v2.0/token', 'third-party'],
    ['post', '/v1.0/sites/s/drive/root/children', 'third-party'],
    ['post', '/v1.0/sites/s/drive/items/f/invite', 'third-party'],
  ])(
    'throws a StepError immediately on a 504 from %s %s (test run), with kind %s',
    async (method, url, kind) => {
      // Create http client with testRun: true
      const $testRun = fromPartial<IGlobalVariable>({
        auth: {
          data: {
            tenantKey: 'test-tenant',
          },
        },
        step: {
          position: 1,
        },
        app: {
          name: 'M365 Excel',
        },
        execution: {
          testRun: true,
        },
      })

      const httpTestRun = createHttpClient({
        $: $testRun,
        baseURL: 'http://localhost/mock-m365-graph-api',
        beforeRequest: [],
        requestErrorHandler: m365ExcelApp.requestErrorHandler,
      })

      mockAxiosAdapterToThrowOnce(504)
      await httpTestRun
        .request({ method, url })
        .then(() => {
          expect.unreachable()
        })
        .catch((error): void => {
          expect(error).toBeInstanceOf(StepError)
          expect(error.kind).toBe(kind)
          expect(error.message).toContain('Excel request timed out')
        })
      expect(mocks.logWarning).toHaveBeenCalledWith(
        expect.stringContaining('HTTP 504'),
        expect.objectContaining({ event: 'm365-http-504' }),
      )
    },
  )

  it('throws a RetriableError with default step delay on ETIMEDOUT', async () => {
    mockAxiosAdapterToThrowNetworkErrorOnce('ETIMEDOUT')
    await expect(http.get('/test-url')).rejects.toSatisfy(
      (error) =>
        error instanceof RetriableError && error.kind === 'third-party',
    )
  })

  it('throws HTTP error on other non-successful codes', async () => {
    mockAxiosAdapterToThrowOnce(501, { 'retry-after': 123 })
    await expect(http.get('/test-url')).rejects.toThrow(HttpError)
  })

  it('does not throw error if response is success', async () => {
    await expect(http.get('/test-url')).resolves.toStrictEqual(
      expect.objectContaining({ data: 'test-data', status: 200 }),
    )
  })
})
