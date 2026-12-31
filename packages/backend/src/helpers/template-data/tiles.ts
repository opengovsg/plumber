import type { IJSONObject, TileTemplateData } from '@plumber/types'
import { z } from 'zod'

import {
  TILE_COL_DATA_KEY,
  TILE_COL_POS_KEY,
  TILE_ID_KEY,
} from '@/db/storage/constants'
import logger from '@/helpers/logger'
import TableMetadata from '@/models/table-metadata'
import { getTableOperations } from '@/models/tiles/factory'

import type { TemplateDataCleanup, TemplateDataHandler } from './types'

const PG_DUPLICATE_TABLE = '42P07'

const tileTemplateDataSchema = z.object({
  name: z.string(),
  columns: z.array(z.string()),
  rowData: z.array(z.record(z.string(), z.json())).optional(),
}) satisfies z.ZodType<TileTemplateData>

// This replaces the keys of columns which are names to the column ids for row data
// e.g. { Rating: 5 } --> { column_id: 5 }
const replaceColumnNamesWithIds = (
  rowData: IJSONObject[],
  columnNameToIdMap: Record<string, string>,
) => {
  const replacedRowData: IJSONObject[] = []

  for (const row of rowData) {
    const newRow: IJSONObject = {}

    for (const key in row) {
      if (!columnNameToIdMap[key]) {
        throw new Error(
          `Unable to find tiles column id for specified column name: ${key} when inserting row data`,
        )
      }

      const newKey = columnNameToIdMap[key]
      newRow[newKey] = row[key]
    }

    replacedRowData.push(newRow)
  }

  return replacedRowData
}

const isDuplicateTableError = (error: unknown): boolean =>
  (error as { code?: unknown } | null)?.code === PG_DUPLICATE_TABLE

const dropRolledBackTileTable = async (tableId: string): Promise<void> => {
  // IMPORTANT: committed metadata means the tile exists for its owner.
  const committedTable = await TableMetadata.query()
    .findById(tableId)
    .withSoftDeleted()

  if (committedTable) {
    throw new Error(`Kept tile table ${tableId} because its metadata exists`)
  }

  await getTableOperations('pg').deleteTable(tableId)
}

export const tileTemplateDataHandler: TemplateDataHandler<TileTemplateData> = {
  schema: tileTemplateDataSchema,
  async create({ user, templateData, position, trx, addCleanup }) {
    const { name, columns, rowData } = templateData

    try {
      // Inside trx so a failed Postgres table creation rolls back the metadata.
      const table = await user.$relatedQuery('tables', trx).insertGraph({
        name,
        role: 'owner',
        db: 'pg',
        columns: columns.map((column, index) => ({
          name: column,
          position: index,
        })),
      })

      const columnIds = [...table.columns]
        .sort((a, b) => a.position - b.position)
        .map((column) => column.id)

      const columnNameToIdMap: Record<string, string> = {}

      for (const tableColumn of table.columns) {
        columnNameToIdMap[tableColumn.name] = tableColumn.id
      }

      // IMPORTANT: map rows before createTable, which commits outside trx.
      const rows = replaceColumnNamesWithIds(rowData ?? [], columnNameToIdMap)

      const tableOperations = getTableOperations('pg')
      const cleanup: TemplateDataCleanup = {
        resourceId: table.id,
        run: () => dropRolledBackTileTable(table.id),
      }

      try {
        await tableOperations.createTable(table.id, columnIds)
      } catch (error) {
        // A lost reply can hide a created table.
        // A duplicate table predates this attempt.
        if (!isDuplicateTableError(error)) {
          addCleanup(cleanup)
        }

        throw error
      }

      addCleanup(cleanup)

      if (rows.length) {
        await tableOperations.createTableRows({
          tableId: table.id,
          dataArray: rows,
        })
      }

      return {
        placeholders: {
          [TILE_ID_KEY(position)]: table.id,
          [TILE_COL_DATA_KEY(position)]: columnNameToIdMap,
          [TILE_COL_POS_KEY(position)]: columnIds,
        },
        templateConfig: { tileId: table.id },
      }
    } catch (e) {
      logger.error(e)
      throw new Error('Creation of tile ran into an issue')
    }
  },
}
