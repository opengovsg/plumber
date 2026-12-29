import type { NextFunction, Request, Response } from 'express'

import { UserFacingError } from '@/errors/user-facing-error'

import { AI_CHAT_TOO_LONG_MESSAGE } from './ai/get-ai-chat-error-message'
import logger from './logger'

// The shape body-parser gives the 413 error it creates.
type BodyParserError = Error & {
  type?: string
  length?: number
  limit?: number
}

const toUserFacingError = (
  err: BodyParserError,
  req: Request,
): UserFacingError | null => {
  if (err instanceof UserFacingError) {
    return err
  }

  if (err.type !== 'entity.too.large') {
    return null
  }

  logger.warn('Request body too large', {
    path: req.path,
    length: err.length,
    limit: err.limit,
  })

  // The AI Builder resends its whole chat history, so this is how a long chat fails.
  return new UserFacingError(
    req.path.startsWith('/api/chat')
      ? AI_CHAT_TOO_LONG_MESSAGE
      : 'Request body too large',
    { status: 413 },
  )
}

/**
 * Answers a UserFacingError, including an oversized body, as JSON `{ error }` with its status.
 *
 * IMPORTANT: Express only treats a handler with 4 parameters as an error handler.
 */
const errorHandler = (
  err: BodyParserError,
  req: Request,
  res: Response,
  next: NextFunction,
): void => {
  const userFacingError = toUserFacingError(err, req)

  // Express's default handler clears stale headers, such as a failed static file's Content-Length.
  // A route can also fail after its response started, which only Express can end.
  if (!userFacingError || res.headersSent) {
    next(err)

    return
  }

  res.status(userFacingError.status).json({ error: userFacingError.message })
}

export default errorHandler
