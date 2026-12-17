// Avoid cyclic imports when importing postmanSmsApp
import '@/apps'
import type { IActionJobData, IGlobalVariable } from '@plumber/types'
import { AxiosHeaders } from 'axios'
import type { AxiosAdapter, CreateAxiosDefaults } from 'axios'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import RetriableError, { DEFAULT_DELAY_MS } from '@/errors/retriable-error'
import globalVariable from '@/helpers/global-variable'
import { recordModelQueries } from '@/test/record-queries'
import type { QueryRecording } from '@/test/record-queries'

import postmanSmsApp from '../'
import { PostmanEnv } from '../common/constants'

const MOCK_STEP = {
  id: 'test-flow-id',
  connectionId: 'test-connection-id',
}

const mocks = vi.hoisted(() => ({
  axiosRequestAdapter: vi.fn<AxiosAdapter>((requestConfig) =>
    Promise.resolve({
      data: {
        createdAt: '2024-01-29T17:39:35.574+08:00',
        id: 'test-message-id',
      },
      status: 200,
      statusText: 'OK',
      headers: {},
      config: requestConfig,
    }),
  ),
  getPostmanEnv: vi.fn<($: IGlobalVariable) => PostmanEnv>(
    () => PostmanEnv.Test,
  ),
}))

// The real authDataSchema parses this connection data.
const AUTH_DATA = {
  screenName: 'Test campaign',
  campaignId: 'test-campaign',
  apiKey: 'test-api-key',
}

vi.mock('../common/get-postman-env', () => ({
  default: mocks.getPostmanEnv,
}))

vi.mock('axios', async (importOriginal) => {
  const actualAxios = await importOriginal<typeof import('axios')>()

  // Real adapters reject a non-2xx response. Without this, a mocked 429 resolves and skips requestErrorHandler.
  const settleLikeRealAdapter: AxiosAdapter = async (requestConfig) => {
    const response = await mocks.axiosRequestAdapter(requestConfig)

    if (requestConfig.validateStatus?.(response.status) === false) {
      throw new actualAxios.AxiosError(
        `Request failed with status code ${response.status}`,
        actualAxios.AxiosError.ERR_BAD_REQUEST,
        requestConfig,
        null,
        response,
      )
    }

    return response
  }

  const mockCreate: typeof actualAxios.create = (
    createConfig?: CreateAxiosDefaults,
  ) =>
    actualAxios.create({
      ...createConfig,
      adapter: settleLikeRealAdapter,
    })

  return {
    ...actualAxios,
    default: {
      ...actualAxios,
      create: mockCreate,
    },
  }
})

describe('Postman SMS app', () => {
  let $: IGlobalVariable

  let stepQueries: QueryRecording | undefined

  beforeEach(async () => {
    $ = await globalVariable({
      connection: undefined,
      app: postmanSmsApp,
    })
    $.auth.data = { ...AUTH_DATA }
  })

  afterEach(() => {
    stepQueries?.restore()
    stepQueries = undefined
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  it.each([
    {
      env: PostmanEnv.Test,
      expectedBaseUrl: 'https://test.postman.gov.sg/api/v2',
    },
    {
      env: PostmanEnv.Prod,
      expectedBaseUrl: 'https://postman.gov.sg/api/v2',
    },
  ])('uses the correct API URL', async ({ env, expectedBaseUrl }) => {
    mocks.getPostmanEnv.mockReturnValue(env)

    await $.http.get('localhost')

    expect(mocks.axiosRequestAdapter).toHaveBeenLastCalledWith(
      expect.objectContaining({
        baseURL: expectedBaseUrl,
      }),
    )
  })

  it('adds the API key within the connection for outgoing requests', async () => {
    $.auth.data = { ...AUTH_DATA, apiKey: 'my-api-key' }

    await $.http.get('localhost')

    expect(mocks.axiosRequestAdapter).toHaveBeenLastCalledWith(
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: 'Bearer my-api-key',
        }),
      }),
    )
  })

  it('sets the job group to the connection ID', async () => {
    stepQueries = recordModelQueries(({ statement, bindings }) =>
      statement.startsWith('select steps.* from steps') &&
      bindings.includes(MOCK_STEP.id)
        ? {
            rows: [{ id: MOCK_STEP.id, connection_id: MOCK_STEP.connectionId }],
          }
        : undefined,
    )

    const jobData: IActionJobData = {
      flowId: 'test-flow-id',
      stepId: MOCK_STEP.id,
      executionId: 'test-execution-id',
    }

    const { id: groupId } =
      (await postmanSmsApp.queue!.getGroupConfigForJob!(jobData))!

    expect(groupId).toStrictEqual(MOCK_STEP.connectionId)
  })

  it('Throws a step delayed RetriableError if any Postman call responds with a HTTP 429', async () => {
    mocks.axiosRequestAdapter.mockImplementation(async (requestConfig) => ({
      data: {},
      status: 429,
      statusText: 'Too Many Requests',
      headers: {
        'retry-after': 42,
      },
      config: requestConfig,
    }))

    const error: unknown = await $.http
      .get('localhost')
      .catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(RetriableError)
    expect(error).toMatchObject({ delayType: 'step', delayInMs: 42_000 })
  })

  it('Throws a step delayed RetriableError with default delay if any Postman call responds with a HTTP 429 without retry-after', async () => {
    mocks.axiosRequestAdapter.mockResolvedValue({
      data: {},
      status: 429,
      statusText: 'Too Many Requests',
      headers: {},
      config: { headers: new AxiosHeaders() },
    })

    const error: unknown = await $.http
      .get('localhost')
      .catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(RetriableError)
    expect(error).toMatchObject({
      delayType: 'step',
      delayInMs: DEFAULT_DELAY_MS,
    })
  })
})
