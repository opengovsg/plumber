import { ApolloError } from '@apollo/client'
import type { GraphQLFormattedError } from 'graphql'
import { describe, expect, it } from 'vitest'

import { getLoggableErrorCode } from '../getLoggableErrorCode'

const EMAIL = 'officer@agency.gov.sg'
const API_KEY = 'sk_live_51HxSyntheticApiKey'
const RESPONSE_BODY = JSON.stringify({
  echoedRequest: { email: EMAIL, password: 'Synthetic-P@ssw0rd!' },
})
const SENSITIVE_MESSAGE = `Failed for ${EMAIL} with key ${API_KEY}: ${RESPONSE_BODY}`

function graphqlError(code: unknown): GraphQLFormattedError {
  return {
    message: SENSITIVE_MESSAGE,
    code,
    extensions: { apiKey: API_KEY, config: { destinationEmail: EMAIL } },
  } as unknown as GraphQLFormattedError
}

function withGraphqlErrors(...codes: unknown[]): ApolloError {
  return new ApolloError({ graphQLErrors: codes.map(graphqlError) })
}

// Mirrors the ServerError that HttpLink raises for a non-2xx response.
function withNetworkError(result: unknown): ApolloError {
  return new ApolloError({
    networkError: Object.assign(new Error(SENSITIVE_MESSAGE), {
      name: 'ServerError',
      statusCode: 400,
      result,
    }),
  })
}

// Bypasses the constructor to mimic error shapes the types do not allow.
function withMalformedGraphqlErrors(
  graphQLErrors: unknown,
  base = new ApolloError({}),
): ApolloError {
  return Object.assign(base, { graphQLErrors })
}

describe('getLoggableErrorCode', () => {
  it.each([
    'BAD_USER_INPUT',
    'INTERNAL_SERVER_ERROR',
    'NOT_AUTHORISED',
    'FORBIDDEN',
    'NOT_FOUND',
    'RATE_LIMITED',
  ])('returns the allowlisted code %s', (code) => {
    const networkError = withNetworkError({ errors: [graphqlError(code)] })

    expect(getLoggableErrorCode(withGraphqlErrors(code))).toBe(code)
    expect(getLoggableErrorCode(networkError)).toBe(code)
  })

  it.each<[string, unknown, string]>([
    ['an unknown code', withGraphqlErrors('SOME_NEW_CODE'), 'UNKNOWN'],
    ['a code holding user data', withGraphqlErrors(EMAIL), 'UNKNOWN'],
    [
      'a lowercase allowlisted code',
      withGraphqlErrors('bad_user_input'),
      'UNKNOWN',
    ],
    [
      'an allowlisted code only in extensions',
      new ApolloError({
        graphQLErrors: [
          { message: SENSITIVE_MESSAGE, extensions: { code: 'FORBIDDEN' } },
        ],
      }),
      'UNKNOWN',
    ],
    [
      'an allowlisted code after the first error',
      withGraphqlErrors(EMAIL, 'FORBIDDEN'),
      'UNKNOWN',
    ],
    [
      'a network error with no body',
      withNetworkError(undefined),
      'NETWORK_ERROR',
    ],
    [
      'a network error with a text body',
      withNetworkError(RESPONSE_BODY),
      'NETWORK_ERROR',
    ],
    [
      'a network error with an unknown code',
      withNetworkError({ errors: [graphqlError(EMAIL)] }),
      'NETWORK_ERROR',
    ],
    [
      'an Apollo error with no inner errors',
      new ApolloError({ errorMessage: SENSITIVE_MESSAGE }),
      'UNKNOWN',
    ],
    [
      'an Error with a cause and an allowlisted code',
      Object.assign(new Error(SENSITIVE_MESSAGE), {
        cause: new Error(RESPONSE_BODY),
        code: 'FORBIDDEN',
      }),
      'UNKNOWN',
    ],
    [
      'an object shaped like an Apollo error',
      { graphQLErrors: [graphqlError('FORBIDDEN')] },
      'UNKNOWN',
    ],
    ['a string', SENSITIVE_MESSAGE, 'UNKNOWN'],
    ['null', null, 'UNKNOWN'],
    ['undefined', undefined, 'UNKNOWN'],
  ])('returns a fixed fallback for %s', (_, error, expected) => {
    expect(getLoggableErrorCode(error)).toBe(expected)
  })

  it.each<[string, ApolloError, string]>([
    ['a null entry', withMalformedGraphqlErrors([null]), 'UNKNOWN'],
    [
      'a non-array value',
      withMalformedGraphqlErrors(SENSITIVE_MESSAGE),
      'UNKNOWN',
    ],
    [
      'a non-string code',
      withMalformedGraphqlErrors([
        graphqlError({ toString: () => 'FORBIDDEN' }),
      ]),
      'UNKNOWN',
    ],
    [
      'a null entry with a network error',
      withMalformedGraphqlErrors([null], withNetworkError(undefined)),
      'NETWORK_ERROR',
    ],
    [
      'a getter that throws',
      Object.defineProperty(new ApolloError({}), 'graphQLErrors', {
        get() {
          throw new Error(SENSITIVE_MESSAGE)
        },
      }),
      'UNKNOWN',
    ],
  ])('handles malformed GraphQL errors with %s', (_, error, expected) => {
    expect(getLoggableErrorCode(error)).toBe(expected)
  })

  it('does not mutate the error', () => {
    const error = withGraphqlErrors('BAD_USER_INPUT')
    const { message, graphQLErrors } = error
    const snapshot = JSON.stringify(graphQLErrors)

    getLoggableErrorCode(error)

    expect(error.message).toBe(message)
    expect(error.graphQLErrors).toBe(graphQLErrors)
    expect(JSON.stringify(error.graphQLErrors)).toBe(snapshot)
  })
})
