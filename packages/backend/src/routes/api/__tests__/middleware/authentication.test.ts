import type { Request, Response } from 'express'
import type { MockInstance } from 'vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import User from '@/models/user'
import { buildExpressResponse } from '@/test/express-response'
import { runExpressMiddleware } from '@/test/run-express-middleware'
import type { UnauthenticatedContext } from '@/types/express/context'

import {
  blockAdminOperations,
  getAuthenticatedContext,
  requireAuthentication,
  setCurrentUserContext,
} from '../../middleware/authentication'

const mocks = vi.hoisted(() => ({
  setGraphQLContext:
    vi.fn<
      (typeof import('@/helpers/authentication'))['setCurrentUserContext']
    >(),
}))

vi.mock(import('@/helpers/authentication'), () => ({
  setCurrentUserContext: mocks.setGraphQLContext,
}))

const buildUser = (id: string, email: string): User =>
  User.fromDatabaseJson({ id, email })

describe('API Authentication Middleware', () => {
  let mockReq: Request
  let mockRes: Response
  let resStatus: MockInstance<Response['status']>
  let resJson: MockInstance<Response['json']>

  beforeEach(() => {
    mockRes = buildExpressResponse()
    mockReq = mockRes.req
    resStatus = vi.spyOn(mockRes, 'status')
    resJson = vi.spyOn(mockRes, 'json')
  })

  afterEach(() => {
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  describe(setCurrentUserContext, () => {
    it('should call GraphQL context function and attach context to request', async () => {
      const mockContext: UnauthenticatedContext = {
        req: mockReq,
        res: mockRes,
        currentUser: buildUser('test-user-id', 'test@plumber.gov.sg'),
        isAdminOperation: false,
      }

      mocks.setGraphQLContext.mockResolvedValueOnce(mockContext)

      const outcome = await runExpressMiddleware(
        setCurrentUserContext,
        mockReq,
        mockRes,
      )

      expect(mocks.setGraphQLContext).toHaveBeenCalledWith({
        req: mockReq,
        res: mockRes,
      })
      expect(mockReq.context).toStrictEqual(mockContext)
      expect(outcome).toStrictEqual({ nextCalls: 1, nextErrors: [] })
    })

    it('forwards a context creation failure to next', async () => {
      const error = new Error('lookup failed')
      mocks.setGraphQLContext.mockRejectedValueOnce(error)

      const outcome = await runExpressMiddleware(
        setCurrentUserContext,
        mockReq,
        mockRes,
      )

      expect(mockReq.context).toBeUndefined()
      expect(outcome).toStrictEqual({ nextCalls: 0, nextErrors: [error] })
    })

    it('should handle admin operations', async () => {
      const mockContext: UnauthenticatedContext = {
        req: mockReq,
        res: mockRes,
        currentUser: buildUser('admin-user-id', 'admin@plumber.gov.sg'),
        isAdminOperation: true,
      }

      mocks.setGraphQLContext.mockResolvedValueOnce(mockContext)

      const outcome = await runExpressMiddleware(
        setCurrentUserContext,
        mockReq,
        mockRes,
      )

      expect(mockReq.context?.isAdminOperation).toBe(true)
      expect(outcome).toStrictEqual({ nextCalls: 1, nextErrors: [] })
    })

    it('should attach context even when user is null', async () => {
      const mockContext: UnauthenticatedContext = {
        req: mockReq,
        res: mockRes,
        currentUser: null,
        isAdminOperation: false,
      }

      mocks.setGraphQLContext.mockResolvedValueOnce(mockContext)

      const outcome = await runExpressMiddleware(
        setCurrentUserContext,
        mockReq,
        mockRes,
      )

      expect(mockReq.context).toStrictEqual(mockContext)
      expect(mockReq.context?.currentUser).toBeNull()
      expect(outcome).toStrictEqual({ nextCalls: 1, nextErrors: [] })
    })
  })

  describe(requireAuthentication, () => {
    it('should call next() when user is authenticated', async () => {
      mockReq.context = {
        req: mockReq,
        res: mockRes,
        currentUser: buildUser('test-user-id', 'test@plumber.gov.sg'),
        isAdminOperation: false,
      }

      const outcome = await runExpressMiddleware(
        requireAuthentication,
        mockReq,
        mockRes,
      )

      expect(outcome).toStrictEqual({ nextCalls: 1, nextErrors: [] })
      expect(resStatus).not.toHaveBeenCalled()
      expect(resJson).not.toHaveBeenCalled()
    })

    it('should return 401 when context is undefined', async () => {
      mockReq.context = undefined

      const outcome = await runExpressMiddleware(
        requireAuthentication,
        mockReq,
        mockRes,
      )

      expect(resStatus).toHaveBeenCalledWith(401)
      expect(resJson).toHaveBeenCalledWith({
        error: 'Not Authorised!',
      })
      expect(outcome).toStrictEqual({ nextCalls: 0, nextErrors: [] })
    })

    it('should return 401 when currentUser is null', async () => {
      mockReq.context = {
        req: mockReq,
        res: mockRes,
        currentUser: null,
        isAdminOperation: false,
      }

      const outcome = await runExpressMiddleware(
        requireAuthentication,
        mockReq,
        mockRes,
      )

      expect(resStatus).toHaveBeenCalledWith(401)
      expect(resJson).toHaveBeenCalledWith({
        error: 'Not Authorised!',
      })
      expect(outcome).toStrictEqual({ nextCalls: 0, nextErrors: [] })
    })

    it('should allow admin operations through', async () => {
      mockReq.context = {
        req: mockReq,
        res: mockRes,
        currentUser: buildUser('admin-user-id', 'admin@plumber.gov.sg'),
        isAdminOperation: true,
      }

      const outcome = await runExpressMiddleware(
        requireAuthentication,
        mockReq,
        mockRes,
      )

      expect(outcome).toStrictEqual({ nextCalls: 1, nextErrors: [] })
      expect(resStatus).not.toHaveBeenCalled()
    })
  })

  describe(getAuthenticatedContext, () => {
    it('should return context when user is authenticated', () => {
      const mockContext = {
        req: mockReq,
        res: mockRes,
        currentUser: buildUser('test-user-id', 'test@plumber.gov.sg'),
        isAdminOperation: false,
      }

      mockReq.context = mockContext

      const result = getAuthenticatedContext(mockReq)

      expect(result).toStrictEqual(mockContext)
      expect(result.currentUser).toBeDefined()
      expect(result.currentUser.id).toBe('test-user-id')
    })

    it('should throw error when context is undefined', () => {
      mockReq.context = undefined

      expect(() => getAuthenticatedContext(mockReq)).toThrow(
        'User must be authenticated',
      )
    })

    it('should throw error when currentUser is null', () => {
      mockReq.context = {
        req: mockReq,
        res: mockRes,
        currentUser: null,
        isAdminOperation: false,
      }

      expect(() => getAuthenticatedContext(mockReq)).toThrow(
        'User must be authenticated',
      )
    })

    it('should return context for admin users', () => {
      const mockContext = {
        req: mockReq,
        res: mockRes,
        currentUser: buildUser('admin-user-id', 'admin@plumber.gov.sg'),
        isAdminOperation: true,
      }

      mockReq.context = mockContext

      const result = getAuthenticatedContext(mockReq)

      expect(result).toStrictEqual(mockContext)
      expect(result.isAdminOperation).toBe(true)
    })
  })

  describe(blockAdminOperations, () => {
    it('should block admin operations with 403', async () => {
      mockReq.context = {
        req: mockReq,
        res: mockRes,
        currentUser: buildUser('admin-user-id', 'admin@plumber.gov.sg'),
        isAdminOperation: true,
      }

      const outcome = await runExpressMiddleware(
        blockAdminOperations,
        mockReq,
        mockRes,
      )

      expect(resStatus).toHaveBeenCalledWith(403)
      expect(resJson).toHaveBeenCalledWith({
        error: 'Admin operations are read-only',
      })
      expect(outcome).toStrictEqual({ nextCalls: 0, nextErrors: [] })
    })

    it('should allow non-admin operations', async () => {
      mockReq.context = {
        req: mockReq,
        res: mockRes,
        currentUser: buildUser('user-id', 'user@example.com'),
        isAdminOperation: false,
      }

      const outcome = await runExpressMiddleware(
        blockAdminOperations,
        mockReq,
        mockRes,
      )

      expect(resStatus).not.toHaveBeenCalled()
      expect(resJson).not.toHaveBeenCalled()
      expect(outcome).toStrictEqual({ nextCalls: 1, nextErrors: [] })
    })

    it('should allow requests without context', async () => {
      mockReq.context = undefined

      const outcome = await runExpressMiddleware(
        blockAdminOperations,
        mockReq,
        mockRes,
      )

      expect(resStatus).not.toHaveBeenCalled()
      expect(resJson).not.toHaveBeenCalled()
      expect(outcome).toStrictEqual({ nextCalls: 1, nextErrors: [] })
    })

    it('should allow requests with isAdminOperation set to false', async () => {
      mockReq.context = {
        req: mockReq,
        res: mockRes,
        currentUser: buildUser('user-id', 'user@example.com'),
        isAdminOperation: false,
      }

      const outcome = await runExpressMiddleware(
        blockAdminOperations,
        mockReq,
        mockRes,
      )

      expect(resStatus).not.toHaveBeenCalled()
      expect(resJson).not.toHaveBeenCalled()
      expect(outcome).toStrictEqual({ nextCalls: 1, nextErrors: [] })
    })
  })
})
