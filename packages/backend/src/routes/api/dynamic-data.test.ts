import { fromPartial } from '@total-typescript/shoehorn'
import axios from 'axios'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { UserFacingError } from '@/errors/user-facing-error'

const mocks = vi.hoisted(() => ({
  getDynamicDataService:
    vi.fn<
      (typeof import('@/services/mcp/get-dynamic-data'))['getDynamicDataService']
    >(),
  logError: vi.fn<(typeof import('@/helpers/logger'))['default']['error']>(),
}))

vi.mock(import('@/services/mcp/get-dynamic-data'), async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/mcp/get-dynamic-data')>()),
  getDynamicDataService: mocks.getDynamicDataService,
}))

vi.mock(import('@/helpers/logger'), () => ({
  default: {
    error: mocks.logError,
  },
}))

import {
  DynamicDataPrerequisiteError,
  getDynamicDataService,
} from '@/services/mcp/get-dynamic-data'

import router from './dynamic-data'

const STEP_ID = '11111111-1111-4111-8111-111111111111'

const makeReq = (body: Record<string, unknown>) => ({
  body,
  context: {
    currentUser: { id: 'user-1', email: 'test@example.com' },
  },
})

const makeRes = () => ({
  status: vi.fn().mockReturnThis(),
  json: vi.fn(),
})

const getHandler = () => router.stack[0].route!.stack[0].handle

describe('POST /api/dynamic-data', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('returns 400 for an invalid request body', async () => {
    const res = makeRes()
    const handler = getHandler()

    await handler(
      fromPartial<Parameters<typeof handler>[0]>(makeReq({})),
      fromPartial<Parameters<typeof handler>[1]>(res),
      vi.fn(),
    )

    expect(res.status).toHaveBeenCalledWith(400)
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ error: 'Invalid request' }),
    )
    expect(getDynamicDataService).not.toHaveBeenCalled()
    expect(mocks.logError).not.toHaveBeenCalled()
  })

  it('returns 400 when stepId is not a UUID', async () => {
    const res = makeRes()
    const handler = getHandler()

    await handler(
      fromPartial<Parameters<typeof handler>[0]>(
        makeReq({
          stepId: '(step ID for Step 3)',
          key: 'table',
        }),
      ),
      fromPartial<Parameters<typeof handler>[1]>(res),
      vi.fn(),
    )

    expect(res.status).toHaveBeenCalledWith(400)
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ error: 'Invalid request' }),
    )
    expect(getDynamicDataService).not.toHaveBeenCalled()
    expect(mocks.logError).not.toHaveBeenCalled()
  })

  it('returns 400 with the message when the service throws a UserFacingError', async () => {
    const error = new UserFacingError('Step not found')
    vi.mocked(getDynamicDataService).mockRejectedValue(error)
    const res = makeRes()
    const handler = getHandler()

    await handler(
      fromPartial<Parameters<typeof handler>[0]>(
        makeReq({ stepId: STEP_ID, key: 'table' }),
      ),
      fromPartial<Parameters<typeof handler>[1]>(res),
      vi.fn(),
    )

    expect(res.status).toHaveBeenCalledWith(400)
    expect(res.json).toHaveBeenCalledWith({ error: 'Step not found' })
    expect(mocks.logError).toHaveBeenCalledWith(
      'Failed to fetch dynamic data',
      {
        event: 'dynamic-data-error',
        stepId: STEP_ID,
        key: 'table',
        userId: 'user-1',
        error,
      },
    )
  })

  it('returns 400 with code prerequisite_missing for a DynamicDataPrerequisiteError', async () => {
    const error = new DynamicDataPrerequisiteError(
      "Missing required value for 'tableId'",
    )

    vi.mocked(getDynamicDataService).mockRejectedValue(error)
    const res = makeRes()
    const handler = getHandler()

    await handler(
      fromPartial<Parameters<typeof handler>[0]>(
        makeReq({ stepId: STEP_ID, key: 'table' }),
      ),
      fromPartial<Parameters<typeof handler>[1]>(res),
      vi.fn(),
    )

    expect(res.status).toHaveBeenCalledWith(400)
    expect(res.json).toHaveBeenCalledWith({
      error: "Missing required value for 'tableId'",
      code: 'prerequisite_missing',
    })
    expect(mocks.logError).toHaveBeenCalledWith(
      'Failed to fetch dynamic data',
      {
        event: 'dynamic-data-error',
        stepId: STEP_ID,
        key: 'table',
        userId: 'user-1',
        error,
      },
    )
  })

  it('returns 500 for an unexpected error', async () => {
    const error = new Error('boom')
    vi.mocked(getDynamicDataService).mockRejectedValue(error)
    const res = makeRes()
    const handler = getHandler()

    await handler(
      fromPartial<Parameters<typeof handler>[0]>(
        makeReq({ stepId: STEP_ID, key: 'table' }),
      ),
      fromPartial<Parameters<typeof handler>[1]>(res),
      vi.fn(),
    )

    expect(res.status).toHaveBeenCalledWith(500)
    expect(res.json).toHaveBeenCalledWith({ error: 'Internal server error' })
    expect(mocks.logError).toHaveBeenCalledWith(
      'Failed to fetch dynamic data',
      {
        event: 'dynamic-data-error',
        stepId: STEP_ID,
        key: 'table',
        userId: 'user-1',
        error,
      },
    )
  })

  it('logs an unexpected axios error and still returns a generic 500', async () => {
    const axiosError = new axios.AxiosError(
      'Request failed with status code 401',
      'ERR_BAD_REQUEST',
      {
        url: 'https://example.com/secret-path',
        headers: { Authorization: 'Bearer leaked-token' },
      } as never,
      undefined,
      {
        status: 401,
        statusText: 'Unauthorized',
        headers: {},
        config: {} as never,
        data: { access_token: 'leaked-token' },
      },
    )

    vi.mocked(getDynamicDataService).mockRejectedValue(axiosError)
    const res = makeRes()
    const handler = getHandler()

    await handler(
      fromPartial<Parameters<typeof handler>[0]>(
        makeReq({ stepId: STEP_ID, key: 'table' }),
      ),
      fromPartial<Parameters<typeof handler>[1]>(res),
      vi.fn(),
    )

    expect(res.status).toHaveBeenCalledWith(500)
    expect(res.json).toHaveBeenCalledWith({ error: 'Internal server error' })
    expect(mocks.logError).toHaveBeenCalledWith(
      'Failed to fetch dynamic data',
      {
        event: 'dynamic-data-error',
        stepId: STEP_ID,
        key: 'table',
        userId: 'user-1',
        error: axiosError,
      },
    )
  })

  it('returns 200 with the fetched data on success', async () => {
    const data = [{ name: 'Sheet 1', value: 'sheet-1' }]
    vi.mocked(getDynamicDataService).mockResolvedValue(data)
    const res = makeRes()
    const handler = getHandler()

    await handler(
      fromPartial<Parameters<typeof handler>[0]>(
        makeReq({
          stepId: STEP_ID,
          key: 'table',
          parameters: { spreadsheetId: 'abc' },
        }),
      ),
      fromPartial<Parameters<typeof handler>[1]>(res),
      vi.fn(),
    )

    expect(getDynamicDataService).toHaveBeenCalledWith({
      user: { id: 'user-1', email: 'test@example.com' },
      stepId: STEP_ID,
      key: 'table',
      parameters: { spreadsheetId: 'abc' },
    })
    expect(res.json).toHaveBeenCalledWith({ data })
    expect(mocks.logError).not.toHaveBeenCalled()
  })
})
