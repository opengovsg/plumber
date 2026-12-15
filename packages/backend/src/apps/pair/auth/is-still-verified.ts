import type { IGlobalVariable } from '@plumber/types'

import { getAssistant } from '../common/assistants-api'
import { getConnectionFailureMessage } from './connection-errors'
import { connectedAuthDataSchema } from './schema'

const isStillVerified = async ($: IGlobalVariable): Promise<boolean> => {
  const { apiKey } = connectedAuthDataSchema.parse($.auth.data)
  const result = await getAssistant($, apiKey)

  if (result.ok === false) {
    // The step panel shows one line, so drop the follow-up.
    const [headline] = getConnectionFailureMessage(result.failure).split('\n')
    throw new Error(headline)
  }

  // Owners can rename an assistant in Pair.
  await $.auth.set({ screenName: result.data.name })

  return true
}

export default isStillVerified
