import type { PairApiFailure } from '../common/assistants-api'

// The connection modal shows the first line as the headline and later lines
// as the follow-up.
const PAIR_UNAVAILABLE_MESSAGE =
  "Can't reach Pair right now.\nYour API key was not saved. Try again in a few minutes."

export const PAIR_CONNECTION_ERROR_CODES = {
  failed: 'PAIR_CONNECTION_FAILED',
  alreadyAdded: 'PAIR_ASSISTANT_ALREADY_ADDED',
  differentAssistant: 'PAIR_DIFFERENT_ASSISTANT',
} as const

export const ALREADY_ADDED_MESSAGE =
  'You have already added this Pair assistant.\nChoose it from your list. If its key changed, update the key on that connection instead.'

export const getDifferentAssistantMessage = (assistantName: string): string =>
  `This API key is for a different assistant, ${assistantName}.\nTo use ${assistantName}, add it as a new Pair assistant.`

export const getConnectionFailureMessage = (
  failure: PairApiFailure,
): string => {
  if (failure.type !== 'pair-error') {
    return failure.type === 'unexpected-body'
      ? 'Pair sent a response that Plumber could not read.\nTry again later, or contact Plumber support.'
      : PAIR_UNAVAILABLE_MESSAGE
  }

  switch (failure.code) {
    case 'UNAUTHORIZED': {
      return "This API key is not valid.\nCheck the key in Pair, or ask the assistant's owner for the current key."
    }
    case 'API_KEY_EXPIRED': {
      return "This API key has expired.\nAsk the assistant's owner for a new key."
    }
    case 'API_DISABLED': {
      return 'The Assistants API is turned off for this assistant.\nContact support@pair.gov.sg to turn it on.'
    }
    default: {
      return PAIR_UNAVAILABLE_MESSAGE
    }
  }
}
