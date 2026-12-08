import formsgSdk from '@opengovsg/formsg-sdk'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { IGlobalVariable } from '@/../../types'

import { getSdk, parseFormEnv, parseFormIdAsUrl } from '../../common/form-env'

vi.mock('@opengovsg/formsg-sdk', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@opengovsg/formsg-sdk')>()

  return { ...actual, default: vi.fn<typeof actual.default>(actual.default) }
})

// form-env builds both SDKs at import, so look up the one built for each mode.
const sdkBuiltFor = (mode: 'production' | 'staging') => {
  const { calls, results } = vi.mocked(formsgSdk).mock
  const index = calls.findIndex(([options]) => options?.mode === mode)

  return results[index]?.value
}

describe('Form environment handling', () => {
  describe(parseFormIdAsUrl, () => {
    it.each([
      'https://form.gov.sg/topkek',
      'http://stg.form.gov.sg/hmmm',
      'form.gov.sg/1234',
      'www.form.gov.sg/',
      'uat.form.gov.sg',
      'uat.form.gov.sg/abcd-1234/cup-of-tea',
      'https://stg.form.gov.sg/url%20encoded%20stuff?query=1234',
    ])('returns the URL object for valid URLs (%s)', (rawUrl) => {
      expect(parseFormIdAsUrl(rawUrl)).toBeInstanceOf(URL)
    })

    it.each(['https://firm.gov.sg', 'not a url', 'httpform.gov.sg', ''])(
      'returns null on invalid URLs (%s)',
      (rawUrl) => {
        expect(parseFormIdAsUrl(rawUrl)).toBeNull()
      },
    )
  })

  describe(parseFormEnv, () => {
    let $: IGlobalVariable

    beforeEach(() => {
      $ = {
        auth: {
          data: {},
        },
      } as unknown as IGlobalVariable
    })

    it.each([
      { formId: '95967305e41b75001293e70c', expectedEnv: 'prod' },
      {
        formId: 'https://form.gov.sg/95967305e41b75001293e70c',
        expectedEnv: 'prod',
      },
      {
        formId: 'https://www.form.gov.sg/95967305e41b75001293e70c',
        expectedEnv: 'prod',
      },
      {
        formId: 'https://stg.form.gov.sg/95967305e41b75001293e70c',
        expectedEnv: 'stg',
      },
      {
        formId: 'https://uat.form.gov.sg/95967305e41b75001293e70c',
        expectedEnv: 'uat',
      },
    ])(
      'returns the appropriate form env when given a valid form ID ($formId = $expectedEnv)',
      ({ formId, expectedEnv }) => {
        $.auth.data.formId = formId
        expect(parseFormEnv($)).toStrictEqual(expectedEnv)
      },
    )

    it.each([
      // Non-string
      { formId: 1234, expectedError: /valid FormSG URL/u },
      // Too short
      { formId: 'asdf', expectedError: /FormSG URL is invalid/u },
      // Invalid FormSG URLs
      { formId: 'not a url', expectedError: /FormSG URL is invalid/u },
      {
        formId: 'http://firm.gov.sg/95967305e41b75001293e70c',
        expectedError: /FormSG URL is invalid/u,
      },
      {
        formId: 'httpsform.gov.sg/95967305e41b75001293e70c',
        expectedError: /FormSG URL is invalid/u,
      },
      // Unsupported envs
      {
        formId: 'https://some-new-env.form.gov.sg/95967305e41b75001293e70c',
        expectedError: /some-new-env FormSG environment is not supported yet/u,
      },
      {
        formId: 'https://uat-2.form.gov.sg/95967305e41b75001293e70c',
        expectedError: /uat-2 FormSG environment is not supported yet/u,
      },
    ])(
      'throws appropriate errors when the form id is invalid ($formId)',
      ({ formId, expectedError }) => {
        $.auth.data.formId = formId
        expect(() => parseFormEnv($)).toThrow(expectedError)
      },
    )
  })

  describe(getSdk, () => {
    it('returns prod sdk if the input environment is prod', () => {
      expect(getSdk('prod')).toBe(sdkBuiltFor('production'))
    })

    it.each(['stg', 'uat'] as const)(
      'returns staging sdk if the input environment is not prod',
      (env) => {
        expect(getSdk(env)).toBe(sdkBuiltFor('staging'))
      },
    )
  })
})
