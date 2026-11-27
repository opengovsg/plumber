import { IncomingMessage, ServerResponse } from 'node:http'
import { Socket } from 'node:net'

import express from 'express'
import type { Request, Response } from 'express'

const app = express()

/**
 * Builds a real Express response, so unit tests run the real res.sendStatus, res.status and res.json.
 *
 * Links a request and adds res.locals as Express does per request, because res.send reads req. The socket never connects, so nothing is sent.
 */
export const buildExpressResponse = (): Response => {
  const request: Request = Object.setPrototypeOf(
    new IncomingMessage(new Socket()),
    app.request,
  )

  const response: Response = Object.setPrototypeOf(
    new ServerResponse(request),
    app.response,
  )

  request.res = response
  response.req = request
  response.locals = Object.create(null)

  return response
}
