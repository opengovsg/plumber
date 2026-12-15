import { randomBytes } from 'crypto'
import type { Server } from 'http'
import { type AddressInfo, connect } from 'net'
import { gzipSync } from 'zlib'

import express from 'express'
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'

import appConfig from '@/config/app'
import morgan from '@/helpers/morgan'

import webhooksRouter from '../webhooks'

const mocks = vi.hoisted(() => ({
  webhookHandler: vi.fn((req, res) => res.status(200).json(req.body)),
}))

vi.mock('@/controllers/webhooks/handler', () => ({
  default: mocks.webhookHandler,
}))

vi.mock('@/helpers/logger', () => ({
  default: { http: vi.fn(), warn: vi.fn(), error: vi.fn() },
}))

const FLOW_ID = 'fad50966-f810-43d0-a2c2-20759c611a82'

describe('webhooks router multipart parsing', () => {
  let server: Server
  let url: string

  beforeAll(async () => {
    // Mirrors app.ts, so request logging and body parsing run as in production.
    const app = express()
    app.use(morgan)
    app.use(express.json({ limit: appConfig.requestBodySizeLimitBytes }))
    app.use(
      express.urlencoded({
        extended: false,
        limit: appConfig.requestBodySizeLimitBytes,
      }),
    )
    app.use('/webhooks', webhooksRouter)
    server = app.listen(0)
    await new Promise((resolve) => server.once('listening', resolve))
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/webhooks/${FLOW_ID}`
  })

  afterAll(() => {
    server.close()
  })

  beforeEach(() => {
    mocks.webhookHandler.mockClear()
  })

  const post = (form: FormData) => fetch(url, { method: 'POST', body: form })

  it('passes ordinary fields through to the handler', async () => {
    const form = new FormData()
    form.append('name', 'Ada')
    form.append('items[0]', 'a')
    form.append('items[1]', 'b')

    const response = await post(form)

    expect(response.status).toBe(200)
    expect(await response.json()).toStrictEqual({
      name: 'Ada',
      items: ['a', 'b'],
    })
  })

  it('accepts a dense indexed list that fills the field limit', async () => {
    const form = new FormData()

    for (let i = 0; i < 1000; i++) {
      form.append(`items[${i}]`, String(i))
    }

    const response = await post(form)

    expect(response.status).toBe(200)
    const body = (await response.json()) as { items: string[] }
    expect(body.items).toHaveLength(1000)
  })

  it('returns 413 promptly for a streamed body over the size limit', async () => {
    const boundary = 'endless'
    const encoder = new TextEncoder()
    const chunk = encoder.encode('x'.repeat(64 * 1024))
    let chunksSent = 0

    // Slow and finite, so multer cannot drain it within the timeout and the test cannot exhaust memory.
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        if (chunksSent === 0) {
          controller.enqueue(
            encoder.encode(
              `--${boundary}\r\nContent-Disposition: form-data; name="a"\r\n\r\n`,
            ),
          )
        } else if (chunksSent > 200) {
          controller.close()

          return
        } else {
          await new Promise((resolve) => setTimeout(resolve, 25))
          controller.enqueue(chunk)
        }

        chunksSent++
      },
    })

    const settled = fetch(url, {
      method: 'POST',
      body,
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
      duplex: 'half',
    } as RequestInit).then(
      (response) => response.status,
      () => 'connection closed',
    )

    const timeout = new Promise((resolve) =>
      setTimeout(() => resolve('still open'), 3000),
    )

    expect(await Promise.race([settled, timeout])).toBe(413)
    expect(mocks.webhookHandler).not.toHaveBeenCalled()
  })

  it(
    'closes the connection when a rejected body keeps streaming',
    { timeout: 10_000 },
    async () => {
      const { port } = server.address() as AddressInfo
      const socket = connect(port, '127.0.0.1')
      socket.write(
        [
          `POST /webhooks/${FLOW_ID} HTTP/1.1`,
          'Host: 127.0.0.1',
          'Content-Type: multipart/form-data; boundary=b',
          `Content-Length: ${10 * appConfig.requestBodySizeLimitBytes}`,
          '',
          '',
        ].join('\r\n'),
      )
      let response = ''
      socket.on('data', (data) => (response += data.toString()))

      const sender = setInterval(() => {
        if (!socket.destroyed) {
          socket.write('x'.repeat(1024))
        }
      }, 50)

      let timeout: NodeJS.Timeout | undefined

      try {
        const outcome = await new Promise<string>((resolve, reject) => {
          socket.once('close', () => resolve('closed'))
          // A server-side close during an upload can surface as a reset before `close`.
          socket.on('error', (err: NodeJS.ErrnoException) =>
            err.code === 'ECONNRESET' || err.code === 'EPIPE'
              ? resolve('closed')
              : reject(err),
          )
          timeout = setTimeout(() => resolve('still open'), 8000)
        })

        expect(response).toContain('413')
        expect(outcome).toBe('closed')
      } finally {
        clearInterval(sender)
        clearTimeout(timeout)
        socket.destroy()
      }
    },
  )

  it('applies the declared-length check only to multipart bodies', async () => {
    // Random bytes do not compress, so the gzip body is larger than the decoded body.
    const decoded = randomBytes(appConfig.requestBodySizeLimitBytes - 20)
    const encoded = gzipSync(decoded)
    expect(encoded.length).toBeGreaterThan(appConfig.requestBodySizeLimitBytes)

    const response = await fetch(url, {
      method: 'POST',
      body: encoded,
      headers: { 'content-type': 'text/plain', 'content-encoding': 'gzip' },
    })

    expect(response.status).toBe(200)
    expect(mocks.webhookHandler).toHaveBeenCalled()
  })

  it('keeps serving after rejecting a deeply nested JSON body', async () => {
    mocks.webhookHandler.mockImplementationOnce((_req, res) =>
      res.sendStatus(400),
    )
    const depth = 100_000

    const rejected = await fetch(url, {
      method: 'POST',
      body: `{"variables":${'['.repeat(depth)}${']'.repeat(depth)}}`,
      headers: { 'content-type': 'application/json' },
    })

    const next = await post(new FormData())

    expect(rejected.status).toBe(400)
    expect(next.status).toBe(200)
  })

  it('rejects a huge array index quickly without reaching the handler', async () => {
    const form = new FormData()
    form.append('a[4294967294]', '1')
    form.append('a[x]', '2')

    const start = Date.now()
    const response = await post(form)

    expect(response.status).toBe(400)
    expect(Date.now() - start).toBeLessThan(1000)
    expect(mocks.webhookHandler).not.toHaveBeenCalled()
  })

  it('rejects a deeply nested field name', async () => {
    const form = new FormData()
    form.append(`a${'[b]'.repeat(5000)}`, 'v')

    const response = await post(form)

    expect(response.status).toBe(400)
    expect(mocks.webhookHandler).not.toHaveBeenCalled()
  })

  it('rejects too many fields', async () => {
    const form = new FormData()

    for (let i = 0; i <= 1000; i++) {
      form.append(`field${i}`, 'x')
    }

    const response = await post(form)

    expect(response.status).toBe(400)
    expect(mocks.webhookHandler).not.toHaveBeenCalled()
  })

  it('rejects a body larger than the request body size limit', async () => {
    const form = new FormData()
    const half = 'x'.repeat(appConfig.requestBodySizeLimitBytes / 2)
    form.append('first', half)
    form.append('second', half)

    const response = await post(form)

    expect(response.status).toBe(413)
    expect(mocks.webhookHandler).not.toHaveBeenCalled()
  })

  it('rejects file uploads', async () => {
    const form = new FormData()
    form.append('file', new Blob(['hello']), 'hello.txt')

    const response = await post(form)

    expect(response.status).toBe(415)
    expect(mocks.webhookHandler).not.toHaveBeenCalled()
  })
})
