import { Request, RequestHandler, Response } from 'express'
import morgan from 'morgan'

import logger from './logger'

const morganOptions: morgan.Options<Request, Response> = {
  skip: (req, _res) => {
    return [/^\/$/, /^\/apps\/.+\/assets\/favicon\.svg$/].some((regex) =>
      regex.test(req.originalUrl),
    )
  },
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
export function setRequestLogUserId(res: Response, userId: string): void {
  res.locals[REQUEST_LOG_USER_ID] = userId
}

morgan.token('user-id', (_req: Request, res: Response) => {
  return res.locals?.[REQUEST_LOG_USER_ID]
})

morgan.token('cf-connecting-ip', (req: Request) => {
  if (req.headers['cf-connecting-ip']) {
    return req.headers['cf-connecting-ip'] as string
  }
})
// Routers rewrite req.url while handling a request, so match the original path.
function isGraphqlRequest(req: Request): boolean {
  return /^\/graphql\/?$/.test(req.originalUrl.split('?')[0])
}

morgan.token('graphql-query', (req: Request) => {
  if (!isGraphqlRequest(req)) {
    return undefined
  }
  if (typeof req.body.query === 'string') {
    return req.body.query
      .replace(/\s+/g, ' ')
      .replace(/\n/g, '')
      .replace(/"/g, "'")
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
    return undefined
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
      return JSON.stringify(req.body.variables).replace(/"/g, "'")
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
  'graphql-query': ':graphql-query',
  'graphql-variables': ':graphql-variables',
})

const morganMiddleware: RequestHandler = morgan(morganJsonFormat, morganOptions)

export default morganMiddleware
