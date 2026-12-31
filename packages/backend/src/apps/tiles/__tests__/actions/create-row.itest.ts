import type { IGlobalVariable } from '@plumber/types'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  generateMockContext,
  generateMockTable,
  generateMockTableColumns,
  generateMockTableRowData,
} from '@/graphql/__tests__/mutations/tiles/table.mock'
import TableMetadata from '@/models/table-metadata'
import type { DatabaseType } from '@/models/tiles/types'
import type User from '@/models/user'
import type Context from '@/types/express/context'

import tiles from '../..'
import createRowAction from '../../actions/create-row'

describe.each([['ddb'], ['pg']] as const)(
  'tiles create row action: %s',
  (databaseType: DatabaseType) => {
    let context: Context
    let dummyTable: TableMetadata
    let dummyColumnIds: string[]
    let editor: User
    let $: IGlobalVariable

    beforeEach(async () => {
      context = await generateMockContext()

      const mockTable = await generateMockTable({
        userId: context.currentUser.id,
        databaseType,
      })

      dummyTable = mockTable.table
      editor = mockTable.editor

      dummyColumnIds = await generateMockTableColumns({
        tableId: dummyTable.id,
        numColumns: 5,
        databaseType,
      })

      const validData = generateMockTableRowData({ columnIds: dummyColumnIds })

      const rowData = Object.keys(validData).map((columnId) => ({
        columnId,
        cellValue: validData[columnId],
      }))

      $ = {
        user: context.currentUser,
        flow: {
          id: '123',
          userId: context.currentUser.id,
        },
        step: {
          id: '456',
          appKey: tiles.name,
          key: createRowAction.key,
          position: 2,
          parameters: {
            tableId: dummyTable.id,
            rowData,
          },
        },
        app: {
          name: tiles.name,
        },
        setActionItem: vi.fn<IGlobalVariable['setActionItem']>(),
      } as unknown as IGlobalVariable
    })

    it('should throw correct error if Tile deleted', async () => {
      $.user = editor
      await TableMetadata.query()
        .patch({
          deletedAt: new Date().toISOString(),
        })
        .where({ id: $.step.parameters.tableId })
      await expect(createRowAction.run!($)).rejects.toMatchObject({
        message: expect.stringContaining('"name":"Tile not found"'),
        kind: 'config',
      })
    })

    it('should throw a config error if a column ID is not in the tile', async () => {
      $.step.parameters.rowData = [
        { columnId: 'invalid_column', cellValue: '123' },
      ]
      await expect(createRowAction.run!($)).rejects.toMatchObject({
        message: expect.stringContaining('"name":"Invalid column ID(s)"'),
        kind: 'config',
      })
    })
  },
)
