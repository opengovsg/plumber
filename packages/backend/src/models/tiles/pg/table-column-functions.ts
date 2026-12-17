import { tilesClient } from '@/config/tiles-database'

export const createTableColumns = async (
  tableId: string,
  columnIds: string[],
) =>
  await tilesClient.transaction(
    async (trx) =>
      await trx.schema.alterTable(tableId, (table) => {
        columnIds.forEach((columnId) => {
          table.text(columnId)
        })
      }),
  )

export const deleteTableColumns = async (
  tableId: string,
  columnIds: string[],
) =>
  await tilesClient.transaction(
    async (trx) =>
      await trx.schema.alterTable(tableId, (table) => {
        columnIds.forEach((columnId) => {
          table.dropColumn(columnId)
        })
      }),
  )
