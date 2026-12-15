import type { IGlobalVariable } from '@plumber/types'

import logger from '@/helpers/logger'

import { createSession } from './create-client'

export const checkSchemaExists = async (
  $: IGlobalVariable,
): Promise<boolean> => {
  // Open the session without an initialSchema; getSchemas() would fail against
  // a schema that doesn't exist yet.
  const { session, endSession, credentials, schemaName } = await createSession(
    $,
    { skipSchema: true },
  )

  try {
    const operation = await session.getSchemas({
      catalogName: credentials.catalog,
      schemaName,
    })

    const schemas = await operation.fetchAll()

    return schemas.length > 0
  } catch (error) {
    logger.error('Failed to check schema existence in Databricks', {
      event: 'databricks-check-schema-error',
      error,
    })
    throw new Error('Failed to check schema existence in Databricks', {
      cause: error,
    })
  } finally {
    await endSession()
  }
}
