import http from 'http'
import { AddressInfo } from 'net'
import { Readable } from 'stream'

import { IGlobalVariable } from '@plumber/types'
import axios, { AxiosError, AxiosRequestConfig } from 'axios'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import HttpError from '@/errors/http'
import StepError from '@/errors/step'

import app from '../..'
import { makeHttpError } from '../../../../../test/utils/make-http-error'
import makeRequestAction from '../../actions/http-request'
import {
  CUSTOM_API_TIMEOUT,
  DISALLOWED_IP_RESOLVED_ERROR,
  INVALID_PROTOCOL_ERROR,
  INVALID_URL_ERROR,
  RECURSIVE_WEBHOOK_ERROR,
} from '../../common/constants'
import { INTERRUPTED_BODY_MESSAGE } from '../../common/stream-response'

const mocks = vi.hoisted(() => ({
  httpRequest: vi.fn(),
  isUrlAllowed: vi.fn(() => true),
  stepQueryResult: vi.fn<() => any>(() => ({
    config: {},
  })),
  addInterceptors: vi.fn(),
}))

vi.mock('../../common/ip-resolver', () => {
  const originalModule = vi.importActual('../../common/ip-resolver')
  return {
    ...originalModule,
    safeAxiosLookup: mocks.isUrlAllowed,
  }
})

vi.mock('../../common/add-interceptors', () => ({
  default: mocks.addInterceptors,
}))

vi.mock('@/models/step', () => ({
  default: {
    query: () => ({
      findById: () => ({
        throwIfNotFound: mocks.stepQueryResult,
      }),
    }),
  },
}))

describe('make http request', () => {
  let $: IGlobalVariable

  beforeEach(() => {
    $ = {
      auth: {
        set: vi.fn(),
        data: {},
      },
      step: {
        id: 'herp-derp',
        appKey: 'webhook',
        key: 'catchRawWebhook',
        position: 1,
        parameters: {},
        version: 1,
      },
      http: {
        request: mocks.httpRequest,
      } as unknown as IGlobalVariable['http'],
      setActionItem: vi.fn(),
      app,
    } as unknown as IGlobalVariable
  })

  afterEach(() => {
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  async function runAndCatch(): Promise<StepError> {
    const error = await makeRequestAction.run!($).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(StepError)
    return error as StepError
  }

  function getName(error: StepError): string {
    return JSON.parse(error.message).name
  }

  it('invokes the webhook as configured', async () => {
    $.step.parameters.method = 'POST'
    $.step.parameters.data = 'meep meep'
    $.step.parameters.url = 'http://test.local/endpoint?1234'
    mocks.httpRequest.mockReturnValue('mock response')
    await makeRequestAction.run!($).catch((): void => undefined)
    expect(mocks.httpRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        url: $.step.parameters.url,
        method: $.step.parameters.method,
        data: $.step.parameters.data,
        responseType: 'stream',
      }),
    )
  })

  it('allows Authorization headers on live runs for existing steps', async () => {
    $.step.parameters.method = 'GET'
    $.step.parameters.url = 'http://test.local/endpoint'
    $.step.parameters.customHeaders = [
      { key: 'Authorization', value: 'Bearer sk-live-secret' },
    ]
    mocks.httpRequest.mockResolvedValueOnce({ data: 'response' })

    await makeRequestAction.run!($)

    expect(mocks.httpRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        headers: {
          Authorization: 'Bearer sk-live-secret',
        },
      }),
    )
  })

  it('fails check step when Authorization is a static secret', async () => {
    $.step.parameters.method = 'GET'
    $.step.parameters.url = 'http://test.local/endpoint'
    $.step.parameters.customHeaders = [
      { key: 'Authorization', value: 'Bearer sk-live-secret' },
    ]

    await expect(makeRequestAction.testRun?.($)).rejects.toThrow(
      /Do not store secrets in Custom Headers/,
    )
    expect(mocks.httpRequest).not.toHaveBeenCalled()
  })

  it('fails check step for other static credential headers', async () => {
    $.step.parameters.method = 'GET'
    $.step.parameters.url = 'http://test.local/endpoint'
    $.step.parameters.customHeaders = [{ key: 'X-API-Key', value: 'abc123' }]

    await expect(makeRequestAction.testRun?.($)).rejects.toThrow('X-API-Key')
    expect(mocks.httpRequest).not.toHaveBeenCalled()
  })

  it('allows check step when Authorization uses a previous-step variable', async () => {
    $.step.parameters.method = 'GET'
    $.step.parameters.url = 'http://test.local/endpoint'
    $.step.parameters.customHeaders = [
      {
        key: 'Authorization',
        value:
          'Bearer {{step.aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.data.token}}',
      },
    ]
    mocks.httpRequest.mockResolvedValueOnce({ data: 'response' })

    await makeRequestAction.testRun?.($)

    expect(mocks.httpRequest).toHaveBeenCalled()
  })

  it('prefers stored (unsubstituted) headers when checking secrets', async () => {
    $.step.parameters.method = 'GET'
    $.step.parameters.url = 'http://test.local/endpoint'
    // Computed value after variable substitution. Looks like a static secret.
    $.step.parameters.customHeaders = [
      { key: 'Authorization', value: 'Bearer resolved-token' },
    ]
    mocks.stepQueryResult.mockReturnValue({
      config: {},
      parameters: {
        customHeaders: [
          {
            key: 'Authorization',
            value:
              'Bearer {{step.aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.data.token}}',
          },
        ],
      },
    })
    mocks.httpRequest.mockResolvedValueOnce({ data: 'response' })

    await makeRequestAction.testRun?.($)

    expect(mocks.httpRequest).toHaveBeenCalled()
  })

  it('fails check step with a config error when custom headers set framing headers', async () => {
    $.step.parameters.method = 'POST'
    $.step.parameters.url = 'http://test.local/endpoint'
    $.step.parameters.customHeaders = [
      { key: 'Accept', value: 'application/json' },
      { key: 'content-length', value: '2' },
      { key: 'Proxy-Authorization', value: 'Basic Zm9vOmJhcg==' },
    ]

    const error = await makeRequestAction.testRun!($).catch((e: unknown) => e)

    expect(error).toBeInstanceOf(StepError)
    expect(getName(error as StepError)).toBe(
      'These headers are not allowed: "content-length", "Proxy-Authorization"',
    )
    expect((error as StepError).kind).toBe('config')
    expect(mocks.httpRequest).not.toHaveBeenCalled()
  })

  it('fails check step with a config error when the connection sets framing headers', async () => {
    $.step.parameters.method = 'GET'
    $.step.parameters.url = 'http://test.local/endpoint'
    $.auth.data = {
      headers: { Authorization: 'Bearer abc', Host: 'other.example.com' },
    }

    const error = await makeRequestAction.testRun!($).catch((e: unknown) => e)

    expect(error).toBeInstanceOf(StepError)
    expect(getName(error as StepError)).toBe(
      'These headers are not allowed: "Host"',
    )
    expect((error as StepError).kind).toBe('config')
    expect(mocks.httpRequest).not.toHaveBeenCalled()
  })

  it('keeps a credential in a malformed connection header name out of the check step error', async () => {
    $.step.parameters.method = 'GET'
    $.step.parameters.url = 'http://test.local/endpoint'
    $.auth.data = { headers: { 'Authorization: Bearer sk-live-secret': 'x' } }

    const error = await makeRequestAction.testRun!($).catch((e: unknown) => e)

    expect(error).toBeInstanceOf(StepError)
    expect((error as StepError).message).not.toContain('sk-live-secret')
    expect(getName(error as StepError)).toBe(
      'Some header names contain spaces, colons or other symbols',
    )
  })

  it('still sends live runs when custom headers set framing headers', async () => {
    $.step.parameters.method = 'POST'
    $.step.parameters.url = 'http://test.local/endpoint'
    $.step.parameters.customHeaders = [{ key: 'Content-Length', value: '2' }]
    mocks.httpRequest.mockResolvedValueOnce({ data: 'response' })

    await makeRequestAction.run!($)

    expect(mocks.httpRequest).toHaveBeenCalled()
  })

  it('invokes the webhook with custom headers', async () => {
    $.step.parameters.method = 'POST'
    $.step.parameters.data = 'meep meep'
    $.step.parameters.url = 'http://test.local/endpoint?1234'
    $.step.parameters.customHeaders = [
      { key: 'Key1', value: 'Value1' },
      { key: 'Key2', value: 'Value2' },
    ]
    mocks.httpRequest.mockReturnValue('mock response')

    await makeRequestAction.run!($).catch((): void => undefined)
    expect(mocks.httpRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        url: $.step.parameters.url,
        method: $.step.parameters.method,
        data: $.step.parameters.data,
        responseType: 'stream',
        headers: {
          Key1: 'Value1',
          Key2: 'Value2',
        },
      }),
    )
  })

  it('should throw an error for error with http request', async () => {
    $.step.parameters.method = 'POST'
    $.step.parameters.data = 'meep meep'
    $.step.parameters.url = 'http://test.local/endpoint?1234'
    const error403 = {
      response: {
        status: 403,
        statusText: 'forbidden',
      },
    } as AxiosError
    const httpError = new HttpError(error403)
    mocks.httpRequest.mockRejectedValueOnce(httpError)

    // throw partial step error message
    await expect(makeRequestAction.run!($)).rejects.toThrow('Status code: 403')
  })

  it.each([[{ value: 'test' }], [{ key: 'test' }]])(
    'should throw error for invalid custom headers (no field)',
    async () => {
      $.step.parameters.customHeaders = [{ value: 'test' }]
      await expect(makeRequestAction.run!($)).rejects.toThrow()
    },
  )

  it('should throw error for invalid custom headers (duplicate keys)', async () => {
    $.step.parameters.customHeaders = [
      { key: 'test', value: 'value1' },
      { key: 'test', value: 'value2' },
    ]
    await expect(makeRequestAction.run!($)).rejects.toThrow()
  })

  it('should follow redirect once', async () => {
    mocks.isUrlAllowed.mockResolvedValueOnce(false)
    $.step.parameters.method = 'POST'
    $.step.parameters.data = 'meep meep'
    $.step.parameters.url = 'http://test.local/endpoint?1234'
    mocks.httpRequest.mockResolvedValue({
      status: 302,
      headers: {
        location: 'https://redirect.com',
      },
    })
    await makeRequestAction.run!($)
    expect(mocks.httpRequest).toHaveBeenCalledTimes(2)
  })

  it('should follow redirect with GET if 301 or 302 without body and content-type header', async () => {
    mocks.isUrlAllowed.mockResolvedValueOnce(false)
    $.step.parameters.method = 'POST'
    $.step.parameters.data = 'meep meep'
    $.step.parameters.customHeaders = [
      { key: 'Content-Type', value: 'plain/text' },
      { key: 'Key2', value: 'Value2' },
    ]
    $.step.parameters.url = 'http://test.local/endpoint?1234'
    mocks.httpRequest.mockResolvedValue({
      status: 301,
      headers: {
        location: 'https://redirect.com',
      },
    })
    await makeRequestAction.run!($)
    expect(mocks.httpRequest).toHaveBeenCalledTimes(2)
    expect(mocks.httpRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'http://test.local/endpoint?1234',
        method: 'POST',
        headers: {
          'Content-Type': 'plain/text',
          Key2: 'Value2',
        },
        data: 'meep meep',
        responseType: 'stream',
      }),
    )
    expect(mocks.httpRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'https://redirect.com',
        method: 'GET',
        headers: {
          Key2: 'Value2',
        },
        responseType: 'stream',
      }),
    )
  })

  it('should follow redirect with same method if 307 or 308', async () => {
    mocks.isUrlAllowed.mockResolvedValueOnce(false)
    $.step.parameters.method = 'POST'
    $.step.parameters.data = 'meep meep'
    $.step.parameters.url = 'http://test.local/endpoint?1234'
    mocks.httpRequest.mockResolvedValue({
      status: 307,
      headers: {
        location: 'https://redirect.com',
      },
    })
    await makeRequestAction.run!($)
    expect(mocks.httpRequest).toHaveBeenCalledTimes(2)
    expect(mocks.httpRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'http://test.local/endpoint?1234',
        method: 'POST',
        data: 'meep meep',
        responseType: 'stream',
      }),
    )
    expect(mocks.httpRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'https://redirect.com',
        method: 'POST',
        data: 'meep meep',
        responseType: 'stream',
      }),
    )
  })

  it('should not redirect if no header location', async () => {
    mocks.isUrlAllowed.mockResolvedValueOnce(false)
    $.step.parameters.method = 'POST'
    $.step.parameters.data = 'meep meep'
    $.step.parameters.url = 'http://test.local/endpoint?1234'
    mocks.httpRequest.mockResolvedValue({
      status: 307,
    })
    await expect(makeRequestAction.run!($)).rejects.toThrow(
      'No location header',
    )
    expect(mocks.httpRequest).toHaveBeenCalledTimes(1)
  })

  it('should throw step error if user redirects to plumber', async () => {
    $.step.parameters.method = 'GET'
    $.step.parameters.data = 'go crazy'
    $.step.parameters.url = 'http://beta.plumber.gov.sg'
    const recursiveWebhookError = new Error(RECURSIVE_WEBHOOK_ERROR)
    mocks.httpRequest.mockRejectedValueOnce(recursiveWebhookError)
    await expect(makeRequestAction.run!($)).rejects.toThrow(StepError)
  })

  it('should throw step error if url resolves to blacklisted ip', async () => {
    $.step.parameters.method = 'GET'
    $.step.parameters.data = 'go crazy'
    $.step.parameters.url = 'http://1.2.3.4'
    const disallowedIpError = new Error(DISALLOWED_IP_RESOLVED_ERROR)
    mocks.httpRequest.mockRejectedValueOnce(disallowedIpError)
    await expect(makeRequestAction.run!($)).rejects.toThrow(StepError)
  })

  it('should include timeout in the request config', async () => {
    $.step.parameters.method = 'GET'
    $.step.parameters.url = 'http://test.local/endpoint'
    mocks.httpRequest.mockResolvedValueOnce({ data: 'response' })

    await makeRequestAction.run!($)

    expect(mocks.httpRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        timeout: CUSTOM_API_TIMEOUT,
        responseType: 'stream',
      }),
    )
  })

  it('should use admin override timeout if set', async () => {
    $.step.parameters.method = 'GET'
    $.step.parameters.url = 'http://test.local/endpoint'

    // Set up the mock for this specific test
    mocks.stepQueryResult.mockResolvedValueOnce({
      config: {
        adminOverride: {
          customApiTimeout: 360000,
        },
      },
    })
    mocks.httpRequest.mockResolvedValueOnce({ data: 'response' })

    await makeRequestAction.run!($)

    expect(mocks.httpRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        timeout: 360000,
        responseType: 'stream',
      }),
    )
  })

  it.each(['not a number', '33', undefined, null])(
    'should use default timeout if admin override is %s',
    async (testOverride: any) => {
      $.step.parameters.method = 'GET'
      $.step.parameters.url = 'http://test.local/endpoint'

      mocks.stepQueryResult.mockResolvedValueOnce({
        config: {
          adminOverride: {
            customApiTimeout: testOverride,
          },
        },
      })
      mocks.httpRequest.mockResolvedValueOnce({ data: 'response' })

      await makeRequestAction.run!($)

      expect(mocks.httpRequest).toHaveBeenCalledWith(
        expect.objectContaining({
          timeout: CUSTOM_API_TIMEOUT,
          responseType: 'stream',
        }),
      )
    },
  )

  it('should throw a config step error if request times out', async () => {
    $.step.parameters.method = 'GET'
    $.step.parameters.url = 'http://test.local/endpoint'
    const testTimeout = 1000
    mocks.stepQueryResult.mockResolvedValueOnce({
      config: {
        adminOverride: {
          customApiTimeout: testTimeout,
        },
      },
    })
    const timeoutError = makeHttpError({
      message: `timeout of ${testTimeout}ms exceeded`,
      code: 'ECONNABORTED',
    })
    mocks.httpRequest.mockRejectedValueOnce(timeoutError)

    const error = await runAndCatch()

    expect(getName(error)).toBe(
      `HTTP request exceeded timeout of ${testTimeout / 1000}s`,
    )
    expect(error).toMatchObject({ kind: 'config', cause: timeoutError })
  })

  describe('request deadline', () => {
    const testTimeout = 1000

    beforeEach(() => {
      vi.useFakeTimers()
      $.step.parameters.method = 'GET'
      $.step.parameters.url = 'http://test.local/endpoint'
      mocks.stepQueryResult.mockResolvedValueOnce({
        config: { adminOverride: { customApiTimeout: testTimeout } },
      })
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    it('passes an abort signal to the request', async () => {
      mocks.httpRequest.mockResolvedValueOnce({ data: 'response' })

      await makeRequestAction.run!($)

      expect(mocks.httpRequest).toHaveBeenCalledWith(
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      )
    })

    it('fails as a config timeout when the request stalls after headers', async () => {
      let markCalled!: () => void
      const called = new Promise<void>((resolve) => (markCalled = resolve))
      mocks.httpRequest.mockImplementationOnce(
        ({ signal }: { signal: AbortSignal }) =>
          new Promise((_, reject) => {
            markCalled()
            signal.addEventListener('abort', () =>
              reject(makeHttpError({ message: 'canceled' })),
            )
          }),
      )

      const result = makeRequestAction.run!($).catch((e: unknown) => e)
      await called
      await vi.advanceTimersByTimeAsync(testTimeout)
      const error = (await result) as StepError

      expect(error).toBeInstanceOf(StepError)
      expect(getName(error)).toBe(
        `HTTP request exceeded timeout of ${testTimeout / 1000}s`,
      )
      expect(error.kind).toBe('config')
    })

    it('clears the deadline once the request settles', async () => {
      mocks.httpRequest.mockResolvedValueOnce({ data: 'response' })

      await makeRequestAction.run!($)

      expect(vi.getTimerCount()).toBe(0)
    })

    it('does not arm a deadline when the timeout override is 0', async () => {
      mocks.stepQueryResult.mockReset()
      mocks.stepQueryResult.mockResolvedValueOnce({
        config: { adminOverride: { customApiTimeout: 0 } },
      })
      let finishRequest!: () => void
      mocks.httpRequest.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishRequest = () => resolve({ data: 'response' })
          }),
      )

      const result = makeRequestAction.run!($)
      await vi.advanceTimersByTimeAsync(10)
      const [[request]] = mocks.httpRequest.mock.calls
      expect(request.signal.aborted).toBe(false)

      finishRequest()
      await result
    })

    it('gives each redirect hop its own deadline', async () => {
      mocks.httpRequest
        .mockResolvedValueOnce({
          status: 302,
          headers: { location: 'https://redirect.test' },
        })
        .mockResolvedValueOnce({ data: 'response' })

      await makeRequestAction.run!($)

      const [[firstHop], [secondHop]] = mocks.httpRequest.mock.calls
      expect(secondHop.signal).toBeInstanceOf(AbortSignal)
      expect(secondHop.signal).not.toBe(firstHop.signal)
      expect(secondHop.timeout).toBe(testTimeout)
    })
  })

  describe('slow status error body', () => {
    const testTimeout = 1000

    beforeEach(() => {
      vi.useFakeTimers()
      $.step.parameters.method = 'POST'
      $.step.parameters.url = 'http://test.local/endpoint'
      mocks.stepQueryResult.mockResolvedValueOnce({
        config: { adminOverride: { customApiTimeout: testTimeout } },
      })
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    it('keeps a 429 with Retry-After when its body outlives the deadline', async () => {
      const rateLimited = makeHttpError({
        status: 429,
        statusText: 'Too Many Requests',
        headers: { 'retry-after': '5' },
        message: 'Request failed with status code 429',
      })
      mocks.httpRequest.mockImplementationOnce(
        ({ signal }: { signal: AbortSignal }) =>
          new Promise((_, reject) => {
            signal.addEventListener('abort', () => reject(rateLimited))
          }),
      )

      const result = makeRequestAction.run!($).catch((e: unknown) => e)
      await vi.advanceTimersByTimeAsync(testTimeout)
      const error = (await result) as StepError

      expect(error).toBeInstanceOf(StepError)
      expect(getName(error)).toBe('Status code: 429 (Too Many Requests) ')
      expect(error).toMatchObject({ kind: 'config', cause: rateLimited })
      expect(rateLimited.getRetryInfo()).toEqual({
        retriable: true,
        delayInMs: 5000,
      })
    })
  })

  describe('redirect body', () => {
    beforeEach(() => {
      $.step.parameters.method = 'GET'
      $.step.parameters.url = 'http://test.local/endpoint'
    })

    it('flags only the first request to skip a followed redirect body', async () => {
      const redirectBody = new Readable({ read() {} })
      mocks.httpRequest
        .mockResolvedValueOnce({
          status: 302,
          headers: { location: 'https://redirect.test' },
          data: redirectBody,
        })
        .mockResolvedValueOnce({ status: 200, data: { ok: true } })

      await makeRequestAction.run!($)

      const [[firstHop], [secondHop]] = mocks.httpRequest.mock.calls
      expect(firstHop.skipRedirectBody).toBe(true)
      expect(secondHop).not.toHaveProperty('skipRedirectBody')
      expect(secondHop).toMatchObject({
        maxRedirects: 0,
        lookup: mocks.isUrlAllowed,
      })
      expect(secondHop).not.toHaveProperty('validateStatus')
      expect($.setActionItem).toHaveBeenCalledOnce()
      expect($.setActionItem).toHaveBeenCalledWith({
        raw: { data: { ok: true } },
      })
      redirectBody.destroy()
    })

    it('fails without a third request when the destination redirects again', async () => {
      mocks.httpRequest
        .mockResolvedValueOnce({
          status: 302,
          headers: { location: 'https://redirect.test' },
        })
        .mockRejectedValueOnce(
          makeHttpError({
            status: 302,
            statusText: 'Found',
            headers: { location: 'https://third.test' },
          }),
        )

      const error = await runAndCatch()

      expect(getName(error)).toBe('Status code: 302 (Found) ')
      expect(mocks.httpRequest).toHaveBeenCalledTimes(2)
      expect($.setActionItem).not.toHaveBeenCalled()
    })
  })

  describe('interrupted response body', () => {
    it('names the interrupted body instead of an undefined status', async () => {
      $.step.parameters.method = 'GET'
      $.step.parameters.url = 'http://test.local/endpoint'
      const interrupted = new HttpError({
        message: INTERRUPTED_BODY_MESSAGE,
      } as AxiosError)
      mocks.httpRequest.mockRejectedValueOnce(interrupted)

      const error = await runAndCatch()

      expect(getName(error)).toBe(
        'The connection closed before the response body finished',
      )
      expect(JSON.parse(error.message).solution).toBe(
        'Check that your server finishes sending the response, and retry.',
      )
      expect(error).toMatchObject({ kind: 'config', cause: interrupted })
      expect(interrupted.getRetryInfo().retriable).toBe(false)
    })
  })

  describe('against a real server', () => {
    const testTimeout = 300
    const closers: Array<() => Promise<void>> = []

    async function listen(handler: http.RequestListener) {
      const server = http.createServer(handler)
      await new Promise<void>((resolve) =>
        server.listen(0, '127.0.0.1', resolve),
      )
      closers.push(async () => {
        server.closeAllConnections()
        await new Promise((resolve) => server.close(resolve))
      })
      const { port } = server.address() as AddressInfo
      return `http://127.0.0.1:${port}`
    }

    beforeEach(async () => {
      $.step.parameters.method = 'POST'
      $.step.parameters.data = '{"a": 1}'
      mocks.stepQueryResult.mockResolvedValueOnce({
        config: { adminOverride: { customApiTimeout: testTimeout } },
      })
      const { default: realAddInterceptors } = await vi.importActual<
        typeof import('../../common/add-interceptors')
      >('../../common/add-interceptors')
      const client = axios.create()
      realAddInterceptors(client)
      // The mocked lookup is not a DNS resolver, and these URLs are IP literals.
      mocks.httpRequest.mockImplementation(
        ({ lookup: _lookup, ...config }: AxiosRequestConfig) =>
          client.request(config),
      )
    })

    afterEach(async () => {
      mocks.httpRequest.mockReset()
      await Promise.all(closers.splice(0).map((close) => close()))
    })

    it('retries a 429 whose body stalls, without its partial body', async () => {
      $.step.parameters.url = await listen((_req, res) => {
        res.writeHead(429, { 'retry-after': '5', 'content-length': '1000' })
        res.write('SECRET_MARKER partial body')
      })

      const error = await runAndCatch()

      expect(error.message).not.toContain('SECRET_MARKER')
      expect(JSON.stringify(JSON.parse(error.message))).not.toContain(
        'SECRET_MARKER',
      )
      expect(JSON.parse(error.message).details).toEqual({
        error: 'Request failed with status code 429',
      })
      expect(error.kind).toBe('config')
      expect(error.cause).toBeInstanceOf(HttpError)
      const cause = error.cause as HttpError
      expect(cause.response.status).toBe(429)
      expect(cause.response.data).toBeUndefined()
      expect(cause.response.headers).toEqual({ 'retry-after': '5' })
      expect(cause.getRetryInfo()).toEqual({ retriable: true, delayInMs: 5000 })
    })

    it('still times out a 200 body that never ends', async () => {
      $.step.parameters.url = await listen((_req, res) => {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.write('{"partial":')
      })

      const error = await runAndCatch()

      expect(getName(error)).toBe(
        `HTTP request exceeded timeout of ${testTimeout / 1000}s`,
      )
      expect(error.kind).toBe('config')
    })

    it('follows a redirect whose body never ends', async () => {
      const destination = await listen((_req, res) => {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end('{"ok":true}')
      })
      $.step.parameters.url = await listen((_req, res) => {
        res.writeHead(302, { location: destination })
        res.write('never ends')
      })

      await makeRequestAction.run!($)

      expect(mocks.httpRequest).toHaveBeenCalledTimes(2)
      expect($.setActionItem).toHaveBeenCalledOnce()
      expect($.setActionItem).toHaveBeenCalledWith({
        raw: { data: { ok: true } },
      })
    })

    it('sends no third request when the destination redirects again', async () => {
      let thirdHits = 0
      const third = await listen((_req, res) => {
        thirdHits++
        res.end('{}')
      })
      let destinationHits = 0
      const destination = await listen((_req, res) => {
        destinationHits++
        res.writeHead(302, { location: third })
        res.end()
      })
      $.step.parameters.url = await listen((_req, res) => {
        res.writeHead(302, { location: destination })
        res.write('never ends')
      })

      const error = await runAndCatch()

      expect(getName(error)).toBe('Status code: 302 (Found) ')
      expect(mocks.httpRequest).toHaveBeenCalledTimes(2)
      expect(destinationHits).toBe(1)
      expect(thirdHits).toBe(0)
      expect($.setActionItem).not.toHaveBeenCalled()
    })

    it('still reads the body of a redirect without Location', async () => {
      $.step.parameters.url = await listen((_req, res) => {
        res.writeHead(302)
        res.write('never ends')
      })

      const error = await runAndCatch()

      expect(getName(error)).toBe(
        `HTTP request exceeded timeout of ${testTimeout / 1000}s`,
      )
      expect(mocks.httpRequest).toHaveBeenCalledOnce()
    })

    it('names a 200 body cut off by a reset', async () => {
      $.step.parameters.url = await listen((_req, res) => {
        res.writeHead(200, { 'content-length': '100' })
        res.write('partial')
        setTimeout(() => res.socket?.destroy(), 20)
      })

      const error = await runAndCatch()

      expect(getName(error)).toContain(INTERRUPTED_BODY_MESSAGE)
      expect(getName(error)).not.toContain('undefined')
      expect((error.cause as HttpError).getRetryInfo().retriable).toBe(false)
    })
  })

  describe('step error kind', () => {
    it('marks static secrets in Custom Headers as config on check step', async () => {
      $.step.parameters.method = 'GET'
      $.step.parameters.url = 'http://test.local/endpoint'
      $.step.parameters.customHeaders = [{ key: 'X-API-Key', value: 'abc123' }]

      await expect(makeRequestAction.testRun?.($)).rejects.toMatchObject({
        kind: 'config',
      })
    })

    it('marks invalid JSON data as config', async () => {
      $.step.parameters.method = 'POST'
      $.step.parameters.data = '{"abc": 123'
      $.step.parameters.url = 'http://test.local/endpoint'

      await expect(makeRequestAction.run!($)).rejects.toMatchObject({
        kind: 'config',
      })
    })

    it('marks duplicate custom header keys as config', async () => {
      $.step.parameters.customHeaders = [
        { key: 'test', value: 'value1' },
        { key: 'test', value: 'value2' },
      ]

      await expect(makeRequestAction.run!($)).rejects.toMatchObject({
        kind: 'config',
      })
    })

    it('marks a URL pointing at Plumber as config', async () => {
      $.step.parameters.method = 'GET'
      $.step.parameters.url = 'https://plumber.gov.sg'
      mocks.httpRequest.mockRejectedValueOnce(
        makeHttpError({ message: RECURSIVE_WEBHOOK_ERROR }),
      )

      const error = await runAndCatch()

      expect(getName(error)).toBe(RECURSIVE_WEBHOOK_ERROR)
      expect(error.kind).toBe('config')
    })

    it.each([
      DISALLOWED_IP_RESOLVED_ERROR,
      INVALID_URL_ERROR,
      INVALID_PROTOCOL_ERROR,
    ])('marks blocked or invalid URL "%s" as config', async (message) => {
      $.step.parameters.method = 'GET'
      $.step.parameters.url = 'http://1.2.3.4'
      mocks.httpRequest.mockRejectedValueOnce(makeHttpError({ message }))

      const error = await runAndCatch()

      expect(getName(error)).toBe(message)
      expect(error.kind).toBe('config')
    })

    it('marks a redirect without a Location header as config', async () => {
      $.step.parameters.method = 'GET'
      $.step.parameters.url = 'http://test.local/endpoint'
      mocks.httpRequest.mockResolvedValueOnce({ status: 302, headers: {} })

      const error = await runAndCatch()

      expect(getName(error)).toBe('Status code: No location header ')
      expect(error.kind).toBe('config')
    })

    it('marks a non-HttpError as internal', async () => {
      $.step.parameters.method = 'GET'
      $.step.parameters.url = 'http://test.local/endpoint'
      mocks.httpRequest.mockRejectedValueOnce(new TypeError('boom'))

      const error = await runAndCatch()

      expect(getName(error)).toBe('Status code: boom ')
      expect(error.kind).toBe('internal')
    })

    it('marks a missing response as internal', async () => {
      $.step.parameters.method = 'GET'
      $.step.parameters.url = 'http://test.local/endpoint'
      mocks.httpRequest.mockResolvedValueOnce(undefined)

      const error = await runAndCatch()

      expect(getName(error)).toBe('Status code: No response returned ')
      expect(error.kind).toBe('internal')
    })
  })

  describe('request that gets no response', () => {
    function getSolution(error: StepError): string {
      return JSON.parse(error.message).solution
    }

    beforeEach(() => {
      $.step.parameters.method = 'GET'
      $.step.parameters.url = 'http://test.local/endpoint'
    })

    it.each([
      [
        'a DNS failure',
        'Unable to resolve IP address for nope.test',
        undefined,
      ],
      ['ECONNREFUSED', 'connect ECONNREFUSED 10.0.0.1:443', 'ECONNREFUSED'],
      ['an expired certificate', 'certificate has expired', 'CERT_HAS_EXPIRED'],
    ])('names the cause of %s', async (_, message, code) => {
      const httpError = makeHttpError({ message, code })
      mocks.httpRequest.mockRejectedValueOnce(httpError)

      const error = await runAndCatch()

      expect(getName(error)).toBe(`Could not reach the URL: ${message}`)
      expect(error.message).not.toContain('undefined')
      expect(getSolution(error)).not.toContain('status code')
      expect(error).toMatchObject({ kind: 'config', cause: httpError })
    })

    it('keeps the status code for a request that got a response', async () => {
      mocks.httpRequest.mockRejectedValueOnce(
        makeHttpError({ status: 403, statusText: 'Forbidden' }),
      )

      const error = await runAndCatch()

      expect(getName(error)).toBe('Status code: 403 (Forbidden) ')
      expect(getSolution(error)).toBe(
        'Check your custom app based on the status code and retry again.',
      )
      expect(error.kind).toBe('config')
    })

    it('points an invalid header name at the header, not the URL', async () => {
      const httpError = makeHttpError({
        message: 'Header name must be a valid HTTP token ["X Note"]',
        code: 'ERR_INVALID_HTTP_TOKEN',
      })
      mocks.httpRequest.mockRejectedValueOnce(httpError)

      const error = await runAndCatch()

      expect(getName(error)).toBe(
        'Invalid custom header: Header name must be a valid HTTP token ["X Note"]',
      )
      expect(getSolution(error)).toBe(
        'Remove spaces and special characters from your custom header names.',
      )
      expect(error).toMatchObject({ kind: 'config', cause: httpError })
    })
  })

  describe('tests that data is valid JSON', () => {
    // NOTE: caters for existing users that are sending strings in the data field
    it.each(['[1, 2, 3]', 'meep meep'])(
      'should not throw error if data is string',
      async (testData: any) => {
        $.step.parameters.method = 'POST'
        $.step.parameters.data = testData
        $.step.parameters.url = 'http://test.local/endpoint?1234'

        mocks.httpRequest.mockReturnValue('mock response')

        await makeRequestAction.run!($).catch((): void => undefined)
        expect(mocks.httpRequest).toHaveBeenCalledWith(
          expect.objectContaining({
            url: $.step.parameters.url,
            method: $.step.parameters.method,
            data: $.step.parameters.data as any,
            responseType: 'stream',
          }),
        )
      },
    )

    it.each([
      '{"abc": 123}',
      '{"abc": "def", "ghi": 456, "jkl": {"nested": "nested-value"}}',
      '{"abc": "def", "ghi": 456, "jkl": {"nested": {"nested-nested": "nested-nested-value"}}}',
      JSON.stringify({ data: undefined }),
      JSON.stringify({ data: null }),
      null,
      '',
    ])(
      'should not throw error if data is valid JSON or null or empty string',
      async (testJSON: any) => {
        $.step.parameters.method = 'POST'
        $.step.parameters.data = testJSON

        $.step.parameters.url = 'http://test.local/endpoint?1234'
        mocks.httpRequest.mockReturnValue('mock response')

        await makeRequestAction.run!($).catch((): void => undefined)
        expect(mocks.httpRequest).toHaveBeenCalledWith(
          expect.objectContaining({
            url: $.step.parameters.url,
            method: $.step.parameters.method,
            data: $.step.parameters.data as any,
            responseType: 'stream',
          }),
        )
      },
    )

    it.each([
      '{"abc": 123',
      '"abc": 123}',
      '{""abc"": "def"}',
      '{"name": "zuck""}',
      '{"name": "zuck", "age": "40}',
      '{ this looks like json but isnt }',
    ])(
      'should throw error if data is not valid JSON',
      async (testJSON: any) => {
        $.step.parameters.method = 'POST'
        $.step.parameters.data = testJSON
        $.step.parameters.url = 'http://test.local/endpoint?1234'

        mocks.httpRequest.mockReturnValue('mock response')
        await expect(makeRequestAction.run!($)).rejects.toThrow(
          'Invalid JSON data',
        )
      },
    )
  })

  describe('escaping variables should maintain original type', () => {
    it.each([
      [true, true],
      [false, false],
      ['true', 'true'],
      [123, 123],
      ['string with "quotes" inside', 'string with \\"quotes\\" inside'],
      ['string without quotes', 'string without quotes'],
      ['{string with braces}', '{string with braces}'],
    ])('should escape variables', (input, expected) => {
      const escaped = makeRequestAction.preprocessVariable!('data', input)
      expect(escaped).toBe(expected)
    })
  })
})
