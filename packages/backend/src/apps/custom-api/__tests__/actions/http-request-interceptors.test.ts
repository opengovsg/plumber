import type { IGlobalVariable } from '@plumber/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import apps from '@/apps'
import createHttpClient from '@/helpers/http-client'
import { recordModelQueries } from '@/test/record-queries'
import type { QueryRecording } from '@/test/record-queries'

import makeRequestAction from '../../actions/http-request'
import {
  DISALLOWED_IP_RESOLVED_ERROR,
  RECURSIVE_WEBHOOK_ERROR,
} from '../../common/constants'

const CF_REDIRECTION_WORKER_FOR_UNIT_TESTS =
  'https://http-request-unit-tester.plumber-wrench.workers.dev'

// Loading the app through @/apps avoids the custom-api -> Step -> @/apps import cycle.
const app = apps['custom-api']
const STEP_ID = 'herp-derp'

describe('http request interceptors', () => {
  let $: IGlobalVariable
  let stepQueries: QueryRecording

  beforeEach(() => {
    // The action reads the step's config (custom timeout) before each request.
    stepQueries = recordModelQueries(({ statement, bindings }) =>
      statement.startsWith('select steps.* from steps') &&
      bindings.includes(STEP_ID)
        ? { rows: [{ id: STEP_ID, config: {} }] }
        : undefined,
    )

    $ = {
      auth: {
        set: vi.fn<IGlobalVariable['auth']['set']>(),
        data: {},
      },
      step: {
        id: STEP_ID,
        appKey: 'webhook',
        key: 'catchRawWebhook',
        position: 2,
        parameters: {
          url: CF_REDIRECTION_WORKER_FOR_UNIT_TESTS,
        },
        version: 1,
      },
      setActionItem: vi.fn<IGlobalVariable['setActionItem']>(),
      app,
    } as unknown as IGlobalVariable
    $.http = createHttpClient({
      $,
      baseURL: app.apiBaseUrl,
      beforeRequest: app.beforeRequest ?? [],
      requestErrorHandler: app.requestErrorHandler,
    })
  })

  afterEach(() => {
    stepQueries.restore()
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  it.each([
    'http://staging.plumber.gov.sg/webhooks/abc-def-123',
    'https://www.plumber.gov.sg/webhooks/abc-def-123',
    'https://plumber.gov.sg:443/webhooks/abc-def-123',
    'HTTPS://PLUMBER.GOV.SG/WEBHOOKS/ABC-DEF-123',
    'HtTpS://WwW.PluMbEr.GoV.Sg:443/WeBHoOkS/AbC-DeF-123',
    'http://beta.plumber.gov.sg',
  ])('should prevent recursive URLS', async (url: string) => {
    $.step.parameters.method = 'GET'
    $.step.parameters.url = url
    await expect(makeRequestAction.run!($)).rejects.toThrow(
      RECURSIVE_WEBHOOK_ERROR,
    )
  })

  it('should allow not recursive URL', async () => {
    $.step.parameters.method = 'GET'
    $.step.parameters.url = 'https://mock.codes/200'
    await expect(makeRequestAction.run!($)).resolves.toBeUndefined()
  })

  it.each([
    'http://169.254.170.2/v2/stats',
    'http://169.254.169.254/latest/meta-data/iam/security-credentials',
    'http://localhost:3001',
    'http://127.0.0.1:8080',
    'http://192.168.0.1',
  ])('should prevent internal IPs', async (url: string) => {
    $.step.parameters.method = 'GET'
    $.step.parameters.url = url
    await expect(makeRequestAction.run!($)).rejects.toThrow(
      DISALLOWED_IP_RESOLVED_ERROR,
    )
  })

  it.each([
    'http://74.125.141.101', // google
  ])('should allow external IP', async (ip) => {
    $.step.parameters.method = 'GET'
    $.step.parameters.url = ip
    await expect(makeRequestAction.run!($)).resolves.toBeUndefined()
  })

  describe('interceptors should be called when following redirects', () => {
    afterEach(() => {
      vi.clearAllMocks()
      vi.restoreAllMocks()
    })

    it.each([
      'http://staging.plumber.gov.sg/webhooks/abc-def-123',
      'https://www.plumber.gov.sg/webhooks/abc-def-123',
      'https://plumber.gov.sg:443/webhooks/abc-def-123',
      'HTTPS://PLUMBER.GOV.SG/WEBHOOKS/ABC-DEF-123',
      'HtTpS://WwW.PluMbEr.GoV.Sg:443/WeBHoOkS/AbC-DeF-123',
      'http://beta.plumber.gov.sg',
    ])('should prevent recursive URLS', async (url: string) => {
      $.step.parameters.method = 'GET'
      $.step.parameters.data = JSON.stringify({
        statusCode: 301,
        redirectTo: url,
      })
      await expect(makeRequestAction.run!($)).rejects.toThrow(
        RECURSIVE_WEBHOOK_ERROR,
      )
    })

    it.each([
      'http://169.254.170.2/v2/stats',
      'http://169.254.169.254/latest/meta-data/iam/security-credentials',
      'http://localhost:3001',
      'http://127.0.0.1:8080',
      'http://192.168.0.1',
    ])('should prevent internal IPs during redirects', async (url: string) => {
      $.step.parameters.method = 'POST'
      $.step.parameters.data = JSON.stringify({
        statusCode: 307,
        redirectTo: url,
      })
      await expect(makeRequestAction.run!($)).rejects.toThrow(
        DISALLOWED_IP_RESOLVED_ERROR,
      )
    })
  })
})
