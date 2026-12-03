import type { NextFunction, Request, Response } from 'express'

export type AsyncRequestHandler = (
  req: Request,
  res: Response,
  next: NextFunction,
) => Promise<unknown>

/**
 * IMPORTANT: Express 4 treats a falsy `next` argument as success, and the
 * strings 'route' and 'router' as routing control. Only an Error reliably
 * reaches the error path.
 */
function toError(reason: unknown): Error {
  if (reason instanceof Error) {
    return reason
  }
  return new Error('Async request handler rejected with a non-Error value', {
    cause: reason,
  })
}

/**
 * Passes a rejected async handler's error to `next`.
 *
 * IMPORTANT: Express 4 ignores the returned promise, so an unforwarded
 * rejection becomes a process-level unhandled rejection.
 */
export function forwardAsyncErrors(
  handler: AsyncRequestHandler,
): AsyncRequestHandler {
  return async (req, res, next) => {
    try {
      await handler(req, res, next)
    } catch (err) {
      next(toError(err))
    }
  }
}
