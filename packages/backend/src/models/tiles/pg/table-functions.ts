import { tilesClient } from '@/config/tiles-database'

export const createTable = (tableId: string, columnIds: string[]) =>
  tilesClient.schema.createTable(tableId, (table) => {
    table.string('rowId').primary()
    columnIds.forEach((columnId) => {
      table.text(columnId)
    })
    table.timestamps(true, true, true)
  })

export const deleteTable = (tableId: string) =>
  tilesClient.schema.dropTableIfExists(tableId)
