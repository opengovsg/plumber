import type { NextFunction, Request, Response } from 'express'

import { AI_CHAT_TOO_LONG_MESSAGE } from './ai/get-ai-chat-error-message'
import logger from './logger'

// The shape body-parser gives the 413 error it creates.
type BodyParserError = Error & {
  type?: string
  length?: number
  limit?: number
}

// IMPORTANT: Express only treats a handler with 4 parameters as an error handler.
const errorHandler = (
  err: BodyParserError,
  req: Request,
  res: Response,
  next: NextFunction,
): void => {
  // Express's default handler clears stale headers, such as a failed static file's Content-Length.
  if (err.type !== 'entity.too.large' || res.headersSent) {
    next(err)
    return
  }

  logger.warn('Request body too large', {
    path: req.path,
    length: err.length,
    limit: err.limit,
  })
  // The AI Builder resends its whole chat history, so this is how a long chat fails.
  res.status(413).json({
    error: req.path.startsWith('/api/chat')
      ? AI_CHAT_TOO_LONG_MESSAGE
      : 'Request body too large',
  })
}

export default errorHandler
