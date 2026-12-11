import { tilesClient } from '@/config/tiles-database'

export const checkIfTableExists = async (tableId: string) =>
  tilesClient.schema.hasTable(tableId)

export const checkIfTableHasColumn = async (
  tableId: string,
  columnName: string,
) => tilesClient.schema.hasColumn(tableId, columnName)

export const selectAllRows = async (tableId: string) =>
  tilesClient(tableId).select('*')
