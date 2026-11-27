import type { IGlobalVariable } from '@plumber/types'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import StepError from '@/errors/step'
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
    let viewer: User
    let $: IGlobalVariable

    beforeEach(async () => {
      context = await generateMockContext()

      const mockTable = await generateMockTable({
        userId: context.currentUser.id,
        databaseType,
      })

      dummyTable = mockTable.table
      editor = mockTable.editor
      viewer = mockTable.viewer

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

      $ = fromPartial<IGlobalVariable>({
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
      })
    })

    it('should allow owners to create row', async () => {
      await expect(createRowAction.run!($)).resolves.toBeUndefined()
      expect($.setActionItem).toHaveBeenCalled()
    })

    it('should allow editors to create row', async () => {
      $.user = editor
      await expect(createRowAction.run!($)).resolves.toBeUndefined()
      expect($.setActionItem).toHaveBeenCalled()
    })

    it('should not allow viewers to create row', async () => {
      $.user = viewer
      await expect(createRowAction.run!($)).rejects.toThrow(StepError)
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
