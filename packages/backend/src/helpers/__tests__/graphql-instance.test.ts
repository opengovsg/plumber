import type { AddressInfo } from 'node:net'

import cookieParser from 'cookie-parser'
import express from 'express'
import { afterAll, assert, describe, expect, it, vi } from 'vitest'

import graphqlRouteHandler, {
  initializeGraphqlInstance,
  server,
} from '../graphql-instance'

describe('GraphQL instance', () => {
  // IMPORTANT: these run first. `executeOperation` starts the server, and Apollo
  // rejects a second start.
  describe('Route handler', () => {
    let httpServer: ReturnType<express.Application['listen']> | undefined

    afterAll(() => {
      httpServer?.close()
    })

    it('passes an Error to next before initialization', () => {
      const next = vi.fn()

      graphqlRouteHandler({} as express.Request, {} as express.Response, next)

      expect(next).toHaveBeenCalledOnce()
      expect(next.mock.calls[0][0]).toBeInstanceOf(Error)
    })

    it('serves GraphQL requests after initialization', async () => {
      await initializeGraphqlInstance()
      const app = express()
      app.use(cookieParser())
      app.use(express.json())
      app.use('/graphql', graphqlRouteHandler)
      httpServer = app.listen(0)
      const { port } = httpServer.address() as AddressInfo

      const response = await fetch(`http://localhost:${port}/graphql`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          query: 'query HealthCheck { healthcheck { version } }',
        }),
      })

      expect(response.status).toBe(200)
      await expect(response.json()).resolves.toStrictEqual({
        data: { healthcheck: { version: expect.any(String) } },
      })
    })
  })

  describe('Batching within an operation', () => {
    it('should not throw an error if a single root fields is present', async () => {
      const result = await server.executeOperation({
        query: `query HealthCheck { healthcheck { version \n nodeVersion } }`,
      })

      assert(result.body.kind === 'single')
      expect(result.body.singleResult.errors).toBeUndefined()
    })

    it('should throw an error if multiple root fields are present', async () => {
      const result = await server.executeOperation({
        query: `query TwoHealthChecks { h1: healthcheck { version } h2: healthcheck { version } }`,
      })

      assert(result.body.kind === 'single')
      expect(result.body.singleResult.errors![0]).toHaveProperty(
        'code',
        'BAD_USER_INPUT',
      )
    })
  })
})
