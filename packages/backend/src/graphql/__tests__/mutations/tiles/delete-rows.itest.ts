import { beforeEach, describe, expect, it, vi } from 'vitest'

import { ForbiddenError } from '@/errors/graphql-errors'
import deleteRows from '@/graphql/mutations/tiles/delete-rows'
import type TableMetadata from '@/models/table-metadata'
import * as ddbTableRowFunctions from '@/models/tiles/dynamodb/table-row/functions'
import * as pgTableRowFunctions from '@/models/tiles/pg/table-row-functions'
import type { DatabaseType } from '@/models/tiles/types'
import type User from '@/models/user'
import type Context from '@/types/express/context'

import {
  generateMockContext,
  generateMockTable,
  generateMockTableColumns,
  generateMockTableRowData,
} from './table.mock'

const pgDeleteTableRowsSpy = vi.spyOn(pgTableRowFunctions, 'deleteTableRows')
const ddbDeleteTableRowsSpy = vi.spyOn(ddbTableRowFunctions, 'deleteTableRows')

const NUM_ROWS_TO_GENERATE = 35

describe.each<[DatabaseType]>([['pg'], ['ddb']])(
  'delete rows mutation: %s',
  (databaseType: DatabaseType) => {
    let context: Context
    let dummyTable: TableMetadata
    let rowIds: string[] = []
    let editor: User
    let viewer: User

    const isPg = databaseType === 'pg'

    const deleteTableRowsSpy = isPg
      ? pgDeleteTableRowsSpy
      : ddbDeleteTableRowsSpy

    const otherDeleteTableRowsSpy = isPg
      ? ddbDeleteTableRowsSpy
      : pgDeleteTableRowsSpy

    const getTableRowCount = isPg
      ? pgTableRowFunctions.getTableRowCount
      : ddbTableRowFunctions.getTableRowCount

    beforeEach(async () => {
      context = await generateMockContext()

      const mockTable = await generateMockTable({
        userId: context.currentUser.id,
        databaseType: databaseType as 'ddb' | 'pg',
      })

      dummyTable = mockTable.table
      editor = mockTable.editor
      viewer = mockTable.viewer

      const columnIds = await generateMockTableColumns({
        tableId: dummyTable.id,
        numColumns: 5,
        databaseType: databaseType as 'ddb' | 'pg',
      })

      // populate with rows
      const dataArray = new Array(NUM_ROWS_TO_GENERATE)
        .fill(null)
        .map(() => generateMockTableRowData({ columnIds }))

      if (databaseType === 'ddb') {
        rowIds = await ddbTableRowFunctions.createTableRows({
          tableId: dummyTable.id,
          dataArray,
        })
      } else {
        rowIds = await pgTableRowFunctions.createTableRows({
          tableId: dummyTable.id,
          dataArray,
        })
      }

      pgDeleteTableRowsSpy.mockClear()
      ddbDeleteTableRowsSpy.mockClear()
    })

    it('should delete rows with given ids', async () => {
      const slicedRows = rowIds.slice(0, 5)

      const success = await deleteRows(
        {},
        { input: { tableId: dummyTable.id, rowIds: slicedRows } },
        context,
      )

      expect(success).toStrictEqual(slicedRows)

      expect(deleteTableRowsSpy).toHaveBeenCalledWith({
        tableId: dummyTable.id,
        rowIds: slicedRows,
      })
      expect(otherDeleteTableRowsSpy).not.toHaveBeenCalled()

      const count = await getTableRowCount({ tableId: dummyTable.id })

      expect(count).toStrictEqual(NUM_ROWS_TO_GENERATE - 5)
    })

    it('should be able to delete more than 25 rows', async () => {
      const success = await deleteRows(
        {},
        { input: { tableId: dummyTable.id, rowIds } },
        context,
      )

      expect(success).toStrictEqual(rowIds)

      expect(deleteTableRowsSpy).toHaveBeenCalledWith({
        tableId: dummyTable.id,
        rowIds,
      })
      expect(otherDeleteTableRowsSpy).not.toHaveBeenCalled()

      const count = await getTableRowCount({ tableId: dummyTable.id })

      expect(count).toStrictEqual(0)
    })

    it('should not throw an error if row id does not exist', async () => {
      const invalidRowIds = ['invalid row id 123', 'invalid row id 456']

      await expect(
        deleteRows(
          {},
          { input: { tableId: dummyTable.id, rowIds: invalidRowIds } },
          context,
        ),
      ).resolves.toStrictEqual(invalidRowIds)

      expect(deleteTableRowsSpy).toHaveBeenCalledWith({
        tableId: dummyTable.id,
        rowIds: invalidRowIds,
      })
      expect(otherDeleteTableRowsSpy).not.toHaveBeenCalled()
    })

    it('should allow collaborators with edit rights to call this function', async () => {
      const slicedRows = rowIds.slice(0, 5)

      context.currentUser = editor
      await expect(
        deleteRows(
          {},
          { input: { tableId: dummyTable.id, rowIds: slicedRows } },
          context,
        ),
      ).resolves.toStrictEqual(slicedRows)
    })

    it('should throw an error if user does not have edit access', async () => {
      const slicedRows = rowIds.slice(0, 5)

      context.currentUser = viewer
      await expect(
        deleteRows(
          {},
          { input: { tableId: dummyTable.id, rowIds: slicedRows } },
          context,
        ),
      ).rejects.toThrow(ForbiddenError)
    })
  },
)
