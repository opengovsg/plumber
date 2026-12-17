import type { AddressInfo } from 'node:net'

import express from 'express'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { forwardAsyncErrors } from '../forward-async-errors'

// Express 4 treats a falsy next() argument as success, and 'route' or 'router'
// as routing control. Each of these must still produce an error response.
const NON_ERROR_REJECTIONS: [string, unknown][] = [
  ['undefined', undefined],
  ['null', null],
  ['false', false],
  ['zero', 0],
  ['empty-string', ''],
  ['route', 'route'],
  ['router', 'router'],
  ['object', { reason: 'not an Error' }],
]

describe('forwardAsyncErrors', () => {
  let server: ReturnType<express.Application['listen']> | undefined

  afterEach(() => {
    server?.close()
    server = undefined
  })

  const startServer = () => {
    const app = express()
    app.get(
      '/rejects',
      forwardAsyncErrors(async () => {
        await Promise.resolve()
        throw new Error('handler failed')
      }),
    )

    for (const [path, reason] of NON_ERROR_REJECTIONS) {
      app.get(
        `/rejects-with/${path}`,
        forwardAsyncErrors(async () => {
          await Promise.resolve()
          throw reason
        }),
        // Reached only if Express treats the rejection as success or routing control.
        (_req, res) => {
          res.status(200).send('fell through')
        },
      )
    }

    app.get('/rejects-with/:path', (_req, res) => {
      res.status(200).send('fell through to next route')
    })
    app.get(
      '/ok',
      forwardAsyncErrors(async (_req, res) => {
        res.json({ ok: true })
      }),
    )
    server = app.listen(0)
    const { port } = server.address() as AddressInfo

    return `http://localhost:${port}`
  }

  it('responds with 500 when the handler rejects', async () => {
    const baseUrl = startServer()

    const response = await fetch(`${baseUrl}/rejects`)

    expect(response.status).toBe(500)
  })

  it('keeps serving other requests after a handler rejects', async () => {
    const baseUrl = startServer()

    await fetch(`${baseUrl}/rejects`)
    const response = await fetch(`${baseUrl}/ok`)

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toStrictEqual({ ok: true })
  })

  it('passes the error to next', async () => {
    const error = new Error('handler failed')
    const next = vi.fn()

    await forwardAsyncErrors(async () => {
      throw error
    })({} as express.Request, {} as express.Response, next)

    expect(next).toHaveBeenCalledExactlyOnceWith(error)
  })

  it.each(NON_ERROR_REJECTIONS)(
    'responds with 500 when the handler rejects with %s',
    async (path) => {
      const baseUrl = startServer()

      const response = await fetch(`${baseUrl}/rejects-with/${path}`)

      expect(response.status).toBe(500)
    },
  )

  it.each(NON_ERROR_REJECTIONS)(
    'passes an Error to next when the handler rejects with %s',
    async (_path, reason) => {
      const next = vi.fn()

      await forwardAsyncErrors(async () => {
        throw reason
      })({} as express.Request, {} as express.Response, next)

      expect(next).toHaveBeenCalledOnce()
      const forwarded = next.mock.calls[0][0]
      expect(forwarded).toBeInstanceOf(Error)
      expect(forwarded.cause).toBe(reason)
    },
  )
})
