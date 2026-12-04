import express from 'express'
import type {
  ErrorRequestHandler,
  Request,
  RequestHandler,
  Response,
} from 'express'

export interface ExpressMiddlewareOutcome {
  nextCalls: number
  nextErrors: unknown[]
}

/**
 * Runs middleware through a real Express router, so it receives Express's own next.
 *
 * Resolves once the middleware returns, or once its returned promise settles.
 */
export const runExpressMiddleware = async (
  middleware: RequestHandler,
  req: Request,
  res: Response,
): Promise<ExpressMiddlewareOutcome> => {
  const outcome: ExpressMiddlewareOutcome = { nextCalls: 0, nextErrors: [] }
  let middlewareResult: unknown

  const countNextCall: RequestHandler = () => {
    outcome.nextCalls += 1
  }

  // IMPORTANT: Express treats only a four-parameter function as an error handler.
  const recordNextError: ErrorRequestHandler = (error, _req, _res, _next) => {
    outcome.nextErrors.push(error)
  }

  const router = express.Router()

  router.use((routedReq, routedRes, next) => {
    middlewareResult = middleware(routedReq, routedRes, next)
  })
  router.use(countNextCall)
  router.use(recordNextError)

  // IMPORTANT: The router matches no layer for a request without a URL.
  req.url ||= '/'

  // A repeated next call runs past the layers above and lands here.
  router(req, res, () => {
    outcome.nextCalls += 1
  })

  await middlewareResult

  return outcome
}
