/**
 * Business-critical rules for SMS by Postman:
 * 1. "the Postman environment is chosen from the API key prefix"
 * 2. "a 429 delays only this step, not the whole queue"
 * 3. "the campaign template holds only {{body}}": sendSms sends the message as
 *    the only template value, and Postman's parameter_invalid maps to the
 *    config error "Campaign template was not set up correctly".
 */
import type { IGlobalVariable } from '@plumber/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import RetriableError from '@/errors/retriable-error'
import StepError from '@/errors/step'
import { makeHttpError } from '@/test/make-http-error'

import sendSmsAction from '../actions/send-sms'
import { PostmanEnv } from '../common/constants'
import getPostmanEnv from '../common/get-postman-env'
import requestErrorHandler from '../common/request-error-handler'

describe('Get postman env', () => {
  let $: IGlobalVariable

  beforeEach(() => {
    $ = {
      auth: {
        data: { screenName: 'Test campaign', campaignId: 'test-campaign' },
      },
    } as unknown as IGlobalVariable
  })

  it.each([
    {
      apiKey: 'key_live_test-key',
      expectedEnv: PostmanEnv.Prod,
    },
    {
      apiKey: 'key_test_test-key',
      expectedEnv: PostmanEnv.Test,
    },
  ])(
    'Returns the env which corresponds to the API key',
    ({ apiKey, expectedEnv }) => {
      $.auth.data.apiKey = apiKey

      expect(getPostmanEnv($)).toStrictEqual(expectedEnv)
    },
  )

  it('throws an error if there is an unrecognized API key', () => {
    $.auth.data.apiKey = 'some_weird_key'
    expect(() => getPostmanEnv($)).toThrow('Unsupported postman environment')
  })
})

describe('Postman SMS request error handler', () => {
  let $: IGlobalVariable

  beforeEach(() => {
    $ = {
      app: {
        name: 'postman-sms',
      },
      step: {
        position: 2,
      },
    } as unknown as IGlobalVariable
  })

  afterEach(() => {
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  describe('HTTP 429 (Too Many Requests)', () => {
    it('throws an internal `step` RetriableError with default delay when retry-after header is missing', async () => {
      const error = makeHttpError({
        message: 'Request failed with status code 429',
        status: 429,
      })

      await expect(requestErrorHandler!($, error)).rejects.toThrow(
        RetriableError,
      )
      await expect(requestErrorHandler!($, error)).rejects.toMatchObject({
        delayType: 'step',
        delayInMs: 3000,
        kind: 'internal',
      })
    })
  })

  describe('HTTP 400 with parameter_invalid', () => {
    it('throws StepError with campaign template setup message', async () => {
      const error = makeHttpError({
        message: 'Request failed with status code 400',
        status: 400,
        data: {
          error: {
            code: 'parameter_invalid',
          },
        },
      })

      await expect(requestErrorHandler!($, error)).rejects.toThrow(StepError)
      await expect(requestErrorHandler!($, error)).rejects.toMatchObject({
        message: expect.stringContaining(
          '"name":"Campaign template was not set up correctly"',
        ),
        kind: 'config',
      })
    })
  })
})

describe('Send SMS template values', () => {
  it('sends the message as the only template value, in English', async () => {
    const post = vi.fn<() => Promise<unknown>>().mockResolvedValue({
      data: { createdAt: '2024-01-29T17:39:35.574+08:00', id: 'message-id' },
    })

    const $ = {
      step: { parameters: { recipient: '6591234567', message: 'Hello' } },
      auth: {
        data: {
          screenName: 'Test campaign',
          campaignId: 'test-campaign',
          apiKey: 'key_live_test-key',
        },
      },
      http: { post },
      setActionItem: vi.fn<IGlobalVariable['setActionItem']>(),
    } as unknown as IGlobalVariable

    await sendSmsAction.run($)

    expect(post).toHaveBeenCalledWith(
      '/campaigns/:campaignId/messages',
      {
        recipient: '6591234567',
        language: 'english',
        values: { body: 'Hello' },
      },
      { urlPathParams: { campaignId: 'test-campaign' } },
    )
  })
})
