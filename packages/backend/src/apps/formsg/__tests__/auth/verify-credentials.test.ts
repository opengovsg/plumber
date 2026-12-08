import type { IGlobalVariable, IHttpClient } from '@plumber/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import apps from '@/apps'

import {
  parseFormIdFormat,
  parseSecretKeyFormat,
  verifyFormCreds,
} from '../../auth/verify-credentials'

const mocks = vi.hoisted(() => ({
  // note: do not mock implementation here as it does not reset for each test
  cryptoValid:
    vi.fn<
      ReturnType<
        (typeof import('@opengovsg/formsg-sdk'))['default']
      >['crypto']['valid']
    >(),
}))

vi.mock(import('@opengovsg/formsg-sdk'), () => ({
  default: () => ({
    crypto: {
      valid: mocks.cryptoValid,
    },
  }),
}))

describe('verify credentials', () => {
  let $: IGlobalVariable

  // Reset global variable
  beforeEach(() => {
    $ = {
      auth: {
        set: vi.fn<IGlobalVariable['auth']['set']>(),
        data: {
          formId: '6443b3ce39eb170011772f98',
          privateKey: '/vuJ3+VUF0WOmAAdtg6g0YLa0Eh9WkRsaJ2UWLs+waQ=',
        },
      },
      http: {
        get: vi.fn<IHttpClient['get']>().mockResolvedValue({
          data: {
            form: {
              title: 'Test Form',
              publicKey: 'public key',
            },
          },
        }),
      } as unknown as IHttpClient, // deliberately cast
      app: apps.formsg,
    } as unknown as IGlobalVariable
  })

  // Reset each mock after tests
  afterEach(() => {
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  describe('verify secret key format', () => {
    it('should throw error if secret key is of invalid format', () => {
      $.auth.data.privateKey = 'invalid string'
      expect(() => parseSecretKeyFormat($)).toThrow('Invalid secret key format')
    })

    it('should not throw error if secret key is of valid format', () => {
      expect(parseSecretKeyFormat($)).toBe($.auth.data.privateKey)
    })
  })

  describe('verify form id format', () => {
    it('should accept a valid form id', () => {
      expect(parseFormIdFormat($)).toBe($.auth.data.formId)
    })

    it.each([
      'https://form.gov.sg/',
      'https://www.form.gov.sg/',
      'https://stg.form.gov.sg/',
      'form.gov.sg/',
      'www.form.gov.sg/',
      'stg.form.gov.sg/admin/',
    ])('should accept a valid form url (%s)', (url) => {
      const { formId } = $.auth.data
      $.auth.data.formId = url + formId
      expect(parseFormIdFormat($)).toBe(formId)
    })

    it('should throw an error if invalid form url', () => {
      const { formId } = $.auth.data
      $.auth.data.formId = `https://firm.gov.sg/${formId}`
      expect(() => parseFormIdFormat($)).toThrow('Invalid form url')
    })

    it('should throw an error if invalid form url', () => {
      const { formId } = $.auth.data
      $.auth.data.formId = `https://firm.gov.sg/${formId}`
      expect(() => parseFormIdFormat($)).toThrow('Invalid form url')
    })
  })

  describe('verify form creds', () => {
    it('should accept valid form creds', async () => {
      mocks.cryptoValid.mockReturnValueOnce(true)
      await expect(
        verifyFormCreds(
          $,
          $.auth.data.formId as string,
          $.auth.data.privateKey as string,
          'prod',
        ),
      ).resolves.toBeUndefined()
      expect($.auth.set).toHaveBeenCalledWith({
        screenName: '6443b3ce39eb170011772f98 - Test Form',
        env: 'prod',
      })
    })

    it('should throw an error if form is not public', async () => {
      $.http.get = vi.fn<IHttpClient['get']>().mockRejectedValueOnce({
        response: {
          status: 404,
          data: {
            isPageFound: true,
          },
        },
      })
      await expect(
        verifyFormCreds(
          $,
          $.auth.data.formId as string,
          $.auth.data.privateKey as string,
          'prod',
        ),
      ).rejects.toThrow('Ensure form is public')
    })

    it('should throw an error if form is not found', async () => {
      $.http.get = vi.fn<IHttpClient['get']>().mockRejectedValueOnce({
        response: {
          status: 404,
        },
      })
      await expect(
        verifyFormCreds(
          $,
          $.auth.data.formId as string,
          $.auth.data.privateKey as string,
          'prod',
        ),
      ).rejects.toThrow('Unable to fetch form. Form might not exist.')
    })

    it('should throw an error if form is not storage mode', async () => {
      $.http.get = vi.fn<IHttpClient['get']>().mockResolvedValueOnce({
        data: {
          form: {
            title: 'Test Form',
          },
        },
      })
      await expect(
        verifyFormCreds(
          $,
          $.auth.data.formId as string,
          $.auth.data.privateKey as string,
          'prod',
        ),
      ).rejects.toThrow('Form is not a storage mode form')
    })

    it('should throw an error if form secret key does not match public key', async () => {
      mocks.cryptoValid.mockReturnValueOnce(false)
      await expect(
        verifyFormCreds(
          $,
          $.auth.data.formId as string,
          $.auth.data.privateKey as string,
          'prod',
        ),
      ).rejects.toThrow('Invalid secret key')
    })
  })
})
