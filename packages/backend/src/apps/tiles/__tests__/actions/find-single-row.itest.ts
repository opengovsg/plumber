import type { IGlobalVariable } from '@plumber/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  generateMockContext,
  generateMockTable,
  generateMockTableColumns,
  generateMockTableRowData,
} from '@/graphql/__tests__/mutations/tiles/table.mock'
import Flow from '@/models/flow'
import TableColumnMetadata from '@/models/table-column-metadata'
import TableMetadata from '@/models/table-metadata'
import * as ddbTableRowFunctions from '@/models/tiles/dynamodb/table-row/functions'
import { getTableOperations } from '@/models/tiles/factory'
import * as pgTableRowFunctions from '@/models/tiles/pg/table-row-functions'
import type { DatabaseType, TableRowFilter } from '@/models/tiles/types'
import type User from '@/models/user'
import type Context from '@/types/express/context'

import tiles from '../..'
import findSingleRowAction from '../../actions/find-single-row'

const TILE_SCAN_LIMIT = 100

describe.each([['ddb'], ['pg']] as const)(
  'tiles find single row action: %s',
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

      const originalData = generateMockTableRowData({
        columnIds: dummyColumnIds,
      })

      const tableOperations = getTableOperations(databaseType)
      await tableOperations.createTableRow({
        tableId: dummyTable.id,
        data: originalData,
      })

      const flow = await Flow.query().insertGraphAndFetch({
        userId: context.currentUser.id,
        name: 'find single row flow',
        steps: [
          {
            appKey: 'webhook',
            key: 'catchRawWebhook',
            type: 'trigger',
            position: 1,
          },
          {
            appKey: 'tiles',
            key: findSingleRowAction.key,
            type: 'action',
            position: 2,
            config: { adminOverride: { tileScanLimit: TILE_SCAN_LIMIT } },
          },
        ],
      })

      const [, actionStep] = flow.steps

      $ = {
        user: context.currentUser,
        flow: {
          id: flow.id,
          userId: context.currentUser.id,
        },
        execution: {
          id: '789',
        },
        step: {
          id: actionStep.id,
          appKey: tiles.name,
          key: findSingleRowAction.key,
          position: 2,
          parameters: {
            tableId: dummyTable.id,
            filters: [
              {
                columnId: dummyColumnIds[0],
                operator: 'equals',
                value: originalData[dummyColumnIds[0]],
              },
            ] as TableRowFilter[],
          },
        },
        app: {
          name: tiles.name,
        },
        setActionItem: vi.fn<IGlobalVariable['setActionItem']>(),
      } as unknown as IGlobalVariable
    })

    afterEach(() => {
      vi.clearAllMocks()
      vi.restoreAllMocks()
    })

    it('should throw correct error if Tile deleted', async () => {
      $.user = editor
      await TableMetadata.query()
        .patch({
          deletedAt: new Date().toISOString(),
        })
        .where({ id: $.step.parameters.tableId })
      await TableColumnMetadata.query()
        .patch({
          deletedAt: new Date().toISOString(),
        })
        .where({ table_id: $.step.parameters.tableId })
      await expect(findSingleRowAction.run!($)).rejects.toMatchObject({
        message: expect.stringContaining('"name":"Tile not found"'),
        kind: 'config',
      })
    })

    it('should throw a config error if a filter column is not in the tile', async () => {
      const filters = $.step.parameters.filters as TableRowFilter[]
      filters[0].columnId = 'invalid_column'
      await expect(findSingleRowAction.run!($)).rejects.toMatchObject({
        message: expect.stringContaining('"name":"Invalid filters"'),
        kind: 'config',
      })
    })

    it('should throw a config error if a filter has no operator', async () => {
      $.step.parameters.filters = [
        { columnId: dummyColumnIds[0], value: 'abc' },
      ]
      await expect(findSingleRowAction.run!($)).rejects.toMatchObject({
        message: expect.stringContaining('"name":"Invalid filters"'),
        kind: 'config',
      })
    })

    it('should throw a config error if the found row is deleted before it is read', async () => {
      // oxlint-disable-next-line landmines-testing/no-test-doubles -- simulates another request deleting the row between the two reads
      vi.spyOn(
        databaseType === 'ddb' ? ddbTableRowFunctions : pgTableRowFunctions,
        'getRawRowById',
      ).mockResolvedValueOnce(null)
      await expect(findSingleRowAction.run!($)).rejects.toMatchObject({
        message: expect.stringContaining('"name":"Row not found"'),
        kind: 'config',
      })
    })

    it.runIf(databaseType === 'ddb')(
      'should skip a filter with no operator if another filter uses its column',
      async () => {
        const filters = $.step.parameters.filters as TableRowFilter[]
        $.step.parameters.filters = [
          filters[0],
          { columnId: dummyColumnIds[0], value: 'abc' },
        ]
        await expect(findSingleRowAction.run!($)).resolves.toBeUndefined()
        expect($.setActionItem).toHaveBeenCalledWith({
          raw: expect.objectContaining({ rowsFound: 1 }),
        })
      },
    )

    it.each([
      [false, 'asc'],
      [true, 'desc'],
    ] as const)(
      'should look up with the scan limit and order when returnLastRow is %s',
      async (returnLastRow, order) => {
        const findFirstSpy = vi.spyOn(
          databaseType === 'ddb' ? ddbTableRowFunctions : pgTableRowFunctions,
          'findFirstMatchingRow',
        )

        $.step.parameters.returnLastRow = returnLastRow

        await findSingleRowAction.run!($)

        expect(findFirstSpy).toHaveBeenCalledWith({
          tableId: $.step.parameters.tableId,
          filters: $.step.parameters.filters,
          scanLimit: TILE_SCAN_LIMIT,
          order,
        })
      },
    )
  },
)
