// Avoid cyclic imports when importing m365ExcelApp
import '@/apps'
import type { IGlobalVariable } from '@plumber/types'
import type { AxiosAdapter } from 'axios'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { M365TenantKey } from '@/config/app-env-vars/m365'
import createHttpClient from '@/helpers/http-client'
import type { IHttpClient } from '@/helpers/http-client'

import m365ExcelApp from '../..'
import { MS_GRAPH_OAUTH_BASE_URL } from '../../common/constants'

const mocks = vi.hoisted(() => ({
  // The axios adapter, so each test can read the request config it received.
  axiosRequestConfigSpy: vi.fn<AxiosAdapter>((config) =>
    Promise.resolve({
      data: 'test-data',
      status: 200,
      statusText: 'OK',
      headers: {},
      config,
    }),
  ),
  getAccessToken: vi.fn<
    (typeof import('../../common/oauth/token-cache'))['getAccessToken']
  >(() => Promise.resolve('test-access-token')),
  logInfo: vi.fn<(typeof import('@/helpers/logger'))['default']['info']>(),
}))

vi.mock(import('axios'), async (importOriginal) => {
  const actualAxios = await importOriginal<typeof import('axios')>()

  const mockCreate: typeof actualAxios.default.create = (createConfig) =>
    actualAxios.default.create({
      ...createConfig,
      adapter: mocks.axiosRequestConfigSpy,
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
    info: mocks.logInfo,
  },
}))

vi.mock(import('@/config/app-env-vars/m365'), () => ({
  M365_EXCEL_INTERVAL_BETWEEN_ACTIONS_MS: 1000,
  // Every tenant key passes, so the test tenant reaches the token cache.
  isM365TenantKey: vi.fn<
    (typeof import('@/config/app-env-vars/m365'))['isM365TenantKey']
  >((_key): _key is M365TenantKey => true),
}))

vi.mock(import('../../common/oauth/token-cache'), () => ({
  getAccessToken: mocks.getAccessToken,
}))

describe('M365 before request interceptors', () => {
  let http: IHttpClient

  beforeEach(() => {
    const $ = {
      auth: {
        data: {
          tenantKey: 'test-tenant',
        },
      },
      flow: {
        id: 'test-flow-id',
      },
      step: {
        id: 'test-step-id',
      },
      execution: {
        id: 'test-exec-id',
      },
    } as unknown as IGlobalVariable

    http = createHttpClient({
      $,
      baseURL: 'http://localhost/mock-m365-graph-api',
      beforeRequest: m365ExcelApp.beforeRequest!,
      requestErrorHandler: undefined,
    })
  })

  afterEach(() => {
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  it('logs Graph API usage', async () => {
    await http.get('/test-url')

    expect(mocks.logInfo).toHaveBeenCalledWith('Making request to MS Graph', {
      event: 'm365-ms-graph-request',
      tenant: 'test-tenant',
      baseUrl: 'http://localhost/mock-m365-graph-api',
      urlPath: '/test-url',
      flowId: 'test-flow-id',
      stepId: 'test-step-id',
      executionId: 'test-exec-id',
    })
  })

  it('adds auth token for non-OAuth requests', async () => {
    await http.get('/test-url')

    expect(mocks.axiosRequestConfigSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: 'Bearer test-access-token',
        }),
      }),
    )
  })

  it('does not add auth token for non-OAuth requests', async () => {
    await http.get('/re-auth', { baseURL: MS_GRAPH_OAUTH_BASE_URL })
    expect(mocks.getAccessToken).not.toHaveBeenCalled()
  })
})
