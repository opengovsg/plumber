import { randomUUID } from 'node:crypto'

import type { QueryCommandOutput } from '@aws-sdk/client-dynamodb'

import { DYNAMODB_DEFAULT_PAGINATION_CURSOR } from '@/apps/tiles/common/constants'
import logger from '@/helpers/logger'

import type {
  CreateRowInput,
  CreateRowsInput,
  DeleteRowsInput,
  FirstMatchingRow,
  PatchRowInput,
  TableRowFilter,
  TableRowItem,
  TableRowOutput,
  TableRowOutputWithTimestamps,
  UpdateRowInput,
} from '../../types'
import { TableRowFilterOperator } from '../../types'
import { autoMarshallNumberStrings, handleDynamoDBError } from '../helpers'
import { TableRow } from './model'

const MAX_RETRIES = 8
const EXPONENTIAL_BACKOFF_BASE_DELAY = 1000 // 1 second

/**
 * Internal functions
 * TODO: write tests for these
 */

export const _batchDelete = async (
  rows: { tableId: string; rowId: string }[],
  attempts = 0,
): Promise<void> => {
  const res = await TableRow.delete(rows).go({
    ignoreOwnership: true,
  })

  if (res.unprocessed.length) {
    if (attempts >= MAX_RETRIES) {
      logger.error(res.unprocessed)
      throw new Error('Max retries exceeded for batchDelete')
    }

    const delay = 2 ** attempts * EXPONENTIAL_BACKOFF_BASE_DELAY
    attempts++
    // oxlint-disable-next-line no-console
    logger.warn(
      `Retrying batchDelete, attempt ${attempts} with ${res.unprocessed.length} unprocessed items}`,
    )
    await new Promise((resolve) => setTimeout(resolve, delay))

    return _batchDelete(res.unprocessed, attempts)
  }

  return
}

export const _batchCreate = async (
  rows: TableRowItem[],
  attempts = 0,
): Promise<void> => {
  const res = await TableRow.put(rows).go({
    ignoreOwnership: true,
    preserveBatchOrder: true,
  })

  if (res.unprocessed.length) {
    if (attempts >= MAX_RETRIES) {
      logger.error(res.unprocessed)
      throw new Error('Max retries exceeded for batchCreate')
    }

    const delay = 2 ** attempts * EXPONENTIAL_BACKOFF_BASE_DELAY
    attempts++
    // oxlint-disable-next-line no-console
    logger.warn(
      `Retrying batchCreate, attempt ${attempts} with ${res.unprocessed.length} unprocessed items}`,
    )
    await new Promise((resolve) => setTimeout(resolve, delay))

    return _batchCreate(res.unprocessed as TableRowItem[], attempts)
  }

  return
}

const generateProjectionExpressions = ({
  columnIds = [],
  filters = [],
  indexUsed = 'byCreatedAt',
}: {
  columnIds?: string[]
  filters?: TableRowFilter[]
  indexUsed?: 'byCreatedAt' | 'byRowId'
}): {
  ProjectionExpression: string
  ExpressionAttributeNames: Record<string, string>
} => {
  const ProjectionExpression = [
    '#rowId',
    ...columnIds.map((_id, i) => `#data.#col${i}`),
  ].join(',')

  // #pk has to be mapped since it's used by electrodb
  // #data has to be mapped since it's a reserved word
  const ExpressionAttributeNames: Record<string, string> = {
    '#pk': 'tableId',
    '#rowId': 'rowId',
    // we only need to map #data if we're projecting nested attributes or filters
    ...(columnIds.length || filters?.length ? { '#data': 'data' } : {}),
  }

  if (indexUsed === 'byRowId') {
    ExpressionAttributeNames['#sk1'] = 'rowId'
  }

  // Add attribute name mapping for column name projection
  columnIds.forEach((id: string, i: number) => {
    ExpressionAttributeNames[`#col${i}`] = id
  })
  // Add attribute name mapping for filter expression
  filters.forEach((filter) => {
    ExpressionAttributeNames[`#${filter.columnId.replaceAll('-', '')}`] =
      filter.columnId
  })

  return { ProjectionExpression, ExpressionAttributeNames }
}

const addFiltersToQuery = (
  query: ReturnType<typeof TableRow.query.byCreatedAt>,
  filters: TableRowFilter[],
): void => {
  if (filters?.length) {
    query.where(
      (
        { data },
        { eq, begins, contains, gt, gte, lt, lte, notExists, type },
      ) => {
        const whereExpressions: string[] = []

        for (const filter of filters) {
          const { columnId, operator, value } = filter
          // IMPORTANT: Don't reject empty values. An empty-string lookup must still match blank cells.
          const marshalledValue = autoMarshallNumberStrings(value as string)

          switch (operator) {
            case TableRowFilterOperator.Equals: {
              whereExpressions.push(eq(data[columnId], marshalledValue))
              break
            }

            case TableRowFilterOperator.BeginsWith: {
              whereExpressions.push(begins(data[columnId], value))
              break
            }

            case TableRowFilterOperator.Contains: {
              whereExpressions.push(contains(data[columnId], value))
              break
            }

            case TableRowFilterOperator.GreaterThan: {
              whereExpressions.push(gt(data[columnId], marshalledValue))
              break
            }

            case TableRowFilterOperator.GreaterThanOrEquals: {
              whereExpressions.push(gte(data[columnId], marshalledValue))
              break
            }

            case TableRowFilterOperator.LessThan: {
              whereExpressions.push(lt(data[columnId], marshalledValue))
              break
            }

            case TableRowFilterOperator.LessThanOrEquals: {
              whereExpressions.push(lte(data[columnId], marshalledValue))
              break
            }

            case TableRowFilterOperator.IsEmpty: {
              whereExpressions.push(
                `(${eq(data[columnId], '')} OR ${notExists(
                  data[columnId],
                )} OR ${type(data[columnId], 'NULL')})`,
              )
              break
            }
          }
        }

        return whereExpressions.join(' AND ')
      },
    )
  }
}

/**
 * External functions
 */

export const createTableRow = async ({
  tableId,
  data,
}: CreateRowInput): Promise<TableRowItem> => {
  try {
    const res = await TableRow.create({
      tableId,
      rowId: randomUUID(),
      data,
    }).go({ ignoreOwnership: true })

    return res.data
  } catch (error: unknown) {
    handleDynamoDBError(error)
  }
}

export const createTableRows = async ({
  tableId,
  dataArray,
}: CreateRowsInput): Promise<string[]> => {
  try {
    const rows = dataArray.map((data, i) => ({
      tableId,
      rowId: randomUUID(),
      data,
      // manually bumping the createdAt timestamp to ensure that row order is preserved
      createdAt: Date.now() + i,
    }))

    await _batchCreate(rows)

    return rows.map((row) => row.rowId)
  } catch (error: unknown) {
    handleDynamoDBError(error)
  }
}

/**
 * This replaces the entire data object for the row
 */
export const updateTableRow = async ({
  rowId,
  tableId,
  data,
}: UpdateRowInput): Promise<void> => {
  try {
    await TableRow.patch({
      tableId,
      rowId,
    })
      .set({
        data,
      })
      .go({
        ignoreOwnership: true,
      })
  } catch (error: unknown) {
    handleDynamoDBError(error)
  }
}

/**
 * This atomically updates the data object for keys that are changed
 */
export const patchTableRow = async ({
  rowId,
  tableId,
  patchData,
}: PatchRowInput): Promise<TableRowItem> => {
  try {
    const patchOperation = TableRow.patch({
      tableId,
      rowId,
    }).data(({ data }, { set, add, subtract }) => {
      // patchData's values are always strings by construction (see
      // TableRowItem['data'] callers), but ElectroDB's 'any' attribute type
      // erases that to unknown.
      const patchSet = (patchData.set || {}) as Record<string, string>
      const patchAdd = (patchData.add || {}) as Record<string, string>
      const patchSubtract = (patchData.subtract || {}) as Record<string, string>

      // Handle set operations
      Object.entries(patchSet).forEach(([key, value]) => {
        set(data[key], value ? autoMarshallNumberStrings(value) : '')
      })

      // Handle add operations
      Object.entries(patchAdd).forEach(([key, value]) => {
        add(data[key], autoMarshallNumberStrings(value))
      })

      // Handle subtract operations
      Object.entries(patchSubtract).forEach(([key, value]) => {
        subtract(data[key], autoMarshallNumberStrings(value))
      })
    })

    const res = await patchOperation.go({
      ignoreOwnership: true,
      response: 'all_new',
    })

    return res.data
  } catch (error: unknown) {
    handleDynamoDBError(error)
  }
}

export const deleteTableRows = async ({
  rowIds,
  tableId,
}: DeleteRowsInput): Promise<void> => {
  try {
    const batch = []

    for (const rowId of rowIds) {
      batch.push({
        tableId,
        rowId,
      })
    }

    await _batchDelete(batch)

    return
  } catch (error: unknown) {
    handleDynamoDBError(error)
  }
}

export const getTableRowCount = async ({
  tableId,
}: {
  tableId: string
}): Promise<number> => {
  try {
    const res = await TableRow.query.byRowId({ tableId }).go({
      pages: 'all',
      attributes: ['rowId'],
      ignoreOwnership: true,
    })

    return res.data.length
  } catch (error: unknown) {
    handleDynamoDBError(error)
  }
}

export const findFirstMatchingRow = async ({
  tableId,
  filters,
  order = 'asc',
  scanLimit,
}: {
  tableId: string
  filters?: TableRowFilter[]
  order?: 'asc' | 'desc'
  scanLimit?: number
}): Promise<FirstMatchingRow | null> => {
  try {
    const { ProjectionExpression, ExpressionAttributeNames } =
      generateProjectionExpressions({ filters, indexUsed: 'byCreatedAt' })

    let rowId: string | null = null
    let matchCount = 0
    let remainingScanLimit = scanLimit ?? Infinity
    let cursor: unknown = null

    // Counts in the same pass so a lookup reads the Tile once.
    do {
      const query = TableRow.query.byCreatedAt({ tableId })

      if (filters?.length) {
        addFiltersToQuery(query, filters)
      }

      const response = await query.go({
        order,
        // electrodb types cursor as a string, but pager: 'raw' takes DynamoDB's raw LastEvaluatedKey.
        cursor: cursor as string | null,
        params: {
          ProjectionExpression,
          ExpressionAttributeNames,
          ...(isFinite(remainingScanLimit)
            ? { Limit: remainingScanLimit }
            : {}),
        },
        data: 'raw',
        pager: 'raw',
        ignoreOwnership: true,
      })

      const data = response.data as unknown as QueryCommandOutput & {
        Items: { rowId: string }[]
      }

      if (rowId === null && data.Items.length) {
        rowId = data.Items[0].rowId
      }

      matchCount += data.Count ?? 0
      remainingScanLimit -= data.ScannedCount ?? 0
      cursor = data.LastEvaluatedKey
    } while (cursor && remainingScanLimit > 0)

    return rowId === null ? null : { rowId, matchCount }
  } catch (error: unknown) {
    handleDynamoDBError(error)
  }
}

export const getTableRows = async ({
  tableId,
  columnIds,
  filters,
  order = 'asc',
  stringifiedCursor,
  scanLimit,
  maxRows,
}: {
  tableId: string
  columnIds?: string[]
  filters?: TableRowFilter[]
  order?: 'asc' | 'desc'
  /**
   * if stringifiedCursor is 'start', we will fetch the first page of results
   * if undefined, we will auto-paginate
   */
  stringifiedCursor?: string | typeof DYNAMODB_DEFAULT_PAGINATION_CURSOR
  /**
   * Optional limit on the total number of rows scanned.
   */
  scanLimit?: number
  /**
   * Bounds memory when the caller uses only the first few rows.
   */
  maxRows?: number
}): Promise<{
  rows: TableRowOutput[]
  stringifiedCursor?: string
}> => {
  if (stringifiedCursor && scanLimit) {
    throw new Error('stringifiedCursor and scanLimit cannot both be provided')
  }

  if (stringifiedCursor && maxRows !== undefined) {
    throw new Error('stringifiedCursor and maxRows cannot both be provided')
  }

  try {
    // need to use ProjectionExpression to select nested attributes
    const { ProjectionExpression, ExpressionAttributeNames } =
      generateProjectionExpressions({
        columnIds,
        filters,
        indexUsed: 'byCreatedAt',
      })

    const tableRows: TableRowOutput[] = []
    const rowLimit = maxRows ?? Infinity
    let remainingScanLimit = scanLimit ?? Infinity

    let cursor: unknown =
      stringifiedCursor &&
      stringifiedCursor !== DYNAMODB_DEFAULT_PAGINATION_CURSOR
        ? JSON.parse(stringifiedCursor)
        : null

    do {
      const query = TableRow.query.byCreatedAt({ tableId })

      if (filters?.length) {
        addFiltersToQuery(query, filters)
      }

      // DynamoDB's Limit counts items scanned before filtering, so only unfiltered pages can stop at rowLimit.
      const pageLimit = filters?.length
        ? remainingScanLimit
        : Math.min(remainingScanLimit, rowLimit - tableRows.length)

      const response = await query.go({
        order,
        pages: 'all', // this is ignored, we need to paginate manually
        // electrodb types cursor as a string, but pager: 'raw' takes DynamoDB's raw LastEvaluatedKey.
        cursor: cursor as string | null,
        params: {
          ProjectionExpression,
          ExpressionAttributeNames,
          ...(isFinite(pageLimit) ? { Limit: pageLimit } : {}),
        },
        // use data:'raw' to bypass electrodb formatting, since we're using ProjectionExpression to select nested attributes
        // ref: https://electrodb.dev/en/queries/get/#execution-options
        data: 'raw',
        pager: 'raw',
        ignoreOwnership: true,
      })

      // need to explicitly cast to DynamoDB's raw output because of the 'raw' option
      const data = response.data as unknown as QueryCommandOutput & {
        Items: TableRowOutput[]
      }

      const items: TableRowOutput[] = data.Items
      tableRows.push(...items.slice(0, rowLimit - tableRows.length))
      remainingScanLimit -= data.ScannedCount ?? 0
      cursor = data.LastEvaluatedKey
      // loop only if cursor is
    } while (
      cursor &&
      !stringifiedCursor &&
      remainingScanLimit > 0 &&
      tableRows.length < rowLimit
    )

    return {
      rows: tableRows.map((row) => ({
        ...row,
        data: row.data || {}, // data can be undefined if values are empty
      })),
      stringifiedCursor:
        cursor && stringifiedCursor ? JSON.stringify(cursor) : undefined,
      // if no cursor was passed in, we should not return
    }
  } catch (error: unknown) {
    handleDynamoDBError(error)
  }
}

/**
 * Column IDs are unmapped
 */
export const getRawRowById = async ({
  tableId,
  rowId,
  columnIds,
  includeTimestamps = false,
}: {
  tableId: string
  rowId: string
  columnIds?: string[]
  includeTimestamps?: boolean
}): Promise<TableRowOutput | TableRowOutputWithTimestamps | null> => {
  try {
    const columnIdsToSelect =
      columnIds && includeTimestamps
        ? [...columnIds, 'createdAt', 'updatedAt']
        : columnIds

    const { ProjectionExpression, ExpressionAttributeNames } =
      generateProjectionExpressions({
        columnIds: columnIdsToSelect,
        indexUsed: 'byRowId',
      })

    const response = await TableRow.query.byRowId({ tableId, rowId }).go({
      ignoreOwnership: true,
      params: {
        ProjectionExpression,
        ExpressionAttributeNames,
      },
      data: 'raw',
    })

    const { Items } = response.data as unknown as QueryCommandOutput & {
      Items: TableRowOutput[]
    }

    if (!Items?.length) {
      return null
    }

    return Items[0]
  } catch (error: unknown) {
    handleDynamoDBError(error)
  }
}
