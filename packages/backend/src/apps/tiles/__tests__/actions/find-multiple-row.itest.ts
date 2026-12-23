import type { IGlobalVariable } from '@plumber/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { FOR_EACH_INPUT_SOURCE } from '@/apps/toolbox/common/constants'
import StepError from '@/errors/step'
import {
  generateMockContext,
  generateMockTable,
  generateMockTableColumns,
  generateMockTableRowData,
} from '@/graphql/__tests__/mutations/tiles/table.mock'
import Flow from '@/models/flow'
import Step from '@/models/step'
import TableColumnMetadata from '@/models/table-column-metadata'
import TableMetadata from '@/models/table-metadata'
import * as ddbTableRowFunctions from '@/models/tiles/dynamodb/table-row/functions'
import { getTableOperations } from '@/models/tiles/factory'
import * as pgTableRowFunctions from '@/models/tiles/pg/table-row-functions'
import type { DatabaseType, TableRowFilter } from '@/models/tiles/types'
import { TableRowFilterOperator } from '@/models/tiles/types'
import type User from '@/models/user'
import type Context from '@/types/express/context'

import tiles from '../..'
import findMultipleRowsAction from '../../actions/find-multiple-rows'
import { FIND_MULTIPLE_ROWS_LIMIT } from '../../common/constants'

const TILE_SCAN_LIMIT = 3

describe.each([['ddb'], ['pg']] as const)(
  'findMultipleRowsAction: %s',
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

      const originalData = generateMockTableRowData({
        columnIds: dummyColumnIds,
      })

      const tableOperations = getTableOperations(databaseType)

      for (let i = 0; i < 5; i++) {
        await tableOperations.createTableRow({
          tableId: dummyTable.id,
          data: originalData,
        })
      }

      const flow = await Flow.query().insertGraphAndFetch({
        userId: context.currentUser.id,
        name: 'find multiple rows flow',
        steps: [
          {
            appKey: 'webhook',
            key: 'catchRawWebhook',
            type: 'trigger',
            position: 1,
          },
          {
            appKey: 'tiles',
            key: findMultipleRowsAction.key,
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
          key: findMultipleRowsAction.key,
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
            order: 'asc',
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

    it('should allow owners to find multiple rows', async () => {
      await expect(findMultipleRowsAction.run!($)).resolves.toBeUndefined()
      expect($.setActionItem).toHaveBeenCalled()
    })

    it('should allow editors to find multiple rows', async () => {
      $.user = editor
      await expect(findMultipleRowsAction.run!($)).resolves.toBeUndefined()
      expect($.setActionItem).toHaveBeenCalled()
    })

    it('should not allow viewers to find multiple rows', async () => {
      $.user = viewer
      await expect(findMultipleRowsAction.run!($)).rejects.toThrow(StepError)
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
      await expect(findMultipleRowsAction.run!($)).rejects.toMatchObject({
        message: expect.stringContaining('"name":"Tile not found"'),
        kind: 'config',
      })
    })

    it('should throw a config error if a filter column is not in the tile', async () => {
      const filters = $.step.parameters.filters as TableRowFilter[]
      filters[0].columnId = 'invalid_column'
      await expect(findMultipleRowsAction.run!($)).rejects.toMatchObject({
        message: expect.stringContaining('"name":"Invalid filters"'),
        kind: 'config',
      })
    })

    it('should throw a config error if a filter has no operator', async () => {
      $.step.parameters.filters = [
        { columnId: dummyColumnIds[0], value: 'abc' },
      ]
      await expect(findMultipleRowsAction.run!($)).rejects.toMatchObject({
        message: expect.stringContaining('"name":"Invalid filters"'),
        kind: 'config',
      })
    })

    it.runIf(databaseType === 'ddb')(
      'should skip a filter with no operator if another filter uses its column',
      async () => {
        const filters = $.step.parameters.filters as TableRowFilter[]
        await findMultipleRowsAction.run!($)
        const [withoutSkippedFilter] = vi.mocked($.setActionItem).mock.calls[0]

        $.step.parameters.filters = [
          filters[0],
          { columnId: dummyColumnIds[0], value: 'abc' },
        ]
        await expect(findMultipleRowsAction.run!($)).resolves.toBeUndefined()
        expect($.setActionItem).toHaveBeenLastCalledWith(withoutSkippedFilter)
      },
    )

    it('should call getTableRows with scan limit if exists in step config', async () => {
      const getTableRowsSpy = vi.spyOn(
        databaseType === 'ddb' ? ddbTableRowFunctions : pgTableRowFunctions,
        'getTableRows',
      )

      await findMultipleRowsAction.run!($)
      expect(getTableRowsSpy).toHaveBeenCalledWith({
        columnIds: dummyColumnIds,
        tableId: $.step.parameters.tableId,
        filters: $.step.parameters.filters,
        scanLimit: TILE_SCAN_LIMIT,
        maxRows: FIND_MULTIPLE_ROWS_LIMIT,
        order: 'asc',
        orderByCreatedAt: false,
      })
    })

    it('should order by createdAt for tiles migrated from DynamoDB', async () => {
      await TableMetadata.query()
        .patch({ config: { migratedFromDdb: true } })
        .where({ id: $.step.parameters.tableId })
      const getTableRowsSpy = vi
        .spyOn(
          databaseType === 'ddb' ? ddbTableRowFunctions : pgTableRowFunctions,
          'getTableRows',
        )
        .mockResolvedValueOnce({
          rows: [],
          stringifiedCursor: undefined,
        })
      await findMultipleRowsAction.run!($)
      expect(getTableRowsSpy).toHaveBeenCalledWith(
        expect.objectContaining({ orderByCreatedAt: true }),
      )
    })

    it.each([
      ['no lookup conditions', false],
      ['lookup conditions that match every row', true],
    ])(
      'should fetch at most 500 rows from a larger Tile with %s',
      async (_, withFilter) => {
        // The scan limit in the step config would stop the scan before 500 rows.
        await Step.query().findById($.step.id).patch({ config: {} })
        const tableOperations = getTableOperations(databaseType)
        await tableOperations.createTableRows({
          tableId: dummyTable.id,
          dataArray: Array.from({ length: 520 }, () =>
            generateMockTableRowData({ columnIds: dummyColumnIds }),
          ),
        })
        $.step.parameters.filters = withFilter
          ? [
              {
                columnId: dummyColumnIds[0],
                operator: TableRowFilterOperator.BeginsWith,
                value: 'test_',
              },
            ]
          : []

        const { rows: matchingRows } = await tableOperations.getTableRows({
          tableId: dummyTable.id,
          columnIds: dummyColumnIds,
          filters: $.step.parameters.filters as TableRowFilter[],
          order: 'asc',
        })

        expect(matchingRows).toHaveLength(525)

        const getTableRowsSpy = vi.spyOn(
          databaseType === 'ddb' ? ddbTableRowFunctions : pgTableRowFunctions,
          'getTableRows',
        )

        await findMultipleRowsAction.run!($)

        const { rows: fetchedRows } =
          await getTableRowsSpy.mock.results[0].value

        expect(fetchedRows).toHaveLength(FIND_MULTIPLE_ROWS_LIMIT)
        expect(fetchedRows[0].rowId).toBe(matchingRows[0].rowId)
        expect(fetchedRows[FIND_MULTIPLE_ROWS_LIMIT - 1].rowId).toBe(
          matchingRows[FIND_MULTIPLE_ROWS_LIMIT - 1].rowId,
        )
        expect($.setActionItem).toHaveBeenCalledWith({
          raw: expect.objectContaining({
            rowsFound: FIND_MULTIPLE_ROWS_LIMIT,
            data: expect.objectContaining({
              rows: fetchedRows,
              columns: expect.arrayContaining(
                dummyColumnIds.map((id) =>
                  expect.objectContaining({
                    id,
                    value: `data.rows.*.data.${id}`,
                  }),
                ),
              ),
              inputSource: FOR_EACH_INPUT_SOURCE.TILES,
            }),
          }),
        })
      },
    )
  },
)
