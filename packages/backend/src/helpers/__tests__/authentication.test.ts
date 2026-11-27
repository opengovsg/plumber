import { makeExecutableSchema } from '@graphql-tools/schema'
import { fromPartial } from '@total-typescript/shoehorn'
import type { Request, Response } from 'express'
import type { GraphQLResolveInfo, GraphQLSchema } from 'graphql'
import { applyMiddleware } from 'graphql-middleware'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { UnauthorisedError } from '@/errors/graphql-errors'

import authentication, { setCurrentUserContext } from '../authentication'

const mocks = vi.hoisted(() => ({
  getAdminTokenUser: vi.fn(),
  getLoggedInUser: vi.fn(),
  parseAdminToken:
    vi.fn<(typeof import('@/helpers/auth'))['parseAdminToken']>(),
}))

vi.mock(import('@/helpers/auth'), () => ({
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
      })
      mocks.getAdminTokenUser.mockReturnValueOnce({
        id: 'test-user-id',
      })

      const result = await setCurrentUserContext({
        req: fromPartial<Request>({
          headers: { 'x-plumber-admin-token': 'test-token' },
        }),
        res: fromPartial<Response>({ locals: {} }),
      })

      expect(mocks.parseAdminToken).toHaveBeenCalled()
      expect(mocks.getAdminTokenUser).toHaveBeenCalled()
      expect(result.currentUser!.id).toStrictEqual('test-user-id')
    })

    it('does not invoke admin-related functions if admin header not set', async () => {
      await setCurrentUserContext({
        req: fromPartial<Request>({ headers: {} }),
        res: fromPartial<Response>({ locals: {} }),
      })
      expect(mocks.parseAdminToken).not.toHaveBeenCalled()
      expect(mocks.getAdminTokenUser).not.toHaveBeenCalled()
    })

    it('puts the logged-in user id on the response for the request log', async () => {
      mocks.getLoggedInUser.mockResolvedValueOnce({ id: 'user-1' })
      const res = fromPartial<Response>({ locals: {} })

      await setCurrentUserContext({
        req: fromPartial<Request>({ headers: {} }),
        res,
      })

      expect(res.locals.requestLogUserId).toBe('user-1')
    })

    it('leaves the request log user id unset when nobody is logged in', async () => {
      mocks.getLoggedInUser.mockResolvedValueOnce(null)
      const res = fromPartial<Response>({ locals: {} })

      await setCurrentUserContext({
        req: fromPartial<Request>({ headers: {} }),
        res,
      })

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
