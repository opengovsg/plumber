import type { Writable } from 'node:stream'

import type { IRequest } from '@plumber/types'
import type { NextFunction, Request, RequestHandler, Response } from 'express'
import express, { Router } from 'express'
import multer from 'multer'

import appConfig from '@/config/app'
import webhookHandler from '@/controllers/webhooks/handler'
import { MAX_BODY_DEPTH } from '@/helpers/check-webhook-body-shape'
import logger from '@/helpers/logger'

const MAX_MULTIPART_FIELDS = 1000

// append-field turns `a[N]` into an array of length N + 1, and a dense list never needs N above the field count.
const MAX_MULTIPART_ARRAY_INDEX = MAX_MULTIPART_FIELDS

// @types/multer lags multer 2.4.0, which added these options.
type MulterOptionsWithLimits = multer.Options & {
  limits: multer.Options['limits'] & {
    fieldArrayIndexLimit: number
    fieldNestingDepth: number
  }
  streamHandler: (req: Request, busboy: Writable) => void
}

// Lets a client finish uploading and read the 413, while cutting off a body that never ends.
const OVERSIZED_BODY_DRAIN_MS = 5000

const oversizedRequests = new WeakSet<Request>()

const rejectOversizedBody = (req: Request, res: Response) => {
  logger.warn({
    event: 'webhook-body-oversized',
    url: req.url,
    msg: 'Rejected oversized webhook body',
  })
  res.status(413).send('Request body too large')

  if (req.readableEnded) {
    return
  }

  const timer = setTimeout(() => req.socket.destroy(), OVERSIZED_BODY_DRAIN_MS)
  req.once('end', () => clearTimeout(timer))
  req.once('close', () => clearTimeout(timer))
}

// Busboy has no total size limit, so a body could otherwise grow to fields x fieldSize.
const pipeWithSizeLimit = (req: Request, busboy: Writable) => {
  let receivedBytes = 0
  req.on('data', (chunk: Buffer) => {
    receivedBytes += chunk.length

    if (
      receivedBytes > appConfig.requestBodySizeLimitBytes &&
      !oversizedRequests.has(req)
    ) {
      oversizedRequests.add(req)
      req.unpipe(busboy)
      busboy.destroy()
      // Discards the rest of the body, because multer only calls back once the body ends.
      req.resume()

      if (req.res === undefined) {
        req.socket.destroy()

        return
      }

      rejectOversizedBody(req, req.res)
    }
  })
  req.pipe(busboy)
}

const multerOptions: MulterOptionsWithLimits = {
  limits: {
    fields: MAX_MULTIPART_FIELDS,
    parts: MAX_MULTIPART_FIELDS,
    fieldSize: appConfig.requestBodySizeLimitBytes,
    fieldArrayIndexLimit: MAX_MULTIPART_ARRAY_INDEX,
    fieldNestingDepth: MAX_BODY_DEPTH,
  },
  streamHandler: pipeWithSizeLimit,
}

const router: Router = Router()
const uploadNone = multer(multerOptions).none()

const getMultipartErrorResponse = (err: unknown) => {
  if (
    err instanceof multer.MulterError &&
    err.code === 'LIMIT_UNEXPECTED_FILE'
  ) {
    return {
      status: 415,
      message: 'Invalid request, file upload is not supported.',
    }
  }

  return { status: 400, message: 'Invalid multipart data' }
}

router.use((req, res, next) => {
  // Only multipart, because the JSON and text parsers limit the decoded size and accept larger gzip bodies.
  if (
    req.is('multipart') &&
    Number(req.headers['content-length']) > appConfig.requestBodySizeLimitBytes
  ) {
    return rejectOversizedBody(req, res)
  }

  uploadNone(req, res, (err) => {
    // The 413 is already sent, and the partly parsed body must not reach the handler.
    if (oversizedRequests.has(req)) {
      return
    }

    if (!err) {
      return next()
    }

    const { status, message } = getMultipartErrorResponse(err)
    logger.error({
      event: 'webhook-multipart-rejected',
      req: {
        body: req.body,
        headers: req.headers,
        url: req.url,
      },
      errorName: err instanceof Error ? err.name : undefined,
      errorCode: err instanceof multer.MulterError ? err.code : undefined,
      errorMessage: err instanceof Error ? err.message : String(err),
      status,
      msg: 'Invalid request: multipart error',
    })
    res.status(status).send(message)
  })
})

router.use(
  express.text({
    limit: appConfig.requestBodySizeLimitBytes,
    verify(req, res, buf) {
      ;(req as IRequest).rawBody = buf
    },
  }),
)

const exposeError =
  (handler: RequestHandler) =>
  async (req: IRequest, res: Response, next: NextFunction) => {
    try {
      logger.http({
        webhookUrl: req.url,
        body: req.body,
        headers: req.headers,
      })
      await handler(req, res, next)
    } catch (error) {
      logger.error(error)
      next(error)
    }
  }

router.get('/:flowId', exposeError(webhookHandler))

router.put('/:flowId', exposeError(webhookHandler))

router.patch('/:flowId', exposeError(webhookHandler))

router.post('/:flowId', exposeError(webhookHandler))

export default router
