import { ApolloError } from '@apollo/client'

import { FORBIDDEN, NOT_FOUND, RATE_LIMITED } from '@/config/errors'

import { parseGraphqlError } from './parseGraphqlError'

// IMPORTANT: PostHog captures console.error output. Error messages can echo
// user data, so log only these fixed codes.
const LOGGABLE_GRAPHQL_ERROR_CODES = new Set<string>([
  'BAD_USER_INPUT',
  'INTERNAL_SERVER_ERROR',
  'NOT_AUTHORISED',
  FORBIDDEN,
  NOT_FOUND,
  RATE_LIMITED,
])

export function getLoggableErrorCode(error: unknown): string {
  if (!(error instanceof ApolloError)) {
    return 'UNKNOWN'
  }
  // IMPORTANT: Callers run this inside catch blocks. A throw here would skip
  // their toasts and state resets.
  try {
    const code = parseGraphqlError(error)?.code
    if (LOGGABLE_GRAPHQL_ERROR_CODES.has(code)) {
      return code
    }
    return error.networkError ? 'NETWORK_ERROR' : 'UNKNOWN'
  } catch {
    return 'UNKNOWN'
  }
}
