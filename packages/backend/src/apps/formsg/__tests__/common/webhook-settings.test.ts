import type { IGlobalVariable, IHttpClient } from '@plumber/types'
import type { AxiosError } from 'axios'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import apps from '@/apps'
import HttpError from '@/errors/http'

import {
  FORMSG_WEBHOOK_REGISTRATION_MESSAGE,
  FORMSG_WEBHOOK_VERIFICATION_MESSAGE,
  registerWebhookUrl,
  verifyWebhookUrl,
} from '../../common/webhook-settings'

describe('formsg webhook registration', () => {
  let $: IGlobalVariable

  // Reset global variable
  beforeEach(() => {
    $ = {
      auth: {
        set: vi.fn<IGlobalVariable['auth']['set']>(),
        data: {
          formId: '6443b3ce39eb170011772f98',
        },
      },
      webhookUrl:
        'https://plumber.gov.sg/webhooks/f3a8b2d5-b62a-46ae-a419-4696bd92c3ff',
      http: {
        post: vi.fn<IHttpClient['post']>(),
        patch: vi.fn<IHttpClient['patch']>(),
      } as unknown as IHttpClient, // deliberately cast,
      user: {
        id: 'abc-def',
        email: 'tester@open.gov.sg',
        createdAt: `${Date.now()}`,
        updatedAt: `${Date.now()}`,
      },
      app: apps.formsg,
    } as unknown as IGlobalVariable
  })

  // Reset each mock after tests
  afterEach(() => {
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  describe('verify webhook url', () => {
    it('should return success if webhook url is already set', async () => {
      $.http.post = vi.fn<IHttpClient['post']>().mockResolvedValueOnce({
        data: {
          webhook: {
            url: $.webhookUrl,
          },
        },
      })
      await expect(verifyWebhookUrl($)).resolves.toStrictEqual({
        registrationVerified: true,
        message: FORMSG_WEBHOOK_VERIFICATION_MESSAGE.VERIFIED,
      })
    })

    it('should return false if webhook url is not set', async () => {
      $.http.post = vi.fn<IHttpClient['post']>().mockResolvedValueOnce({
        data: {
          webhook: {
            url: '',
          },
        },
      })
      await expect(verifyWebhookUrl($)).resolves.toStrictEqual({
        registrationVerified: false,
        message: undefined,
      })
    })

    it('should return false if webhook url is set to another pipe', async () => {
      $.http.post = vi.fn<IHttpClient['post']>().mockResolvedValueOnce({
        data: {
          webhook: {
            url: 'https://plumber.gov.sg/webhooks/something-else',
          },
        },
      })
      await expect(verifyWebhookUrl($)).resolves.toStrictEqual({
        registrationVerified: false,
        message: FORMSG_WEBHOOK_VERIFICATION_MESSAGE.ANOTHER_PIPE,
      })
    })

    it('should return false if webhook url is set to another non-pipe url', async () => {
      $.http.post = vi.fn<IHttpClient['post']>().mockResolvedValueOnce({
        data: {
          webhook: {
            url: 'https://webhook.site/123',
          },
        },
      })
      await expect(verifyWebhookUrl($)).resolves.toStrictEqual({
        registrationVerified: false,
        message: FORMSG_WEBHOOK_VERIFICATION_MESSAGE.ANOTHER_ENDPOINT,
      })
    })

    it('should return false if an error occurs', async () => {
      const error = {
        response: {
          status: 500,
        },
      } as AxiosError

      $.http.post = vi
        .fn<IHttpClient['post']>()
        .mockRejectedValueOnce(new HttpError(error))
      await expect(verifyWebhookUrl($)).resolves.toStrictEqual({
        registrationVerified: false,
        message: FORMSG_WEBHOOK_VERIFICATION_MESSAGE.ERROR,
      })
    })

    it('should return false with err msg if user is not owner or editor', async () => {
      const error403 = {
        response: {
          status: 403,
        },
      } as AxiosError

      $.http.post = vi
        .fn<IHttpClient['post']>()
        .mockRejectedValueOnce(new HttpError(error403))
      await expect(verifyWebhookUrl($)).resolves.toStrictEqual({
        registrationVerified: false,
        message: FORMSG_WEBHOOK_VERIFICATION_MESSAGE.UNAUTHORIZED,
      })
    })

    it('should return false if user is not a registered formsg user', async () => {
      const error422 = {
        response: {
          status: 422,
        },
      } as AxiosError

      $.http.post = vi
        .fn<IHttpClient['post']>()
        .mockRejectedValueOnce(new HttpError(error422))
      await expect(verifyWebhookUrl($)).resolves.toStrictEqual({
        registrationVerified: false,
        message: FORMSG_WEBHOOK_VERIFICATION_MESSAGE.USER_NOT_FOUND,
      })
    })
  })

  describe('register webhook url', () => {
    it('should resolve if webhook is set correctly', async () => {
      $.http.patch = vi.fn<IHttpClient['patch']>().mockResolvedValueOnce({
        data: {
          webhook: {
            url: $.webhookUrl,
            isRetryEnabled: true,
          },
        },
      })
      await expect(registerWebhookUrl($)).resolves.toBeUndefined()
    })

    it('should resolve if patch endpoint fails', async () => {
      $.http.patch = vi.fn<IHttpClient['patch']>().mockRejectedValueOnce({
        response: {
          status: 400,
        },
      })
      await expect(registerWebhookUrl($)).rejects.toThrow()
    })

    it('should reject if user is not owner or editor', async () => {
      const error403 = {
        response: {
          status: 403,
        },
      } as AxiosError

      $.http.patch = vi
        .fn<IHttpClient['patch']>()
        .mockRejectedValueOnce(new HttpError(error403))
      await expect(registerWebhookUrl($)).rejects.toThrow(
        FORMSG_WEBHOOK_REGISTRATION_MESSAGE.UNAUTHORIZED,
      )
    })

    it('should reject if user is not a registered formsg user', async () => {
      const error422 = {
        response: {
          status: 422,
        },
      } as AxiosError

      $.http.patch = vi
        .fn<IHttpClient['patch']>()
        .mockRejectedValueOnce(new HttpError(error422))
      await expect(registerWebhookUrl($)).rejects.toThrow(
        FORMSG_WEBHOOK_REGISTRATION_MESSAGE.USER_NOT_FOUND,
      )
    })
  })
})
