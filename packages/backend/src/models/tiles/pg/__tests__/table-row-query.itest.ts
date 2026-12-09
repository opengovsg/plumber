import { ulid } from 'ulid'
import { beforeEach, describe, expect, it } from 'vitest'

import { tilesClient } from '@/config/tiles-database'

import type { TableRowOutputWithTimestamps } from '../../types'
import { TableRowFilterOperator } from '../../types'
import {
  createTableRow,
  createTableRows,
  findFirstMatchingRow,
  getRawRowById,
  getTableRowCount,
  getTableRows,
} from '../table-row-functions'
import type { TestSetup } from './table-row-test-utils'
import {
  BULK_INSERT_COUNT,
  createMultipleTestRows,
  createTestRowData,
  createTestSetup,
} from './table-row-test-utils'

describe('table-row-functions: query operations', () => {
  let setup: TestSetup

  beforeEach(async () => {
    setup = await createTestSetup()
  })

  describe(getTableRowCount, () => {
    it('should return the correct count of rows', async () => {
      let count = await getTableRowCount({ tableId: setup.testTable.id })
      expect(count).toBe(0)

      await createTableRows({
        tableId: setup.testTable.id,
        dataArray: createMultipleTestRows(
          BULK_INSERT_COUNT,
          setup.testColumnIds,
        ),
      })

      count = await getTableRowCount({ tableId: setup.testTable.id })
      expect(count).toBe(BULK_INSERT_COUNT)
    })
  })

  describe(getTableRows, () => {
    beforeEach(async () => {
      await createTableRows({
        tableId: setup.testTable.id,
        dataArray: createMultipleTestRows(
          BULK_INSERT_COUNT,
          setup.testColumnIds,
        ),
      })
    })

    it.each(['asc', 'desc'] as const)(
      'should return only the first maxRows rows in %s order',
      async (order) => {
        const { rows: allRows } = await getTableRows({
          tableId: setup.testTable.id,
          order,
        })

        const { rows } = await getTableRows({
          tableId: setup.testTable.id,
          order,
          maxRows: 10,
        })

        expect(rows).toStrictEqual(allRows.slice(0, 10))
      },
    )

    it('should reject maxRows combined with a cursor, even when it is 0', async () => {
      await expect(
        getTableRows({
          tableId: setup.testTable.id,
          stringifiedCursor: '5',
          maxRows: 0,
        }),
      ).rejects.toThrow('stringifiedCursor and maxRows cannot both be provided')
    })

    it('should apply the smaller of scanLimit and maxRows', async () => {
      const { rows } = await getTableRows({
        tableId: setup.testTable.id,
        scanLimit: 5,
        maxRows: 10,
      })

      expect(rows).toHaveLength(5)
    })
  })

  describe(findFirstMatchingRow, () => {
    const MATCHING_COUNT = 7

    beforeEach(async () => {
      const dataArray = createMultipleTestRows(
        BULK_INSERT_COUNT,
        setup.testColumnIds,
      )

      for (let i = 0; i < MATCHING_COUNT; i++) {
        dataArray[i][setup.testColumnIds[0]] = 'match'
      }

      await createTableRows({ tableId: setup.testTable.id, dataArray })
    })

    const matchFilter = () => [
      {
        columnId: setup.testColumnIds[0],
        operator: TableRowFilterOperator.Equals,
        value: 'match',
      },
    ]

    it('should count every row without filters', async () => {
      const firstMatch = await findFirstMatchingRow({
        tableId: setup.testTable.id,
      })

      expect(firstMatch?.matchCount).toBe(BULK_INSERT_COUNT)
    })

    it.each(['asc', 'desc'] as const)(
      'should return the first match in %s order with every match counted',
      async (order) => {
        const { rows } = await getTableRows({
          tableId: setup.testTable.id,
          filters: matchFilter(),
          order,
        })

        const firstMatch = await findFirstMatchingRow({
          tableId: setup.testTable.id,
          filters: matchFilter(),
          order,
        })

        expect(firstMatch).toStrictEqual({
          rowId: rows[0].rowId,
          matchCount: MATCHING_COUNT,
        })
      },
    )

    it.each(['asc', 'desc'] as const)(
      'should apply the scan limit inside the query in %s order',
      async (order) => {
        const { rows } = await getTableRows({
          tableId: setup.testTable.id,
          filters: matchFilter(),
          order,
        })

        const queries: { sql: string; bindings: unknown[] }[] = []

        const recordQuery = (query: { sql: string; bindings: unknown[] }) =>
          queries.push(query)

        tilesClient.on('query', recordQuery)

        try {
          const firstMatch = await findFirstMatchingRow({
            tableId: setup.testTable.id,
            filters: matchFilter(),
            order,
            scanLimit: 3,
          })

          expect(firstMatch).toStrictEqual({
            rowId: rows[0].rowId,
            matchCount: 3,
          })
          expect(queries).toHaveLength(1)
          expect(queries[0].sql).toMatch(/limit \$\d+\) as "matches"/iu)
          expect(queries[0].bindings).toContain(3)
        } finally {
          tilesClient.off('query', recordQuery)
        }
      },
    )

    it('should return null when no row matches', async () => {
      const firstMatch = await findFirstMatchingRow({
        tableId: setup.testTable.id,
        filters: [{ ...matchFilter()[0], value: 'no match' }],
      })

      expect(firstMatch).toBeNull()
    })
  })

  describe(getRawRowById, () => {
    it('should retrieve a specific row by ID', async () => {
      const data = createTestRowData(setup.testColumnIds)

      const { rowId } = await createTableRow({
        tableId: setup.testTable.id,
        data,
      })

      const result = await getRawRowById({
        tableId: setup.testTable.id,
        rowId,
      })

      expect(result).toBeDefined()
      expect(result!.data).toStrictEqual(data)
    })

    it('should return null for non-existent row ID', async () => {
      const nonExistentRowId = ulid()

      const result = await getRawRowById({
        tableId: setup.testTable.id,
        rowId: nonExistentRowId,
      })

      expect(result).toBeNull()
    })

    it('should return only specified columns when columnIds is provided', async () => {
      const data = createTestRowData(setup.testColumnIds)

      const { rowId } = await createTableRow({
        tableId: setup.testTable.id,
        data,
      })

      const result = await getRawRowById({
        tableId: setup.testTable.id,
        rowId,
        columnIds: [setup.testColumnIds[0]],
      })

      expect(Object.keys(result!.data)).toStrictEqual([setup.testColumnIds[0]])
    })

    it('should include timestamps when includeTimestamps is true', async () => {
      const { rowId } = await createTableRow({
        tableId: setup.testTable.id,
        data: createTestRowData(setup.testColumnIds),
      })

      const result = (await getRawRowById({
        tableId: setup.testTable.id,
        rowId,
        columnIds: setup.testColumnIds,
        includeTimestamps: true,
      })) as TableRowOutputWithTimestamps

      expect(result.createdAt).toBeDefined()
      expect(result.updatedAt).toBeDefined()
    })
  })
})
