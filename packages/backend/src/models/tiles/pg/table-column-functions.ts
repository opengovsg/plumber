import { tilesClient } from '@/config/tiles-database'

export const createTableColumns = async (
  tableId: string,
  columnIds: string[],
) =>
  tilesClient.transaction(async (trx) =>
    trx.schema.alterTable(tableId, (table) => {
      columnIds.forEach((columnId) => {
        table.text(columnId)
      })
    }),
  )

export const deleteTableColumns = async (
  tableId: string,
  columnIds: string[],
) =>
  tilesClient.transaction(async (trx) =>
    trx.schema.alterTable(tableId, (table) => {
      columnIds.forEach((columnId) => {
        table.dropColumn(columnId)
      })
    }),
  )
