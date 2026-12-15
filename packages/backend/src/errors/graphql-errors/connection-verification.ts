import { GraphQLError } from 'graphql/error'

/**
 * Keeps HTTP 200, since the frontend's Apollo client drops the message of a
 * 4xx response. `code` lets the connection modal branch without parsing text.
 */
export class ConnectionVerificationError extends GraphQLError {
  constructor(message: string, code: string) {
    super(message, { extensions: { code, message } })
  }
}
