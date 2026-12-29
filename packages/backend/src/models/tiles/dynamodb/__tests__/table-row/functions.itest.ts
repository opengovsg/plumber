import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  generateMockContext,
  generateMockTable,
  generateMockTableColumns,
  generateMockTableRowData,
} from '@/graphql/__tests__/mutations/tiles/table.mock'
import type TableMetadata from '@/models/table-metadata'
import { TableRowFilterOperator } from '@/models/tiles/types'
import type Context from '@/types/express/context'

import {
  createTableRow,
  createTableRows,
  findFirstMatchingRow,
  getRawRowById,
  getTableRowCount,
  getTableRows,
  patchTableRow,
  updateTableRow,
} from '../../table-row/functions'
import { TableRow } from '../../table-row/model'

describe('dynamodb table row functions', () => {
  let dummyTable: TableMetadata
  let dummyColumnIds: string[] = []
  let context: Context

  beforeEach(async () => {
    context = await generateMockContext()

    const mockTable = await generateMockTable({
      userId: context.currentUser.id,
      databaseType: 'ddb',
    })

    dummyTable = mockTable.table

    dummyColumnIds = await generateMockTableColumns({
      tableId: dummyTable.id,
      numColumns: 5,
      databaseType: 'ddb',
    })
  })

  describe(createTableRow, () => {
    it('should create a single row', async () => {
      const data = generateMockTableRowData({
        columnIds: dummyColumnIds,
      })

      const row = await createTableRow({ tableId: dummyTable.id, data })
      expect(row).toBeDefined()
    })
  })

  describe(createTableRows, () => {
    it('should create multiple rows', async () => {
      const dataArray = new Array(1000)
        .fill(null)
        .map(() => generateMockTableRowData({ columnIds: dummyColumnIds }))

      const rows = await createTableRows({ tableId: dummyTable.id, dataArray })
      expect(rows).toBeDefined()
      expect(rows).toHaveLength(1000)
    })
  })

  describe(getTableRowCount, () => {
    it('should get the correct row count', async () => {
      const dataArray = new Array(1000)
        .fill(null)
        .map(() => generateMockTableRowData({ columnIds: dummyColumnIds }))

      await createTableRows({ tableId: dummyTable.id, dataArray })
      const count = await getTableRowCount({ tableId: dummyTable.id })
      expect(count).toStrictEqual(1000)
    })
  })

  describe('get table rows', async () => {
    it('should get all rows with specified columns', async () => {
      const dataArray = []

      for (let i = 0; i < 1000; i++) {
        dataArray.push({
          a: `${i}`,
          b: `string${i}`,
        })
      }

      await createTableRows({ tableId: dummyTable.id, dataArray })

      const { rows } = await getTableRows({
        tableId: dummyTable.id,
        columnIds: ['a', 'b', 'randomcol'],
      })

      expect(rows).toHaveLength(1000)
      // should not include randomcol
      expect(Object.keys(rows[0])).not.toContain('randomcol')
    })

    describe('get table rows with scan limit', () => {
      const TEN_THOUSAND = 10_000
      // i tried using beforeAll hook to cut down the setup time, but couldnt get it to work for this nested describe
      beforeEach(async () => {
        const dataArray = []

        for (let i = 0; i < TEN_THOUSAND; i++) {
          dataArray.push(
            generateMockTableRowData({ columnIds: dummyColumnIds }),
          )
        }

        await createTableRows({ tableId: dummyTable.id, dataArray })
      }, 60_000)

      it(
        'should be able to paginate and get a large number of rows',
        {
          timeout: 60_000,
        },
        async () => {
          const { rows } = await getTableRows({
            tableId: dummyTable.id,
            columnIds: dummyColumnIds,
          })

          expect(rows).toHaveLength(TEN_THOUSAND)
        },
      )

      it(
        'should be able to paginate and get a large number of rows with a scan limit',
        {
          timeout: 60_000,
        },
        async () => {
          const SCAN_LIMIT = 5789

          const { rows } = await getTableRows({
            tableId: dummyTable.id,
            columnIds: dummyColumnIds,
            scanLimit: SCAN_LIMIT,
          })

          expect(rows).toHaveLength(SCAN_LIMIT)
        },
      )

      describe.each([
        ['no filter', false],
        ['a filter matching every row', true],
      ])('with %s', (_, withFilter) => {
        const getFilters = () =>
          withFilter
            ? [
                {
                  columnId: dummyColumnIds[0],
                  operator: TableRowFilterOperator.BeginsWith,
                  value: 'test_',
                },
              ]
            : undefined

        afterEach(() => {
          vi.restoreAllMocks()
        })

        it(
          'should stop fetching once maxRows rows are found',
          { timeout: 60000 },
          async () => {
            const querySpy = vi.spyOn(TableRow.query, 'byCreatedAt')

            const { rows: allRows } = await getTableRows({
              tableId: dummyTable.id,
              filters: getFilters(),
            })

            const pagesForAllRows = querySpy.mock.calls.length
            querySpy.mockClear()

            const { rows } = await getTableRows({
              tableId: dummyTable.id,
              filters: getFilters(),
              maxRows: 500,
            })

            expect(rows).toStrictEqual(allRows.slice(0, 500))
            expect(pagesForAllRows).toBeGreaterThan(1)
            expect(querySpy).toHaveBeenCalledTimes(1)
          },
        )

        it(
          'should return the first match and count every match in one pass',
          { timeout: 60000 },
          async () => {
            const querySpy = vi.spyOn(TableRow.query, 'byCreatedAt')

            const { rows: allRows } = await getTableRows({
              tableId: dummyTable.id,
              filters: getFilters(),
            })

            const pagesForAllRows = querySpy.mock.calls.length
            querySpy.mockClear()

            const firstMatch = await findFirstMatchingRow({
              tableId: dummyTable.id,
              filters: getFilters(),
            })

            expect(firstMatch).toStrictEqual({
              rowId: allRows[0].rowId,
              matchCount: TEN_THOUSAND,
            })
            expect(querySpy).toHaveBeenCalledTimes(pagesForAllRows)
          },
        )

        it(
          'should count only matching rows within the scan limit',
          { timeout: 60000 },
          async () => {
            const firstMatch = await findFirstMatchingRow({
              tableId: dummyTable.id,
              filters: getFilters(),
              scanLimit: 5789,
            })

            expect(firstMatch?.matchCount).toBe(5789)
          },
        )
      })
    })

    it('should get relevant rows based on a single filter', async () => {
      const dataArray = []

      for (let i = 0; i < 1000; i++) {
        dataArray.push({
          a: `${i}`,
          b: `string${i}`,
        })
      }

      await createTableRows({ tableId: dummyTable.id, dataArray })

      // LTE
      const { rows: rows1 } = await getTableRows({
        tableId: dummyTable.id,
        columnIds: ['a', 'b'],
        filters: [
          {
            columnId: 'a',
            operator: TableRowFilterOperator.LessThanOrEquals,
            value: '500',
          },
        ],
      })

      expect(rows1).toHaveLength(501)

      // LT
      const { rows: rows2 } = await getTableRows({
        tableId: dummyTable.id,
        columnIds: ['a', 'b'],
        filters: [
          {
            columnId: 'a',
            operator: TableRowFilterOperator.LessThan,
            value: '500',
          },
        ],
      })

      expect(rows2).toHaveLength(500)

      // GT
      const { rows: rows3 } = await getTableRows({
        tableId: dummyTable.id,
        columnIds: ['a', 'b'],
        filters: [
          {
            columnId: 'a',
            operator: TableRowFilterOperator.GreaterThan,
            value: '500',
          },
        ],
      })

      expect(rows3).toHaveLength(499)

      // GTE
      const { rows: rows4 } = await getTableRows({
        tableId: dummyTable.id,
        columnIds: ['a', 'b'],
        filters: [
          {
            columnId: 'a',
            operator: TableRowFilterOperator.GreaterThanOrEquals,
            value: '500',
          },
        ],
      })

      expect(rows4).toHaveLength(500)

      // EQUALS
      const { rows: rows5 } = await getTableRows({
        tableId: dummyTable.id,
        columnIds: ['a', 'b'],
        filters: [
          {
            columnId: 'a',
            operator: TableRowFilterOperator.Equals,
            value: '500',
          },
        ],
      })

      expect(rows5).toHaveLength(1)

      // Contains
      const { rows: rows6 } = await getTableRows({
        tableId: dummyTable.id,
        columnIds: ['a', 'b'],
        filters: [
          {
            columnId: 'b',
            operator: TableRowFilterOperator.Contains,
            value: '99',
          },
        ],
      })

      expect(rows6).toHaveLength(19)

      // Contains
      const { rows: rows7 } = await getTableRows({
        tableId: dummyTable.id,
        columnIds: ['a', 'b'],
        filters: [
          {
            columnId: 'b',
            operator: TableRowFilterOperator.BeginsWith,
            value: 'string9',
          },
        ],
      })

      expect(rows7).toHaveLength(111)

      // Empty
      const { rows: rows8 } = await getTableRows({
        tableId: dummyTable.id,
        columnIds: ['a', 'b'],
        filters: [
          {
            columnId: 'c',
            operator: TableRowFilterOperator.IsEmpty,
            value: '',
          },
        ],
      })

      expect(rows8).toHaveLength(1000)
    })

    it('empty filter should work with empty string, null and undefined', async () => {
      const dataArray: Parameters<typeof createTableRows>[0]['dataArray'] = []

      ;['', null, 123, 'abc'].forEach((value, index) => {
        dataArray.push({
          a: `${index}`,
          b: value,
        })
      })
      dataArray.push({
        a: `undefined value`,
      })
      await createTableRows({ tableId: dummyTable.id, dataArray })

      // Empty
      const { rows } = await getTableRows({
        tableId: dummyTable.id,
        columnIds: ['a', 'b'],
        filters: [
          {
            columnId: 'b',
            operator: TableRowFilterOperator.IsEmpty,
            value: '',
          },
        ],
      })

      expect(rows).toHaveLength(3)
    })

    describe('findFirstMatchingRow', () => {
      const lessThan = (value: string) => [
        {
          columnId: 'a',
          operator: TableRowFilterOperator.LessThan,
          value,
        },
      ]

      beforeEach(async () => {
        const dataArray = []

        for (let i = 0; i < 1000; i++) {
          dataArray.push({ a: `${i}` })
        }

        await createTableRows({ tableId: dummyTable.id, dataArray })
      })

      it.each(['asc', 'desc'] as const)(
        'should return the first match in %s order with every match counted',
        async (order) => {
          const { rows } = await getTableRows({
            tableId: dummyTable.id,
            filters: lessThan('500'),
            order,
          })

          const firstMatch = await findFirstMatchingRow({
            tableId: dummyTable.id,
            filters: lessThan('500'),
            order,
          })

          expect(firstMatch).toStrictEqual({
            rowId: rows[0].rowId,
            matchCount: 500,
          })
        },
      )

      it('should scan from the same end of the Tile as the lookup order', async () => {
        const ascMatch = await findFirstMatchingRow({
          tableId: dummyTable.id,
          filters: lessThan('10'),
          order: 'asc',
          scanLimit: 100,
        })

        const descMatch = await findFirstMatchingRow({
          tableId: dummyTable.id,
          filters: lessThan('10'),
          order: 'desc',
          scanLimit: 100,
        })

        expect(ascMatch?.matchCount).toBe(10)
        expect(descMatch).toBeNull()
      })

      it('should return null when no row matches', async () => {
        const firstMatch = await findFirstMatchingRow({
          tableId: dummyTable.id,
          filters: lessThan('-1'),
        })

        expect(firstMatch).toBeNull()
      })
    })

    it('should reject maxRows combined with a cursor, even when it is 0', async () => {
      await expect(
        getTableRows({
          tableId: dummyTable.id,
          stringifiedCursor: 'start',
          maxRows: 0,
        }),
      ).rejects.toThrow('stringifiedCursor and maxRows cannot both be provided')
    })

    it('should get relevant rows based on composite filters', async () => {
      const dataArray = []

      for (let i = 0; i < 1000; i++) {
        dataArray.push({
          a: `${i}`,
          b: `string${i}`,
        })
      }

      await createTableRows({ tableId: dummyTable.id, dataArray })

      // LTE & GTE
      const { rows: rows1 } = await getTableRows({
        tableId: dummyTable.id,
        columnIds: ['a', 'b'],
        filters: [
          {
            columnId: 'a',
            operator: TableRowFilterOperator.LessThanOrEquals,
            value: '500',
          },

          {
            columnId: 'a',
            operator: TableRowFilterOperator.GreaterThanOrEquals,
            value: '200',
          },
        ],
      })

      expect(rows1).toHaveLength(301)

      // CONTAINS & BEGINS WITH
      const { rows: rows2 } = await getTableRows({
        tableId: dummyTable.id,
        columnIds: ['a', 'b'],
        filters: [
          {
            columnId: 'b',
            operator: TableRowFilterOperator.Contains,
            value: '99',
          },
          {
            columnId: 'b',
            operator: TableRowFilterOperator.BeginsWith,
            value: 'string9',
          },
        ],
      })

      expect(rows2).toHaveLength(11)

      // IS EMPTY & EQUALS
      const { rows: rows3 } = await getTableRows({
        tableId: dummyTable.id,
        columnIds: ['a', 'b'],
        filters: [
          {
            columnId: 'c',
            operator: TableRowFilterOperator.IsEmpty,
            value: '',
          },
          {
            columnId: 'b',
            operator: TableRowFilterOperator.Equals,
            value: 'string999',
          },
        ],
      })

      expect(rows3).toHaveLength(1)
    })
  })

  describe(getRawRowById, () => {
    it('should get a row by id', async () => {
      const data = generateMockTableRowData({
        columnIds: dummyColumnIds,
      })

      const row = await createTableRow({ tableId: dummyTable.id, data })

      const rawRow = (await getRawRowById({
        tableId: dummyTable.id,
        rowId: row.rowId,
        columnIds: dummyColumnIds,
      }))!

      expect(rawRow.data).toStrictEqual(rawRow.data)
    })

    it('should strip out unspecified columns', async () => {
      const data = generateMockTableRowData({
        columnIds: dummyColumnIds,
      })

      const row = await createTableRow({ tableId: dummyTable.id, data })

      const rawRow = (await getRawRowById({
        tableId: dummyTable.id,
        rowId: row.rowId,
        columnIds: [dummyColumnIds[0]],
      }))!

      expect(Object.keys(rawRow.data)).toStrictEqual([dummyColumnIds[0]])
    })
  })

  describe(updateTableRow, () => {
    it('should update the data map for the row', async () => {
      const data = generateMockTableRowData({
        columnIds: dummyColumnIds,
      })

      const newData = generateMockTableRowData({
        columnIds: dummyColumnIds,
      })

      const row = await createTableRow({ tableId: dummyTable.id, data })

      await updateTableRow({
        tableId: dummyTable.id,
        rowId: row.rowId,
        data: newData,
      })

      const updatedRow = (await getRawRowById({
        tableId: dummyTable.id,
        rowId: row.rowId,
        columnIds: dummyColumnIds,
      }))!

      expect(updatedRow.data).toStrictEqual(newData)
    })
  })

  describe(patchTableRow, () => {
    it('should patch the data map for the row, leaving other columns unchanged', async () => {
      const data = generateMockTableRowData({
        columnIds: dummyColumnIds,
      })

      const row = await createTableRow({ tableId: dummyTable.id, data })

      const newData = generateMockTableRowData({
        columnIds: [dummyColumnIds[0]],
      })

      const updatedRow = await patchTableRow({
        tableId: dummyTable.id,
        rowId: row.rowId,
        patchData: {
          set: newData,
        },
      })

      expect(updatedRow.data).toStrictEqual({ ...data, ...newData })
    })

    it('should set, add or subtract values for the row', async () => {
      const data = {
        [dummyColumnIds[0]]: 10,
        [dummyColumnIds[1]]: 20,
        [dummyColumnIds[2]]: 30,
      }

      const row = await createTableRow({ tableId: dummyTable.id, data })

      const updatedRow = await patchTableRow({
        tableId: dummyTable.id,
        rowId: row.rowId,
        patchData: {
          set: {
            [dummyColumnIds[0]]: '1',
          },
          add: {
            [dummyColumnIds[1]]: '2',
          },
          subtract: {
            [dummyColumnIds[2]]: '3',
          },
        },
      })

      const expectedData = {
        [dummyColumnIds[0]]: 1,
        [dummyColumnIds[1]]: 22,
        [dummyColumnIds[2]]: 27,
      }

      expect(updatedRow.data).toStrictEqual(expectedData)
    })

    it('should throw a step error if operand is not a number', async () => {
      const data = {
        [dummyColumnIds[0]]: 10,
        [dummyColumnIds[1]]: 20,
        [dummyColumnIds[2]]: 30,
      }

      const row = await createTableRow({ tableId: dummyTable.id, data })

      await expect(
        patchTableRow({
          tableId: dummyTable.id,
          rowId: row.rowId,
          patchData: {
            set: {
              [dummyColumnIds[0]]: '1',
            },
            add: {
              [dummyColumnIds[1]]: 'add',
            },
            subtract: {
              [dummyColumnIds[2]]: '3',
            },
          },
        }),
      ).rejects.toThrow(Error)
    })

    it('should throw a generic error if original value is not a number', async () => {
      const data = {
        [dummyColumnIds[0]]: 10,
        [dummyColumnIds[1]]: 20,
        [dummyColumnIds[2]]: 'string',
      }

      const row = await createTableRow({ tableId: dummyTable.id, data })

      await expect(
        patchTableRow({
          tableId: dummyTable.id,
          rowId: row.rowId,
          patchData: {
            set: {
              [dummyColumnIds[0]]: '1',
            },
            add: {
              [dummyColumnIds[1]]: '2re',
            },
            subtract: {
              [dummyColumnIds[2]]: '3',
            },
          },
        }),
      ).rejects.toThrow(Error)
    })

    it('should work fine if only add/subtract is provided', async () => {
      const data = {
        [dummyColumnIds[0]]: 10,
        [dummyColumnIds[1]]: 20,
        [dummyColumnIds[2]]: 30,
      }

      const row = await createTableRow({ tableId: dummyTable.id, data })

      const updatedRow = await patchTableRow({
        tableId: dummyTable.id,
        rowId: row.rowId,
        patchData: {
          subtract: {
            [dummyColumnIds[2]]: '3',
          },
        },
      })

      expect(updatedRow.data).toStrictEqual({
        [dummyColumnIds[0]]: 10,
        [dummyColumnIds[1]]: 20,
        [dummyColumnIds[2]]: 27,
      })
    })

    it('should not change if no columns are provided', async () => {
      const data = generateMockTableRowData({
        columnIds: dummyColumnIds,
      })

      const row = await createTableRow({ tableId: dummyTable.id, data })

      const updatedRow = await patchTableRow({
        tableId: dummyTable.id,
        rowId: row.rowId,
        patchData: {},
      })

      expect(updatedRow.data).toStrictEqual(data)
    })

    it('should auto-marshall the data', async () => {
      const data = generateMockTableRowData({
        columnIds: dummyColumnIds,
      })

      const row = await createTableRow({ tableId: dummyTable.id, data })

      const updatedRow = await patchTableRow({
        tableId: dummyTable.id,
        rowId: row.rowId,
        patchData: { set: { [dummyColumnIds[0]]: '123' } },
      })

      expect(updatedRow.data).toStrictEqual({
        ...data,
        [dummyColumnIds[0]]: 123,
      })
    })

    it('should update the updatedAt value', async () => {
      const data = generateMockTableRowData({
        columnIds: dummyColumnIds,
      })

      const row = await createTableRow({ tableId: dummyTable.id, data })

      const updatedRow = await patchTableRow({
        tableId: dummyTable.id,
        rowId: row.rowId,
        patchData: { [dummyColumnIds[0]]: '123' },
      })

      expect(updatedRow.updatedAt).toBeGreaterThan(row.updatedAt!)
    })
  })
})
