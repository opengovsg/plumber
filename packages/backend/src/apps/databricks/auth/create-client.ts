import type { LogLevel } from '@databricks/sql'
import { DBSQLClient } from '@databricks/sql'
import type { ConnectionOptions } from '@databricks/sql/dist/contracts/IDBSQLClient'
import type IDBSQLClient from '@databricks/sql/dist/contracts/IDBSQLClient'
import type { IGlobalVariable } from '@plumber/types'

import logger from '@/helpers/logger'

import { resolveSchemaName } from '../common/construct-schema-name'
import { resolveDatabricksConnection } from './resolve-connection'
import { getDatabricksToken } from './token-persistence'

interface CreateSessionOptions {
  skipSchema?: boolean
}

export const createSession = async (
  $: IGlobalVariable,
  options?: CreateSessionOptions,
) => {
  const connection = resolveDatabricksConnection($)
  const { credentials } = connection
  const schemaName = await resolveSchemaName($)

  const client: DBSQLClient = new DBSQLClient({
    logger: {
      log(level: LogLevel, message: string) {
        logger[level]({
          userId: $.user?.id,
          stepId: $.step?.id,
          flowId: $.flow?.id,
          testRun: $.execution?.testRun,
          event: 'databricks-client-log',
          message,
        })
      },
    },
  })

  const token = await getDatabricksToken(connection)

  const connectOptions = {
    authType: 'access-token',
    host: credentials.serverHostname,
    path: credentials.httpPath,
    token,
  } satisfies ConnectionOptions

  let connectedClient: IDBSQLClient | undefined

  try {
    connectedClient = await client.connect(connectOptions)

    const session = await connectedClient.openSession({
      initialSchema: options?.skipSchema ? undefined : schemaName,
      initialCatalog: credentials.catalog,
    })

    const endSession = async () => {
      try {
        await session.close()
        await connectedClient?.close()
      } catch (error) {
        logger.warn('Unable to close session', error)
      }
    }

    return { session, endSession, credentials, schemaName }
  } catch (error) {
    // Clean up the connected client if it was created
    if (connectedClient) {
      await connectedClient.close().catch(() => {})
    }

    logger.error('Failed to connect to Databricks', {
      event: 'databricks-connect-error',
      error,
    })
    throw new Error('Failed to connect to Databricks', { cause: error })
  }
}
