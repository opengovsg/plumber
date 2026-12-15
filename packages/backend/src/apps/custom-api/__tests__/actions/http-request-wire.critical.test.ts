/**
 * Business rules:
 * - "A Custom API request is never sent with a caller-controlled Content-Length,
 *   Transfer-Encoding, Connection, Keep-Alive, Upgrade, Expect, TE, Trailer,
 *   Proxy-* or Host header."
 * - "Sockets used for user-defined Custom API requests cannot be reused by any
 *   other flow, app or platform call."
 */
import http, { IncomingHttpHeaders } from 'http'
import { AddressInfo } from 'net'

import { IGlobalVariable } from '@plumber/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import createHttpClient from '@/helpers/http-client'

import app from '../..'
import makeRequestAction from '../../actions/http-request'

vi.mock('@/models/step', () => ({
  default: {
    query: () => ({
      findById: () => ({
        throwIfNotFound: () => ({ config: {} }),
      }),
    }),
  },
}))

// The real check blocks loopback addresses, which this test server needs.
vi.mock('../../common/check-urls', () => ({
  default: async (_$: unknown, requestConfig: unknown) => requestConfig,
}))

type ReceivedRequest = {
  path: string
  headers: IncomingHttpHeaders
  body: string
}

describe('custom api requests on the wire', () => {
  let server: http.Server
  let origin: string
  let received: ReceivedRequest[]
  let connectionCount: number
  let $: IGlobalVariable

  beforeEach(async () => {
    received = []
    connectionCount = 0
    server = http.createServer((req, res) => {
      let body = ''
      req.on('data', (chunk) => (body += chunk))
      req.on('end', () => {
        received.push({ path: req.url ?? '', headers: req.headers, body })

        if (req.url === '/redirect') {
          res.writeHead(307, { location: `${origin}/echo` })
          res.end()

          return
        }

        res.writeHead(200, { 'content-type': 'application/json' })
        res.end('{"ok":true}')
      })
    })
    server.on('connection', () => (connectionCount += 1))
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

    $ = {
      auth: { set: vi.fn(), data: {} },
      step: {
        id: 'herp-derp',
        appKey: 'custom-api',
        key: 'httpRequest',
        position: 2,
        parameters: { method: 'POST', url: `${origin}/echo` },
        version: 1,
      },
      setActionItem: vi.fn(),
      app,
    } as unknown as IGlobalVariable
    $.http = createHttpClient({
      $,
      baseURL: app.apiBaseUrl,
      beforeRequest: app.beforeRequest ?? [],
      requestErrorHandler: app.requestErrorHandler,
    })
  })

  afterEach(async () => {
    server.closeAllConnections()
    await new Promise((resolve) => server.close(resolve))
    vi.clearAllMocks()
  })

  const body = JSON.stringify({ message: 'a body longer than two bytes' })

  it('sends the real body length when a step header sets a shorter Content-Length', async () => {
    $.step.parameters.data = body
    $.step.parameters.customHeaders = [{ key: 'Content-Length', value: '2' }]

    await makeRequestAction.run!($)

    expect(received).toHaveLength(1)
    expect(received[0].body).toBe(body)
    expect(received[0].headers['content-length']).toBe(
      String(Buffer.byteLength(body)),
    )
  })

  it('drops framing headers set in the connection', async () => {
    $.step.parameters.data = body
    $.auth.data = {
      headers: {
        'transfer-encoding': 'chunked',
        'content-length': '2',
        'Proxy-Authorization': 'Basic Zm9vOmJhcg==',
        Host: 'other-tenant.example.com',
        Upgrade: 'websocket',
        TE: 'trailers',
        Trailer: 'Expires',
      },
    }

    await makeRequestAction.run!($)

    expect(received).toHaveLength(1)
    const { headers } = received[0]
    expect(received[0].body).toBe(body)
    expect(headers['content-length']).toBe(String(Buffer.byteLength(body)))
    expect(headers['transfer-encoding']).toBeUndefined()
    expect(headers['proxy-authorization']).toBeUndefined()
    expect(headers.upgrade).toBeUndefined()
    expect(headers.te).toBeUndefined()
    expect(headers.trailer).toBeUndefined()
    expect(headers.host).toBe(new URL(origin).host)
  })

  it('drops framing headers hidden in a connection header name', async () => {
    $.step.parameters.data = body
    // axios parses a name that contains a colon as a raw header line.
    $.auth.data = { headers: { 'Content-Length: 2': 'x' } }

    await makeRequestAction.run!($)

    expect(received).toHaveLength(1)
    expect(received[0].body).toBe(body)
    expect(received[0].headers['content-length']).toBe(
      String(Buffer.byteLength(body)),
    )
  })

  it('sends the real body length on the redirect hop', async () => {
    $.step.parameters.url = `${origin}/redirect`
    $.step.parameters.data = body
    $.step.parameters.customHeaders = [{ key: 'content-length', value: '2' }]

    await makeRequestAction.run!($)

    const redirected = received.find((request) => request.path === '/echo')
    expect(redirected?.body).toBe(body)
    expect(redirected?.headers['content-length']).toBe(
      String(Buffer.byteLength(body)),
    )
  })

  it('opens a new connection for every Custom API request', async () => {
    await makeRequestAction.run!($)
    await makeRequestAction.run!($)

    expect(received).toHaveLength(2)
    expect(received.map((request) => request.headers.connection)).toStrictEqual(
      ['close', 'close'],
    )
    expect(connectionCount).toBe(2)
  })

  it('does not lend a Custom API socket to another app', async () => {
    await makeRequestAction.run!($)

    const otherAppClient = createHttpClient({
      $,
      baseURL: origin,
      beforeRequest: [],
    })

    await otherAppClient.get('/echo')

    expect(received).toHaveLength(2)
    expect(connectionCount).toBe(2)
  })
})
