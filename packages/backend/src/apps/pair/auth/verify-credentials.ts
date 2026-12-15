import type { IGlobalVariable } from '@plumber/types'
import { fromZodError } from 'zod-validation-error'

import { ConnectionVerificationError } from '@/errors/graphql-errors'
import logger from '@/helpers/logger'
import Connection from '@/models/connection'

import { getAssistant } from '../common/assistants-api'
import {
  ALREADY_ADDED_MESSAGE,
  getConnectionFailureMessage,
  getDifferentAssistantMessage,
  PAIR_CONNECTION_ERROR_CODES,
} from './connection-errors'
import { authDataSchema } from './schema'

// The edit flow submits only the new key, so the stored row holds the assistant id.
const getStoredAssistantId = async (
  connectionId: string | undefined,
): Promise<string | null> => {
  if (!connectionId) {
    return null
  }

  const connection = await Connection.query().findById(connectionId)
  const assistantId = connection?.formattedData?.assistantId

  return typeof assistantId === 'string' ? assistantId : null
}

const hasAddedAssistant = async (
  $: IGlobalVariable,
  assistantId: string,
): Promise<boolean> => {
  if (!$.user) {
    throw new Error('Missing user while verifying a Pair connection')
  }

  const query = Connection.query().where({
    key: $.app.key,
    user_id: $.user.id,
    verified: true,
  })

  if ($.auth.connectionId) {
    query.whereNot({ id: $.auth.connectionId })
  }

  const connections = await query

  return connections.some(
    (connection) => connection.formattedData?.assistantId === assistantId,
  )
}

const verifyCredentials = async ($: IGlobalVariable): Promise<void> => {
  const authData = authDataSchema.safeParse($.auth.data)

  if (authData.success === false) {
    throw new ConnectionVerificationError(
      fromZodError(authData.error).details[0].message,
      PAIR_CONNECTION_ERROR_CODES.failed,
    )
  }

  const { apiKey } = authData.data
  const result = await getAssistant($, apiKey)

  if (result.ok === false) {
    logger.warn('Failed to get Pair assistant while verifying connection', {
      event: 'pair-assistant-verify-failed',
      connectionId: $.auth.connectionId,
      failure: result.failure,
    })

    throw new ConnectionVerificationError(
      getConnectionFailureMessage(result.failure),
      PAIR_CONNECTION_ERROR_CODES.failed,
    )
  }

  const assistant = result.data
  const storedAssistantId = await getStoredAssistantId($.auth.connectionId)

  if (storedAssistantId !== null && storedAssistantId !== assistant.id) {
    throw new ConnectionVerificationError(
      getDifferentAssistantMessage(assistant.name),
      PAIR_CONNECTION_ERROR_CODES.differentAssistant,
    )
  }

  if (await hasAddedAssistant($, assistant.id)) {
    throw new ConnectionVerificationError(
      ALREADY_ADDED_MESSAGE,
      PAIR_CONNECTION_ERROR_CODES.alreadyAdded,
    )
  }

  await $.auth.set({
    apiKey,
    assistantId: assistant.id,
    outputFieldsLastModified: assistant.outputFieldsLastModified,
    screenName: assistant.name,
  })
}

export default verifyCredentials
