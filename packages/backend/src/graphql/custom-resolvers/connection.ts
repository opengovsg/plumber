import { readDatabricksGeneration } from '@/apps/databricks/common/connection-generation'
import { APP_KEY } from '@/apps/databricks/common/constants'
import logger from '@/helpers/logger'
import App from '@/models/app'

import type { Connection, Resolvers } from '../__generated__/types.generated'

type ConnectionResolver = NonNullable<Resolvers['Connection']>

// Parent is always a Connection model row, so key is never null in practice.
const requireKey = (connection: Connection): string => {
  if (!connection.key) {
    throw new Error('Connection is missing key')
  }

  return connection.key
}

const storedScreenName = (connection: Connection): string => {
  const screenName = connection.formattedData?.screenName

  return typeof screenName === 'string' ? screenName : ''
}

const editableLabel: ConnectionResolver['editableLabel'] = async (parent) => {
  const app = await App.findOneByKey(requireKey(parent))

  if (
    app.auth?.connectionType === 'user-added' &&
    app.auth.getEditableConnectionLabel
  ) {
    return app.auth.getEditableConnectionLabel(
      parent.formattedData ?? undefined,
    )
  }

  return storedScreenName(parent)
}

const environment: ConnectionResolver['environment'] = async (parent) => {
  const app = await App.findOneByKey(requireKey(parent))

  return (
    app.auth?.getConnectionEnvironment?.(parent.formattedData ?? undefined) ??
    null
  )
}

const storedGeneration = (formattedData: unknown): string | null => {
  const generation =
    formattedData &&
    typeof formattedData === 'object' &&
    'generation' in formattedData
      ? formattedData.generation
      : undefined

  const parsed = readDatabricksGeneration(generation)

  if (generation != null && parsed == null) {
    logger.error('Databricks connection generation is invalid')
  }

  return parsed
}

const generation: ConnectionResolver['generation'] = (parent) => {
  if (parent.key !== APP_KEY) {
    return null
  }

  return storedGeneration(parent.formattedData)
}

export default {
  editableLabel,
  environment,
  generation,
}
