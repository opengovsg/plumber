import { chunk } from 'lodash'

import { _batchCreate } from '@/models/tiles/dynamodb/table-row'
import { getTableOperations } from '@/models/tiles/factory'
import type { DatabaseType } from '@/models/tiles/types'

import { generateMockTableRowData } from '../../mutations/tiles/table.mock'

export const insertMockTableRows = async (
  tableId: string,
  numRowsToInsert: number,
  columnIds: string[],
  databaseType: DatabaseType,
): Promise<string[]> => {
  const rows = []

  for (let i = 0; i < numRowsToInsert; i++) {
    rows.push(generateMockTableRowData({ columnIds }))
  }

  const tableOperations = getTableOperations(databaseType)
  const chunks = chunk(rows, 100)
  const rowIds = []

  for (const dataArray of chunks) {
    const addedRowsIds = await tableOperations.createTableRows({
      tableId,
      dataArray,
    })

    rowIds.push(...addedRowsIds)
  }

  return rowIds
}
