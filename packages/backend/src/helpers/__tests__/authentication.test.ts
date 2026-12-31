import { makeExecutableSchema } from '@graphql-tools/schema'
import type { GraphQLResolveInfo, GraphQLSchema } from 'graphql'
import { applyMiddleware } from 'graphql-middleware'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { UnauthorisedError } from '@/errors/graphql-errors'
import User from '@/models/user'
import { buildExpressResponse } from '@/test/express-response'

import authentication, { setCurrentUserContext } from '../authentication'

const mocks = vi.hoisted(() => ({
  getAdminTokenUser:
    vi.fn<(typeof import('@/helpers/auth'))['getAdminTokenUser']>(),
  getLoggedInUser:
    vi.fn<(typeof import('@/helpers/auth'))['getLoggedInUser']>(),
  parseAdminToken:
    vi.fn<(typeof import('@/helpers/auth'))['parseAdminToken']>(),
}))

vi.mock('@/helpers/auth', () => ({
  getAdminTokenUser: mocks.getAdminTokenUser,
  getLoggedInUser: mocks.getLoggedInUser,
  parseAdminToken: mocks.parseAdminToken,
}))

describe('GraphQL Authentication', () => {
  afterEach(() => {
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  describe(setCurrentUserContext, () => {
    it('parses admin token if available', async () => {
      mocks.parseAdminToken.mockReturnValueOnce({
        userEmail: 'test@plumber.local',
        adminEmail: 'admin@open.gov.sg',
      })
      mocks.getAdminTokenUser.mockResolvedValueOnce(
        User.fromJson({ id: 'test-user-id' }, { skipValidation: true }),
      )
      const res = buildExpressResponse()
      res.req.headers = { 'x-plumber-admin-token': 'test-token' }

      const result = await setCurrentUserContext({ req: res.req, res })

      expect(mocks.parseAdminToken).toHaveBeenCalled()
      expect(mocks.getAdminTokenUser).toHaveBeenCalled()
      expect(result.currentUser!.id).toStrictEqual('test-user-id')
      expect(result.adminEmail).toBe('admin@open.gov.sg')
      expect(res.locals.requestLogUserId).toBe('test-user-id')
      expect(res.locals.requestLogAdminEmail).toBe('admin@open.gov.sg')
    })

    it('logs the acting admin even when the target user does not exist', async () => {
      mocks.parseAdminToken.mockReturnValueOnce({
        userEmail: 'missing@plumber.local',
        adminEmail: 'admin@open.gov.sg',
      })
      mocks.getAdminTokenUser.mockRejectedValueOnce(new Error('not found'))
      const res = buildExpressResponse()
      res.req.headers = { 'x-plumber-admin-token': 'test-token' }

      await expect(
        setCurrentUserContext({ req: res.req, res }),
      ).rejects.toThrow('not found')
      expect(res.locals.requestLogAdminEmail).toBe('admin@open.gov.sg')
    })

    it('logs an unknown acting admin for a token without one', async () => {
      mocks.parseAdminToken.mockReturnValueOnce({
        userEmail: null,
        adminEmail: null,
      })
      mocks.getAdminTokenUser.mockResolvedValueOnce(null)
      const res = buildExpressResponse()
      res.req.headers = { 'x-plumber-admin-token': 'test-token' }

      const result = await setCurrentUserContext({ req: res.req, res })

      expect(result.adminEmail).toBeNull()
      expect(res.locals.requestLogAdminEmail).toBe('unknown')
    })

    it('does not invoke admin-related functions if admin header not set', async () => {
      const res = buildExpressResponse()

      await setCurrentUserContext({ req: res.req, res })
      expect(mocks.parseAdminToken).not.toHaveBeenCalled()
      expect(mocks.getAdminTokenUser).not.toHaveBeenCalled()
    })

    it('puts the logged-in user id on the response for the request log', async () => {
      mocks.getLoggedInUser.mockResolvedValueOnce(
        User.fromJson({ id: 'user-1' }, { skipValidation: true }),
      )
      const res = buildExpressResponse()

      await setCurrentUserContext({ req: res.req, res })

      expect(res.locals.requestLogUserId).toBe('user-1')
    })

    it('leaves the request log user id unset when nobody is logged in', async () => {
      mocks.getLoggedInUser.mockResolvedValueOnce(null)
      const res = buildExpressResponse()

      await setCurrentUserContext({ req: res.req, res })

      expect(res.locals.requestLogUserId).toBeUndefined()
    })
  })

  describe('admin mutation allowlist', () => {
    const typeDefs = /* GraphQL */ `
      type Query {
        healthcheck: Boolean
        getTable: Boolean
        getAllRows: Boolean
        getCurrentUser: Boolean
        getPlumberStats: Boolean
      }
      type Mutation {
        upsertFlowCollaborator: Boolean
        createFlowTransfer: Boolean
        deleteFlow: Boolean
        retryPartialStep: Boolean
        retryExecutionStep: Boolean
        bulkRetryExecutions: Boolean
        updateFlowStatus: Boolean
        requestOtp: Boolean
        verifyOtp: Boolean
        loginWithSgid: Boolean
        loginWithSelectedSgid: Boolean
        startSsoLogin: Boolean
        loginWithSso: Boolean
        verifyTableViewPassword: Boolean
        admin: Boolean
      }
      type AdminQuery {
        _unused: Boolean
      }
      type AdminMutation {
        _unused: Boolean
      }
    `

    const executableSchema = (resolvers: {
      upsertFlowCollaborator: () => boolean
      createFlowTransfer: () => boolean
      deleteFlow: () => boolean
    }) => {
      const schema = makeExecutableSchema({
        typeDefs,
        resolvers: {
          Query: { healthcheck: () => true },
          Mutation: resolvers,
        },
      })

      return applyMiddleware(schema, authentication.generate(schema))
    }

    const runMutation = async (
      schema: GraphQLSchema,
      fieldName: string,
      contextValue: Record<string, unknown>,
    ) => {
      const field = schema.getMutationType()?.getFields()[fieldName]

      if (!field?.resolve) {
        throw new Error(`Missing resolver for ${fieldName}`)
      }

      return field.resolve(null, {}, contextValue, {
        fieldName,
      } as GraphQLResolveInfo)
    }

    it('allows an admin operation to upsert a flow collaborator', async () => {
      const upsertFlowCollaborator = vi.fn<() => boolean>(() => true)

      const schema = executableSchema({
        upsertFlowCollaborator,
        createFlowTransfer: () => true,
        deleteFlow: () => true,
      })

      const result = await runMutation(schema, 'upsertFlowCollaborator', {
        currentUser: { id: 'admin-user' },
        isAdminOperation: true,
      })

      expect(result).toBe(true)
      expect(upsertFlowCollaborator).toHaveBeenCalledOnce()
    })

    it('still blocks other mutations for an admin operation', async () => {
      const deleteFlow = vi.fn<() => boolean>(() => true)

      const schema = executableSchema({
        upsertFlowCollaborator: () => true,
        createFlowTransfer: () => true,
        deleteFlow,
      })

      const result = await runMutation(schema, 'deleteFlow', {
        currentUser: { id: 'admin-user' },
        isAdminOperation: true,
      })

      expect(result).toBeInstanceOf(UnauthorisedError)
      expect(deleteFlow).not.toHaveBeenCalled()
    })
  })
})
