import type { Request, Response } from 'express'
import fc from 'fast-check'
import { describe, expect, it, vi } from 'vitest'

import type User from '@/models/user'
import type { UnauthenticatedContext } from '@/types/express/context'

import {
  blockAdminOperations,
  getAuthenticatedContext,
  requireAuthentication,
  setCurrentUserContext,
} from '../../middleware/authentication'

const mocks = vi.hoisted(() => ({
  setGraphQLContext: vi.fn(),
}))

vi.mock('@/helpers/authentication', () => ({
  setCurrentUserContext: mocks.setGraphQLContext,
}))

const userArbitrary = fc
  .record({ id: fc.uuid(), email: fc.emailAddress() })
  .map((user) => user as User)

const contextDataArbitrary = fc.record({
  currentUser: fc.option(userArbitrary, { nil: null }),
  isAdminOperation: fc.boolean(),
})

function createRequest() {
  const req = { headers: {}, context: undefined } as Request

  const res = {
    status: vi.fn().mockReturnThis(),
    json: vi.fn(),
  } as unknown as Response

  const next = vi.fn()

  return { req, res, next }
}

function attachContext(
  req: Request,
  res: Response,
  data: Pick<UnauthenticatedContext, 'currentUser' | 'isAdminOperation'>,
): UnauthenticatedContext {
  const context = { req, res, ...data }
  req.context = context

  return context
}

describe('API Authentication Middleware properties', () => {
  describe('setCurrentUserContext', () => {
    it('attaches the exact context and continues regardless of user or admin status', async () => {
      await fc.assert(
        fc.asyncProperty(contextDataArbitrary, async (data) => {
          const { req, res, next } = createRequest()
          const context: UnauthenticatedContext = { req, res, ...data }
          mocks.setGraphQLContext.mockReset().mockResolvedValueOnce(context)

          await setCurrentUserContext(req, res, next)

          expect(mocks.setGraphQLContext).toHaveBeenCalledExactlyOnceWith({
            req,
            res,
          })
          expect(req.context).toBe(context)
          expect(next).toHaveBeenCalledExactlyOnceWith()
          expect(res.status).not.toHaveBeenCalled()
          expect(res.json).not.toHaveBeenCalled()
        }),
      )
    })

    it('forwards the original context creation error without attaching context', async () => {
      await fc.assert(
        fc.asyncProperty(fc.string(), async (message) => {
          const { req, res, next } = createRequest()
          const error = new Error(message)
          mocks.setGraphQLContext.mockReset().mockRejectedValueOnce(error)

          await setCurrentUserContext(req, res, next)

          expect(req.context).toBeUndefined()
          expect(next).toHaveBeenCalledExactlyOnceWith(error)
          expect(res.status).not.toHaveBeenCalled()
          expect(res.json).not.toHaveBeenCalled()
        }),
      )
    })
  })

  describe('requireAuthentication', () => {
    it('accepts any authenticated user regardless of admin status', () => {
      fc.assert(
        fc.property(
          userArbitrary,
          fc.boolean(),
          (currentUser, isAdminOperation) => {
            const { req, res, next } = createRequest()
            attachContext(req, res, { currentUser, isAdminOperation })

            requireAuthentication(req, res, next)

            expect(next).toHaveBeenCalledExactlyOnceWith()
            expect(res.status).not.toHaveBeenCalled()
            expect(res.json).not.toHaveBeenCalled()
          },
        ),
      )
    })

    it('rejects absent users even for admin operations or missing context', () => {
      fc.assert(
        fc.property(
          fc.boolean(),
          fc.boolean(),
          (hasContext, isAdminOperation) => {
            const { req, res, next } = createRequest()

            if (hasContext) {
              attachContext(req, res, { currentUser: null, isAdminOperation })
            }

            requireAuthentication(req, res, next)

            expect(res.status).toHaveBeenCalledExactlyOnceWith(401)
            expect(res.json).toHaveBeenCalledExactlyOnceWith({
              error: 'Not Authorised!',
            })
            expect(next).not.toHaveBeenCalled()
          },
        ),
      )
    })
  })

  describe('getAuthenticatedContext', () => {
    it('returns the original context for any authenticated user', () => {
      fc.assert(
        fc.property(
          userArbitrary,
          fc.boolean(),
          (currentUser, isAdminOperation) => {
            const { req, res } = createRequest()
            const userId = currentUser.id

            const context = attachContext(req, res, {
              currentUser,
              isAdminOperation,
            })

            const result = getAuthenticatedContext(req)

            expect(result).toBe(context)
            expect(result.currentUser).toBe(currentUser)
            expect(result.currentUser.id).toBe(userId)
            expect(result.isAdminOperation).toBe(isAdminOperation)
          },
        ),
      )
    })

    it('rejects absent users regardless of admin status or missing context', () => {
      fc.assert(
        fc.property(
          fc.boolean(),
          fc.boolean(),
          (hasContext, isAdminOperation) => {
            const { req, res } = createRequest()

            if (hasContext) {
              attachContext(req, res, { currentUser: null, isAdminOperation })
            }

            expect(() => getAuthenticatedContext(req)).toThrow(
              'User must be authenticated',
            )
          },
        ),
      )
    })
  })

  describe('blockAdminOperations', () => {
    it('blocks admin operations regardless of whether a user is present', () => {
      fc.assert(
        fc.property(fc.option(userArbitrary, { nil: null }), (currentUser) => {
          const { req, res, next } = createRequest()
          attachContext(req, res, { currentUser, isAdminOperation: true })

          blockAdminOperations(req, res, next)

          expect(res.status).toHaveBeenCalledExactlyOnceWith(403)
          expect(res.json).toHaveBeenCalledExactlyOnceWith({
            error: 'Admin operations are read-only',
          })
          expect(next).not.toHaveBeenCalled()
        }),
      )
    })

    it('allows non-admin operations and requests without context', () => {
      fc.assert(
        fc.property(
          fc.boolean(),
          fc.option(userArbitrary, { nil: null }),
          (hasContext, currentUser) => {
            const { req, res, next } = createRequest()

            if (hasContext) {
              attachContext(req, res, { currentUser, isAdminOperation: false })
            }

            blockAdminOperations(req, res, next)

            expect(next).toHaveBeenCalledExactlyOnceWith()
            expect(res.status).not.toHaveBeenCalled()
            expect(res.json).not.toHaveBeenCalled()
          },
        ),
      )
    })
  })
})
