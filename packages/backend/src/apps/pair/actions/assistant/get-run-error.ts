import type { IGlobalVariable } from '@plumber/types'

import RetriableError from '@/errors/retriable-error'
import StepError from '@/errors/step'

import type { ConnectedAuthData } from '../../auth/schema'
import { getAssistant } from '../../common/assistants-api'
import type { PairApiFailure } from '../../common/assistants-api'

const UPDATE_KEY_SOLUTION =
  'Then update the key on your Pair assistant connection, from the Connections page.'

const INPUT_TOO_LONG_ERROR = {
  name: 'Prompt is too long for this Pair assistant',
  solution:
    'Shorten the prompt or the variables in it. Pair accepts about 6,000 words.',
}

const PAIR_SUPPORT_SOLUTION =
  'Try again later. If this keeps happening, contact support@pair.gov.sg.'

const TIMEOUT_ERROR = {
  name: "Pair assistant couldn't answer in time",
  solution: PAIR_SUPPORT_SOLUTION,
}

const PAIR_UNAVAILABLE_ERROR = {
  name: 'Pair could not complete the request',
  solution: PAIR_SUPPORT_SOLUTION,
}

const UNEXPECTED_ERROR_SOLUTION =
  'Try again later. If this keeps happening, contact Plumber support.'

// Pair suggests re-reading the assistant after a 422, since an owner may have
// edited its output fields.
const getFieldsChangedNote = async (
  $: IGlobalVariable,
  authData: ConnectedAuthData,
): Promise<string> => {
  const result = await getAssistant($, authData.apiKey)

  if (
    result.ok === false ||
    result.data.outputFieldsLastModified === authData.outputFieldsLastModified
  ) {
    return ''
  }

  return ' Its output fields changed after you connected it, so check the steps that use its outputs too.'
}

const getPairErrorCodeError = async (
  $: IGlobalVariable,
  authData: ConnectedAuthData,
  failure: Extract<PairApiFailure, { type: 'pair-error' }>,
): Promise<StepError | RetriableError> => {
  switch (failure.code) {
    case 'UNAUTHORIZED': {
      return new StepError({
        name: 'Pair rejected the API key',
        solution: `The assistant's owner may have rotated the key, turned off API Mode or deleted the assistant. Ask them for the current key. ${UPDATE_KEY_SOLUTION}`,
        kind: 'config',
      })
    }
    case 'API_KEY_EXPIRED': {
      return new StepError({
        name: 'Pair API key has expired',
        solution: `Ask the assistant's owner for a new key. ${UPDATE_KEY_SOLUTION}`,
        kind: 'config',
      })
    }
    case 'API_DISABLED': {
      return new StepError({
        name: 'The Assistants API is turned off for this assistant',
        solution: 'Contact support@pair.gov.sg to turn it on.',
        kind: 'config',
      })
    }
    case 'INPUT_TOO_LONG': {
      return new StepError({ ...INPUT_TOO_LONG_ERROR, kind: 'config' })
    }
    case 'OUTPUT_SCHEMA_MISMATCH': {
      return new StepError({
        name: "Pair assistant's answer did not match its output fields",
        solution: `Ask the assistant's owner to check that its instructions match its output fields.${await getFieldsChangedNote($, authData)}`,
        kind: 'config',
      })
    }
    case 'OUTPUT_TOO_LONG': {
      return new StepError({
        name: "Pair assistant's answer was too long",
        solution:
          "Ask the assistant's owner to reduce its output fields, or to ask for shorter answers in its instructions.",
        kind: 'config',
      })
    }
    case 'RATE_LIMITED': {
      // Pair limits calls per assistant, and the queue groups steps by connection.
      return new RetriableError({
        error: {
          name: 'Pair assistant received too many requests',
          solution: UNEXPECTED_ERROR_SOLUTION,
        },
        delayType: 'group',
        delayInMs: failure.retryAfterMs ?? 'default',
        kind: 'internal',
      })
    }
    case 'TIMEOUT': {
      return new RetriableError({
        error: TIMEOUT_ERROR,
        delayType: 'step',
        delayInMs: 'default',
        kind: 'third-party',
      })
    }
    case 'INTERNAL': {
      // A content filter stop also lands here, so a second retry rarely helps.
      return new RetriableError({
        error: PAIR_UNAVAILABLE_ERROR,
        delayType: 'step',
        delayInMs: 'default',
        maxAttempts: 2,
        kind: 'third-party',
      })
    }
  }
}

export const getRunError = async (
  $: IGlobalVariable,
  authData: ConnectedAuthData,
  failure: PairApiFailure,
): Promise<StepError | RetriableError> => {
  switch (failure.type) {
    case 'pair-error': {
      return await getPairErrorCodeError($, authData, failure)
    }
    case 'network-error': {
      return new RetriableError({
        error: PAIR_UNAVAILABLE_ERROR,
        delayType: 'step',
        delayInMs: 'default',
        kind: 'third-party',
      })
    }
    case 'http-error': {
      // Pair's proxy rejects oversized bodies before Pair can add a code.
      if (failure.status === 413) {
        return new StepError({ ...INPUT_TOO_LONG_ERROR, kind: 'config' })
      }

      if (failure.status >= 500) {
        return new RetriableError({
          error: PAIR_UNAVAILABLE_ERROR,
          delayType: 'step',
          delayInMs: 'default',
          kind: 'third-party',
        })
      }

      return new StepError({
        name: `Pair returned HTTP ${failure.status}`,
        solution: UNEXPECTED_ERROR_SOLUTION,
        kind: 'internal',
      })
    }
    case 'unexpected-body': {
      return new StepError({
        name: 'Pair sent a response that Plumber could not read',
        solution: UNEXPECTED_ERROR_SOLUTION,
        kind: 'internal',
      })
    }
  }
}
