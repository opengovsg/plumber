import type {
  DynamicDataOutput,
  IDynamicData,
  IGlobalVariable,
} from '@plumber/types'

import logger from '@/helpers/logger'

import { createSession } from '../auth/create-client'
import type { DatabrickTableRes } from '../common/types'

const dynamicData: IDynamicData = {
  name: 'List Table Names',
  key: 'databricks-list-table-names',

  async run($: IGlobalVariable): Promise<DynamicDataOutput> {
    const { session, endSession, credentials, schemaName } =
      await createSession($)

    try {
      const operation = await session.getTables({
        catalogName: credentials.catalog,
        schemaName,
        tableTypes: ['TABLE'],
      })

      const tables = (await operation.fetchAll({
        maxRows: 1000,
      })) as DatabrickTableRes[]

      return {
        data: tables.map((row) => ({
          name: row.TABLE_NAME,
          value: row.TABLE_NAME,
        })),
      }
    } catch (error) {
      logger.error({
        event: 'databricks-list-table-names',
        error,
      })

      return {
        data: [],
        error: {
          message: 'Failed to list table names',
        },
      }
    } finally {
      await endSession()
    }
  },
}

export default dynamicData
