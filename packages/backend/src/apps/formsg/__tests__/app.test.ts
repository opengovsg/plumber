import type { IGlobalVariable } from '@plumber/types'
import { fromPartial } from '@total-typescript/shoehorn'
import type { AxiosPromise, CreateAxiosDefaults } from 'axios'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import apps from '@/apps'
import globalVariable from '@/helpers/global-variable'
import type Connection from '@/models/connection'

const mocks = vi.hoisted(() => ({
  axiosRequestAdapter: vi.fn(async (requestConfig): AxiosPromise => ({
    data: {
      submission: {},
    },
    status: 200,
    statusText: 'OK',
    headers: {},
    config: requestConfig,
  })),
  parseFormEnv: vi.fn<(typeof import('../common/form-env'))['parseFormEnv']>(),
  getApiBaseUrl:
    vi.fn<(typeof import('../common/form-env'))['getApiBaseUrl']>(),
}))

vi.mock('../common/form-env', () => ({
  parseFormEnv: mocks.parseFormEnv,
  getApiBaseUrl: mocks.getApiBaseUrl,
}))

vi.mock('axios', async (importOriginal) => {
  const actualAxios = await importOriginal<typeof import('axios')>()

  const mockCreate: typeof actualAxios.create = (
    createConfig?: CreateAxiosDefaults,
  ) =>
    actualAxios.create({
      ...createConfig,
      adapter: mocks.axiosRequestAdapter,
    })

  return {
    default: {
      ...actualAxios,
      create: mockCreate,
    },
  }
})

describe('FormSG app', () => {
  let $: IGlobalVariable

  beforeEach(async () => {
    $ = await globalVariable({
      connection: fromPartial<Connection>({
        formattedData: {},
      }),
      app: apps.formsg,
    })
  })

  afterEach(() => {
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  it('on each outgoing connection, sets the appropriate base API url for the form environment', async () => {
    mocks.parseFormEnv.mockReturnValue('stg')
    mocks.getApiBaseUrl.mockReturnValue('sample-mock-url')

    await $.http.get('localhost')

    expect(mocks.parseFormEnv).toHaveBeenCalled()
    expect(mocks.getApiBaseUrl).toHaveBeenCalledWith('stg')
    expect(mocks.axiosRequestAdapter).toHaveBeenLastCalledWith(
      expect.objectContaining({
        baseURL: 'sample-mock-url',
      }),
    )
  })
})
