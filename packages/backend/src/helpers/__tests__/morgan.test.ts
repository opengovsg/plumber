import type { AddressInfo } from 'node:net'

import express from 'express'
import { afterEach, describe, expect, it, vi } from 'vitest'

import morganMiddleware, { setRequestLogUserId } from '../morgan'

const mocks = vi.hoisted(() => ({
  http: vi.fn<(typeof import('../logger'))['default']['http']>(),
}))

vi.mock('../logger', () => ({ default: { http: mocks.http } }))

const deeplyNested = (depth: number) => '['.repeat(depth) + ']'.repeat(depth)

const sendRequest = async ({
  path,
  body,
  userId,
}: {
  path: string
  body: string
  userId?: string
}) => {
  const app = express()
  app.use(morganMiddleware)
  app.use(express.json({ limit: '1mb' }))
  app.post(path, (_req, res) => {
    if (userId) {
      setRequestLogUserId(res, userId)
    }

    res.json({ data: null })
  })
  const server = app.listen(0)

  try {
    const { port } = server.address() as AddressInfo

    const response = await fetch(`http://127.0.0.1:${port}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
    })

    await vi.waitFor(() => expect(mocks.http).toHaveBeenCalled())

    return { status: response.status, line: mocks.http.mock.calls[0][0] }
  } finally {
    server.close()
  }
}

const sendGraphqlRequest = (userId?: string) =>
  sendRequest({
    path: '/graphql',
    body: JSON.stringify({
      query: 'mutation UpdateFlow($id: String!) { updateFlow(id: $id) }',
      variables: { id: 'flow-1' },
    }),
    userId,
  })

describe('request log', () => {
  afterEach(() => {
    mocks.http.mockReset()
  })

  it('records the user id set during the request', async () => {
    const { line } = await sendGraphqlRequest('user-1')

    expect(line).toHaveProperty('user-id', 'user-1')
    expect(line).toHaveProperty(
      'graphql-query',
      expect.stringContaining('mutation UpdateFlow'),
    )
    expect(line).toHaveProperty('graphql-variables', "{'id':'flow-1'}")
  })

  it('records a placeholder for an anonymous request', async () => {
    const { line } = await sendGraphqlRequest()

    expect(line).toHaveProperty('user-id', '-')
  })

  it('skips GraphQL fields for other routes', async () => {
    const { line } = await sendRequest({
      path: '/webhooks/flow-1',
      body: JSON.stringify({ query: 'q', variables: { a: 1 } }),
    })

    expect(line).toHaveProperty('graphql-query', '-')
    expect(line).toHaveProperty('graphql-variables', '-')
  })

  it('logs deeply nested variables on other routes without crashing', async () => {
    const { status, line } = await sendRequest({
      path: '/webhooks/flow-1',
      body: `{"variables":${deeplyNested(100_000)}}`,
    })

    expect(status).toBe(200)
    expect(line).toHaveProperty('url', '/webhooks/flow-1')
  })

  it('logs a placeholder for GraphQL variables too deep to serialise', async () => {
    const { line } = await sendRequest({
      path: '/graphql',
      body: `{"query":"q","variables":${deeplyNested(100_000)}}`,
    })

    expect(line).toHaveProperty('graphql-variables', '[unserializable]')
  })
})
