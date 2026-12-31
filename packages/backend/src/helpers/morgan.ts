import type { Request, RequestHandler, Response } from 'express'
import morgan from 'morgan'

import logger from './logger'

const morganOptions: morgan.Options<Request, Response> = {
  skip: (req, _res) =>
    [/^\/$/, /^\/apps\/.+\/assets\/favicon\.svg$/].some((regex) =>
      regex.test(req.originalUrl),
    ),
  stream: {
    write: (message) => {
      try {
        logger.http(JSON.parse(message))
      } catch {
        logger.http(message)
      }
    },
  },
}

const REQUEST_LOG_USER_ID = 'requestLogUserId'

// The GraphQL context resolves the user after this middleware runs.
// Morgan writes the line when the response finishes, so the id is set by then.
export const setRequestLogUserId = (res: Response, userId: string): void => {
  res.locals[REQUEST_LOG_USER_ID] = userId
}

morgan.token(
  'user-id',
  (_req: Request, res: Response) => res.locals?.[REQUEST_LOG_USER_ID],
)

const REQUEST_LOG_ADMIN_EMAIL = 'requestLogAdminEmail'

// For admin operations, user-id is the target user, not the admin.
export const setRequestLogAdminEmail = (
  res: Response,
  adminEmail: string | null,
): void => {
  res.locals[REQUEST_LOG_ADMIN_EMAIL] = adminEmail ?? 'unknown'
}

morgan.token(
  'admin-email',
  (_req: Request, res: Response) => res.locals?.[REQUEST_LOG_ADMIN_EMAIL],
)

morgan.token('cf-connecting-ip', (req: Request) => {
  if (req.headers['cf-connecting-ip']) {
    return req.headers['cf-connecting-ip'] as string
  }
})

// Routers rewrite req.url while handling a request, so match the original path.
const isGraphqlRequest = (req: Request): boolean =>
  /^\/graphql\/?$/.test(req.originalUrl.split('?')[0])

morgan.token('graphql-query', (req: Request) => {
  if (!isGraphqlRequest(req)) {
    return
  }

  if (typeof req.body.query === 'string') {
    return req.body.query
      .replaceAll(/\s+/g, ' ')
      .replaceAll('\n', '')
      .replaceAll('"', "'")
  }
})

const SENSITIVE_MUTATIONS = [
  'createConnection',
  'replaceConnectionCredentials',
  'updateConnection',
  'verifyTableViewPassword',
  'setTableViewPassword',
]

morgan.token('graphql-variables', (req: Request) => {
  if (!isGraphqlRequest(req)) {
    return
  }

  if (req.body.variables) {
    // redact sensitive graphql variables related to connections
    if (typeof req.body.query === 'string') {
      if (
        SENSITIVE_MUTATIONS.some((mutation) =>
          req.body.query.includes(mutation),
        )
      ) {
        return '[redacted]'
      }
    }

    // IMPORTANT: morgan runs this after the response, outside Express error handling, so a throw crashes the server.
    try {
      return JSON.stringify(req.body.variables).replaceAll('"', "'")
    } catch {
      return '[unserializable]'
    }
  }
})

const morganJsonFormat = JSON.stringify({
  method: ':method',
  url: ':url',
  status: ':status',
  'content-length': ':res[content-length]',
  'response-time': ':response-time',
  'ip-address': ':remote-addr',
  'cf-connecting-ip': ':cf-connecting-ip',
  'user-id': ':user-id',
  'admin-email': ':admin-email',
  'graphql-query': ':graphql-query',
  'graphql-variables': ':graphql-variables',
})

const morganMiddleware: RequestHandler = morgan(morganJsonFormat, morganOptions)

export default morganMiddleware
