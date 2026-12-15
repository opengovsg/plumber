import type { IGlobalVariable } from '@plumber/types'
import type { AxiosError } from 'axios'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import HttpError from '@/errors/http'

const mocks = vi.hoisted(() => ({
  httpRequest: vi.fn(),
}))

vi.mock('@/config/app-env-vars/pair', () => ({
  pairConfig: { assistantsApiBaseUrl: 'https://pair.test/api/public/v1' },
}))

import {
  getAssistant,
  invokeAssistant,
  PAIR_REQUEST_DEADLINE_MS,
} from '../../common/assistants-api'

const makeHttpError = (
  status: number | undefined,
  data?: unknown,
  headers: Record<string, string> = {},
) =>
  new HttpError({
    message: 'Request failed',
    code: status === undefined ? 'ECONNRESET' : undefined,
    response:
      status === undefined ? undefined : { status, data, headers, config: {} },
  } as AxiosError)

const RATE_LIMITED_BODY = {
  statusCode: 429,
  error: 'Too Many Requests',
  code: 'RATE_LIMITED',
  message: "You've reached the request limit for this Assistant.",
}

const TIMEOUT_BODY = {
  statusCode: 504,
  error: 'Gateway Timeout',
  code: 'TIMEOUT',
  message: 'The output could not be generated in time.',
}

describe('Pair assistants API', () => {
  let $: IGlobalVariable

  beforeEach(() => {
    $ = { http: { request: mocks.httpRequest } } as unknown as IGlobalVariable
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  describe('getAssistant', () => {
    it('sends the key as a bearer token to the configured base URL', async () => {
      mocks.httpRequest.mockResolvedValueOnce({
        data: {
          id: 'assistant_1',
          name: 'Leave assistant',
          description: 'Answers leave questions',
          outputFieldsLastModified: '2026-12-01T00:00:00.000Z',
          outputFields: [],
        },
      })

      await expect(getAssistant($, 'pair_sk_live_abc')).resolves.toEqual({
        ok: true,
        data: {
          id: 'assistant_1',
          name: 'Leave assistant',
          outputFieldsLastModified: '2026-12-01T00:00:00.000Z',
        },
      })
      expect(mocks.httpRequest).toHaveBeenCalledWith(
        expect.objectContaining({
          method: 'GET',
          url: '/assistant',
          baseURL: 'https://pair.test/api/public/v1',
          headers: { Authorization: 'Bearer pair_sk_live_abc' },
          timeout: PAIR_REQUEST_DEADLINE_MS,
        }),
      )
    })

    it('cuts assistant names down to the connection label limit', async () => {
      mocks.httpRequest.mockResolvedValueOnce({
        data: {
          id: 'assistant_1',
          name: 'a'.repeat(200),
          outputFieldsLastModified: null,
        },
      })

      const result = await getAssistant($, 'key')

      expect(result.ok === true && result.data.name).toHaveLength(128)
    })

    it('returns an unexpected-body failure when the response has no id', async () => {
      mocks.httpRequest.mockResolvedValueOnce({ data: { name: 'No id' } })

      await expect(getAssistant($, 'key')).resolves.toEqual({
        ok: false,
        failure: { type: 'unexpected-body' },
      })
    })
  })

  describe('invokeAssistant', () => {
    const invoke = async () =>
      await invokeAssistant($, {
        apiKey: 'key',
        assistantId: 'assistant_1',
        input: 'When can I take leave?',
      })

    it('returns the output of a successful call', async () => {
      mocks.httpRequest.mockResolvedValueOnce({
        data: {
          invocationId: 'assistant_api_invocation_1',
          output: { 'Dose (mg)': 500, Urgency: ['Routine'] },
          usage: { inputTokens: 10, outputTokens: 5 },
        },
      })

      await expect(invoke()).resolves.toEqual({
        ok: true,
        data: {
          invocationId: 'assistant_api_invocation_1',
          output: { 'Dose (mg)': 500, Urgency: ['Routine'] },
        },
      })
      expect(mocks.httpRequest).toHaveBeenCalledWith(
        expect.objectContaining({
          method: 'POST',
          url: '/assistants/:assistantId/invoke',
          urlPathParams: { assistantId: 'assistant_1' },
          data: { input: 'When can I take leave?' },
        }),
      )
    })

    it('treats an error body under HTTP 200 as a failure', async () => {
      mocks.httpRequest.mockResolvedValueOnce({ data: TIMEOUT_BODY })

      await expect(invoke()).resolves.toEqual({
        ok: false,
        failure: {
          type: 'pair-error',
          code: 'TIMEOUT',
          message: TIMEOUT_BODY.message,
          retryAfterMs: null,
        },
      })
    })

    it('reads Retry-After from a rate-limited response', async () => {
      mocks.httpRequest.mockRejectedValueOnce(
        makeHttpError(429, RATE_LIMITED_BODY, { 'retry-after': '30' }),
      )

      await expect(invoke()).resolves.toEqual({
        ok: false,
        failure: {
          type: 'pair-error',
          code: 'RATE_LIMITED',
          message: RATE_LIMITED_BODY.message,
          retryAfterMs: 30_000,
        },
      })
    })

    it('returns an http-error failure for a response without a Pair code', async () => {
      mocks.httpRequest.mockRejectedValueOnce(
        makeHttpError(403, '<html>Access Denied</html>'),
      )

      await expect(invoke()).resolves.toEqual({
        ok: false,
        failure: { type: 'http-error', status: 403 },
      })
    })

    it('returns a network-error failure when Pair sends no response', async () => {
      mocks.httpRequest.mockRejectedValueOnce(makeHttpError(undefined))

      await expect(invoke()).resolves.toEqual({
        ok: false,
        failure: { type: 'network-error' },
      })
    })

    it('returns an unexpected-body failure for an unknown success shape', async () => {
      mocks.httpRequest.mockResolvedValueOnce({ data: { answer: 'Yes' } })

      await expect(invoke()).resolves.toEqual({
        ok: false,
        failure: { type: 'unexpected-body' },
      })
    })

    it('rethrows errors that are not HTTP errors', async () => {
      mocks.httpRequest.mockRejectedValueOnce(new TypeError('Plumber bug'))

      await expect(invoke()).rejects.toThrow('Plumber bug')
    })
  })
})
