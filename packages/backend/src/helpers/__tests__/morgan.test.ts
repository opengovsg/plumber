import type { AddressInfo } from 'node:net'

import express from 'express'
import { afterEach, describe, expect, it, vi } from 'vitest'

import morganMiddleware, { setRequestLogUserId } from '../morgan'

const mocks = vi.hoisted(() => ({ http: vi.fn() }))

vi.mock(import('../logger'), () => ({ default: { http: mocks.http } }))

function deeplyNested(depth: number) {
  return '['.repeat(depth) + ']'.repeat(depth)
}

async function sendRequest({
  path,
  body,
  userId,
}: {
  path: string
  body: string
  userId?: string
}) {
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

function sendGraphqlRequest(userId?: string) {
  return sendRequest({
    path: '/graphql',
    body: JSON.stringify({
      query: 'mutation UpdateFlow($id: String!) { updateFlow(id: $id) }',
      variables: { id: 'flow-1' },
    }),
    userId,
  })
}

describe('request log', () => {
  afterEach(() => {
    mocks.http.mockReset()
  })

  it('records the user id set during the request', async () => {
    const { line } = await sendGraphqlRequest('user-1')

    expect(line['user-id']).toBe('user-1')
    expect(line['graphql-query']).toContain('mutation UpdateFlow')
    expect(line['graphql-variables']).toBe("{'id':'flow-1'}")
  })

  it('records a placeholder for an anonymous request', async () => {
    const { line } = await sendGraphqlRequest()

    expect(line['user-id']).toBe('-')
  })

  it('skips GraphQL fields for other routes', async () => {
    const { line } = await sendRequest({
      path: '/webhooks/flow-1',
      body: JSON.stringify({ query: 'q', variables: { a: 1 } }),
    })

    expect(line['graphql-query']).toBe('-')
    expect(line['graphql-variables']).toBe('-')
  })

  it('logs deeply nested variables on other routes without crashing', async () => {
    const { status, line } = await sendRequest({
      path: '/webhooks/flow-1',
      body: `{"variables":${deeplyNested(100_000)}}`,
    })

    expect(status).toBe(200)
    expect(line.url).toBe('/webhooks/flow-1')
  })

  it('logs a placeholder for GraphQL variables too deep to serialise', async () => {
    const { line } = await sendRequest({
      path: '/graphql',
      body: `{"query":"q","variables":${deeplyNested(100_000)}}`,
    })

    expect(line['graphql-variables']).toBe('[unserializable]')
  })
})
