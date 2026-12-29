import type { NextFunction, Request, Response } from 'express'
import type { MockInstance } from 'vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import User from '@/models/user'
import { buildExpressResponse } from '@/test/express-response'

import router from '../connections'

const mocks = vi.hoisted(() => ({
  listConnectionsService:
    vi.fn<
      (typeof import('@/services/mcp/list-connections'))['listConnectionsService']
    >(),
  listDatabricksConnectionsForNewStep:
    vi.fn<
      (typeof import('@/apps/databricks/auth/list-for-new-step'))['listDatabricksConnectionsForNewStep']
    >(),
}))

vi.mock('@/services/mcp/list-connections', () => ({
  listConnectionsService: mocks.listConnectionsService,
}))

// The route's auth guard lives beside the GraphQL context setter. Loading the
// real setter pulls in the whole model layer and blows the first test's timeout.
vi.mock('@/helpers/authentication', () => ({
  setCurrentUserContext:
    vi.fn<
      (typeof import('@/helpers/authentication'))['setCurrentUserContext']
    >(),
}))

vi.mock('@/apps/databricks/auth/list-for-new-step', () => ({
  listDatabricksConnectionsForNewStep:
    mocks.listDatabricksConnectionsForNewStep,
}))

// The handlers under test never call next.
const noopNext: NextFunction = () => {
  throw new Error('next should not be called')
}

const executeGetHandler = (req: Request, res: Response) => {
  const getHandler = router.stack.find((layer) =>
    layer.route?.stack.some((routeLayer) => routeLayer.method === 'get'),
  )?.route?.stack[0]?.handle

  if (!getHandler) {
    throw new Error('GET handler not found in connections router')
  }

  return getHandler(req, res, noopNext)
}

describe('GET /api/connections', () => {
  let mockReq: Request
  let mockRes: Response
  let resStatus: MockInstance<Response['status']>
  let resJson: MockInstance<Response['json']>

  beforeEach(() => {
    vi.clearAllMocks()
    mockRes = buildExpressResponse()
    mockReq = mockRes.req
    mockReq.query = { appKey: 'formsg' }
    mockReq.context = {
      req: mockReq,
      res: mockRes,
      currentUser: User.fromJson({
        id: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
        email: 'test@gov.sg',
      }),
      isAdminOperation: false,
    }
    resStatus = vi.spyOn(mockRes, 'status')
    resJson = vi.spyOn(mockRes, 'json')
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.resetModules()
  })

  it('returns connections mapped to { name, value } shape', async () => {
    mocks.listConnectionsService.mockResolvedValue([
      { id: 'conn-1', appKey: 'formsg', verified: true, label: 'My FormSG' },
      {
        id: 'conn-2',
        appKey: 'formsg',
        verified: false,
        label: 'Other FormSG',
      },
    ])

    await executeGetHandler(mockReq, mockRes)

    expect(mocks.listConnectionsService).toHaveBeenCalledWith(
      mockReq.context?.currentUser,
      'formsg',
    )
    expect(resJson).toHaveBeenCalledWith({
      data: [
        { name: 'My FormSG', value: 'conn-1' },
        { name: 'Other FormSG', value: 'conn-2' },
      ],
    })
  })

  it('uses the new-step list for databricks and leaves other apps on the shared list', async () => {
    mockReq.query = { appKey: 'databricks' }
    mocks.listDatabricksConnectionsForNewStep.mockResolvedValue([
      {
        id: 'new-1',
        appKey: 'databricks',
        verified: false,
        label: 'Schema',
      },
    ])

    await executeGetHandler(mockReq, mockRes)

    expect(mocks.listDatabricksConnectionsForNewStep).toHaveBeenCalledWith(
      mockReq.context?.currentUser,
    )
    expect(mocks.listConnectionsService).not.toHaveBeenCalled()
    expect(resJson).toHaveBeenCalledWith({
      data: [{ name: 'Schema', value: 'new-1' }],
    })
  })

  it('returns 400 when appKey is missing', async () => {
    mockReq.query = {}

    await executeGetHandler(mockReq, mockRes)

    expect(resStatus).toHaveBeenCalledWith(400)
    expect(resJson).toHaveBeenCalledWith(
      expect.objectContaining({ error: 'Invalid request' }),
    )
  })

  it('returns 400 when appKey is empty string', async () => {
    mockReq.query = { appKey: '' }

    await executeGetHandler(mockReq, mockRes)

    expect(resStatus).toHaveBeenCalledWith(400)
  })

  it('returns 500 when service throws', async () => {
    mocks.listConnectionsService.mockRejectedValue(new Error('DB error'))

    await executeGetHandler(mockReq, mockRes)

    expect(resStatus).toHaveBeenCalledWith(500)
    expect(resJson).toHaveBeenCalledWith({
      error: 'Internal server error',
    })
  })
})
