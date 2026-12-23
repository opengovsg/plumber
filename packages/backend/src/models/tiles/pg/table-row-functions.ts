import type { Knex } from 'knex'
import { monotonicFactory, ulid } from 'ulid'

import { tilesClient } from '@/config/tiles-database'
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
} from '../types'
import { TableRowFilterOperator } from '../types'
import { isValidNumericString, VALID_NUMBER_REGEX_STRING } from './helpers'

const formatTableRow = (
  row: Record<string, string>,
  tableId: string,
): TableRowItem | null => {
  if (!row) {
    return null
  }

  const { rowId, createdAt: _createdAt, updatedAt: _updatedAt, ...rest } = row

  return { rowId, data: rest, tableId }
}

/**
 * External functions
 */

export const createTableRow = async ({
  tableId,
  data,
}: CreateRowInput): Promise<TableRowItem> => {
  try {
    const res = await tilesClient(tableId)
      .insert({
        ...data,
        rowId: ulid(),
      })
      .returning('*')

    const row = formatTableRow(res[0], tableId)

    if (!row) {
      throw new Error('Failed to create row')
    }

    return row
  } catch (error: unknown) {
    logger.error(error)
    throw error
  }
}

export const createTableRows = async ({
  tableId,
  dataArray,
}: CreateRowsInput): Promise<string[]> => {
  try {
    const ulid = monotonicFactory()

    const rows = dataArray.map((data) => ({
      rowId: ulid(),
      ...data,
      // no need to manually bump the createdAt timestamp as the rowId is already sorted
      createdAt: new Date(),
    }))

    const res = await tilesClient(tableId).insert(rows).returning(['rowId'])

    return res.map((row) => row.rowId)
  } catch (error: unknown) {
    logger.error(error)
    throw error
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
    const res = await tilesClient(tableId)
      .where({
        rowId,
      })
      .update(data)
      .update('updatedAt', new Date())
      .returning('rowId')

    if (res.length === 0) {
      throw new Error('Row not found')
    }

    return
  } catch (error: unknown) {
    logger.error(error)
    throw error
  }
}

/**
 * This atomically updates the data object for keys that are changed
 */
export const patchTableRow = async ({
  rowId: rowIdToUse,
  tableId,
  patchData,
}: PatchRowInput): Promise<TableRowItem> => {
  try {
    const query = tilesClient(tableId).where({ rowId: rowIdToUse })

    // patchData's values are always strings by construction (see
    // TableRowItem['data'] callers), but ElectroDB's 'any' attribute type
    // erases that to unknown.
    const patchSet = (patchData.set || {}) as Record<string, string>
    const patchAdd = (patchData.add || {}) as Record<string, string>
    const patchSubtract = (patchData.subtract || {}) as Record<string, string>

    Object.entries(patchSet).forEach(([key, value]) => {
      query.update(key, value)
    })

    Object.entries(patchAdd).forEach(([key, value]) => {
      if (isNaN(+value)) {
        throw new TypeError(`Invalid value for add operation: ${value}`)
      }

      query
        .update(
          key,
          tilesClient.raw('(CAST(?? AS double precision) + ?)::text', [
            key,
            +value,
          ]),
        )
        .where(key, '~', VALID_NUMBER_REGEX_STRING)
    })

    Object.entries(patchSubtract).forEach(([key, value]) => {
      if (isNaN(+value)) {
        throw new TypeError(`Invalid value for subtract operation: ${value}`)
      }

      query
        .update(
          key,
          tilesClient.raw('(CAST(?? AS double precision) - ?)::text', [
            key,
            +value,
          ]),
        )
        .where(key, '~', VALID_NUMBER_REGEX_STRING)
    })

    const res = await query.update('updatedAt', new Date()).returning('*')

    if (res.length === 0) {
      throw new Error('No rows to patch')
    }

    const row = formatTableRow(res[0], tableId)

    if (!row) {
      throw new Error('Failed to patch row')
    }

    return row
  } catch (error: unknown) {
    logger.error(error)
    throw error
  }
}

export const deleteTableRows = async ({
  rowIds,
  tableId,
}: DeleteRowsInput): Promise<void> => {
  try {
    await tilesClient.into(tableId).whereIn('rowId', rowIds).delete()

    return
  } catch (error: unknown) {
    logger.error(error)
    throw error
  }
}

export const getTableRowCount = async ({
  tableId,
}: {
  tableId: string
}): Promise<number> => {
  try {
    const res = await tilesClient(tableId).count({ count: '*' })

    return Number(res[0].count)
  } catch (error: unknown) {
    logger.error(error)
    throw error
  }
}

// IMPORTANT: Knex rejects undefined bindings, so these operators already failed without a value.
const requireFilterValue = (filter: TableRowFilter): string => {
  if (filter.value === undefined) {
    throw new Error(`Filter value is required for operator: ${filter.operator}`)
  }

  return filter.value
}

const addFiltersToQuery = (
  query: Knex.QueryBuilder,
  filters: TableRowFilter[],
) => {
  const NumericOperators = {
    [TableRowFilterOperator.GreaterThan]: '>',
    [TableRowFilterOperator.GreaterThanOrEquals]: '>=',
    [TableRowFilterOperator.LessThan]: '<',
    [TableRowFilterOperator.LessThanOrEquals]: '<=',
  }

  for (const filter of filters) {
    const { value } = filter

    switch (filter.operator) {
      case TableRowFilterOperator.Equals: {
        query.where(filter.columnId, '=', requireFilterValue(filter))
        break
      }

      case TableRowFilterOperator.Contains: {
        query.where(filter.columnId, 'ilike', `%${value}%`)
        break
      }

      case TableRowFilterOperator.GreaterThan:
      case TableRowFilterOperator.GreaterThanOrEquals:
      case TableRowFilterOperator.LessThan:
      case TableRowFilterOperator.LessThanOrEquals: {
        const comparisonValue = requireFilterValue(filter)

        // if the value to compare against is a numeric string number,
        // we cast the stored values to a number and compare numerically
        if (isValidNumericString(comparisonValue)) {
          query
            .where(filter.columnId, '~', VALID_NUMBER_REGEX_STRING)
            .andWhere(
              tilesClient.raw('??::numeric', [filter.columnId]),
              NumericOperators[filter.operator],
              +comparisonValue,
            )
        } else {
          // if the value to compare against is a string, we compare strings
          // regardless of whether the stored value is a number or a string
          query.where(
            filter.columnId,
            NumericOperators[filter.operator],
            comparisonValue,
          )
        }

        break
      }

      case TableRowFilterOperator.IsEmpty: {
        query.where((builder) => {
          builder.whereNull(filter.columnId).orWhere(filter.columnId, '')
        })
        break
      }

      case TableRowFilterOperator.BeginsWith: {
        query.where(filter.columnId, 'ilike', `${value}%`)
        break
      }

      default: {
        throw new Error(`Unsupported filter operator: ${filter.operator}`)
      }
    }
  }
}

const rowOrder = (order: 'asc' | 'desc', orderByCreatedAt: boolean) =>
  orderByCreatedAt
    ? [
        { column: 'createdAt', order },
        { column: 'rowId', order },
      ]
    : [{ column: 'rowId', order }]

export const findFirstMatchingRow = async ({
  tableId,
  filters,
  order = 'asc',
  orderByCreatedAt = false,
  scanLimit,
}: {
  tableId: string
  filters?: TableRowFilter[]
  order?: 'asc' | 'desc'
  orderByCreatedAt?: boolean
  scanLimit?: number
}): Promise<FirstMatchingRow | null> => {
  const matches = tilesClient(tableId).select('rowId', 'createdAt')

  if (filters) {
    addFiltersToQuery(matches, filters)
  }

  if (scanLimit) {
    matches.orderBy(rowOrder(order, orderByCreatedAt)).limit(scanLimit)
  }

  try {
    // One statement keeps the count consistent with the returned row.
    const row = await tilesClient
      .from(matches.as('matches'))
      .select(
        'rowId',
        tilesClient.raw('count(*) over () as ??', ['matchCount']),
      )
      .orderBy(rowOrder(order, orderByCreatedAt))
      .first()

    if (!row) {
      return null
    }

    return { rowId: row.rowId, matchCount: Number(row.matchCount) }
  } catch (error: unknown) {
    logger.error(error)
    throw error
  }
}

export const getTableRows = async ({
  tableId,
  columnIds,
  filters,
  order = 'asc',
  orderByCreatedAt = false,
  scanLimit,
  maxRows,
  stringifiedCursor,
}: {
  tableId: string
  columnIds?: string[]
  filters?: TableRowFilter[]
  order?: 'asc' | 'desc'
  orderByCreatedAt?: boolean
  /**
   * Optional limit on the total number of rows scanned.
   */
  scanLimit?: number
  /**
   * Bounds memory when the caller uses only the first few rows.
   */
  maxRows?: number
  stringifiedCursor?: string
}): Promise<{
  rows: TableRowOutput[]
  stringifiedCursor: string | null
}> => {
  if (stringifiedCursor && maxRows !== undefined) {
    throw new Error('stringifiedCursor and maxRows cannot both be provided')
  }

  const query = tilesClient(tableId).select(['rowId', ...(columnIds ?? [])])

  if (filters) {
    addFiltersToQuery(query, filters)
  }

  const limit = Math.min(scanLimit || Infinity, maxRows ?? Infinity)

  if (isFinite(limit)) {
    query.limit(limit)
  }

  const offset = stringifiedCursor ? +stringifiedCursor : 0

  if (offset) {
    query.offset(offset)
  }

  try {
    const tableRows = []
    const stream = query.orderBy(rowOrder(order, orderByCreatedAt)).stream()
    for await (const row of stream) {
      const { rowId, ...rest } = row
      tableRows.push({ rowId, data: rest })
    }

    return {
      rows: tableRows,
      stringifiedCursor:
        tableRows.length === scanLimit ? (offset + scanLimit).toString() : null,
    }
  } catch (error: unknown) {
    logger.error(error)
    throw error
  }
}

/**
 * Column IDs are unmapped
 */
export const getRawRowById = async ({
  tableId,
  rowId: rowIdToUse,
  columnIds,
  includeTimestamps = false,
}: {
  tableId: string
  rowId: string
  columnIds?: string[]
  includeTimestamps?: boolean
}): Promise<TableRowOutput | TableRowOutputWithTimestamps | null> => {
  try {
    const columnsToSelect = columnIds ? ['rowId', ...columnIds] : ['*']

    if (includeTimestamps && columnIds) {
      columnsToSelect.push('createdAt', 'updatedAt')
    }

    const res = await tilesClient(tableId)
      .where({
        rowId: rowIdToUse,
      })
      .select(columnsToSelect)
      .first()

    if (!res) {
      return null
    }

    const formattedRow = formatTableRow(res, tableId)

    if (includeTimestamps && formattedRow) {
      return {
        ...formattedRow,
        createdAt: res.createdAt,
        updatedAt: res.updatedAt,
      }
    }

    return formattedRow
  } catch (error: unknown) {
    logger.error(error)
    throw error
  }
}
