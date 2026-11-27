// Avoid cyclic imports when importing m365ExcelApp
import '@/apps'
import type { IGlobalVariable } from '@plumber/types'
import { fromPartial } from '@total-typescript/shoehorn'
import type {
  AxiosPromise,
  CreateAxiosDefaults,
  InternalAxiosRequestConfig,
} from 'axios'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import createHttpClient from '@/helpers/http-client'
import type { IHttpClient } from '@/helpers/http-client'

import m365ExcelApp from '../..'
import { MS_GRAPH_OAUTH_BASE_URL } from '../../common/constants'

const mocks = vi.hoisted(() => ({
  axiosRequestConfigSpy: vi.fn(),
  getAccessToken: vi.fn(() => 'test-access-token'),
  logInfo: vi.fn(),
}))

vi.mock('axios', async (importOriginal) => {
  const actualAxios = await importOriginal<typeof import('axios')>()

  const mockCreate: typeof actualAxios.create = (
    createConfig?: CreateAxiosDefaults,
  ) =>
    actualAxios.create({
      ...createConfig,
      adapter: async (config: InternalAxiosRequestConfig): AxiosPromise => {
        mocks.axiosRequestConfigSpy(config)

        return {
          data: 'test-data',
          status: 200,
          statusText: 'OK',
          headers: {},
          config,
        }
      },
    })

  return {
    ...actualAxios,
    default: {
      ...actualAxios,
      create: mockCreate,
    },
  }
})

vi.mock('@/helpers/logger', () => ({
  default: {
    info: mocks.logInfo,
  },
}))

vi.mock('@/config/app-env-vars/m365', () => ({
  M365_EXCEL_INTERVAL_BETWEEN_ACTIONS_MS: 1000,
  isM365TenantKey: vi.fn(() => true),
}))

vi.mock('../../common/oauth/token-cache', () => ({
  getAccessToken: mocks.getAccessToken,
}))

describe('M365 before request interceptors', () => {
  let http: IHttpClient

  beforeEach(() => {
    const $ = fromPartial<IGlobalVariable>({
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
    })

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
