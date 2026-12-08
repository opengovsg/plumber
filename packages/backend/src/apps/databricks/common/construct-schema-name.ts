import type { IGlobalVariable } from '@plumber/types'

import logger from '@/helpers/logger'
import Connection from '@/models/connection'

import { APP_KEY } from './constants'

export const constructSchemaNameFromEmail = (email: string): string =>
  email.replaceAll(/[^a-zA-Z0-9]/gu, '_').toLowerCase()

// IMPORTANT: use the connection owner, not $.user. Collaborators run steps as
// themselves on the owner's connection.
export const resolveSchemaName = async (
  $: IGlobalVariable,
): Promise<string> => {
  if (!$.auth?.connectionId) {
    throw new Error('Not connected to databricks')
  }

  const connection = await Connection.query()
    .findById($.auth.connectionId)
    .withGraphFetched('user')

  // Collaborator-added connections of other apps are ownerless and editable.
  if (!connection || connection.key !== APP_KEY) {
    throw new Error('Not connected to databricks')
  }

  const storedSchemaName = connection.formattedData?.screenName

  if (connection.userId === null) {
    // Pipe transfer copies keep the previous owner's schema.
    if (!storedSchemaName || typeof storedSchemaName !== 'string') {
      throw new Error('Not connected to databricks: missing schema name')
    }

    return storedSchemaName
  }

  if (!connection.user) {
    throw new Error('Not connected to databricks: connection owner not found')
  }

  const schemaName = constructSchemaNameFromEmail(connection.user.email)

  if (schemaName !== storedSchemaName) {
    logger.warn('Databricks schema differs from stored connection data', {
      event: 'databricks-schema-mismatch',
      connectionId: connection.id,
      userId: $.user?.id,
      flowId: $.flow?.id,
      stepId: $.step?.id,
    })
  }

  return schemaName
}
