import { NotFoundError as ObjectionNotFoundError } from 'objection'

import {
  DYNAMODB_DEFAULT_PAGINATION_CURSOR,
  POSTGRES_FIND_ALL_ROWS_PAGINATION_LIMIT,
} from '@/apps/tiles/common/constants'
import { NotFoundError } from '@/errors/graphql-errors/not-found'
import { RateLimitedError } from '@/errors/graphql-errors/rate-limited'
import { TileMigratingError } from '@/errors/graphql-errors/tile-migrating'
import InvalidTileViewKeyError from '@/errors/invalid-tile-view-key'
import InvalidTileViewTokenError from '@/errors/invalid-tile-view-password'
import logger from '@/helpers/logger'
import type TableMetadata from '@/models/table-metadata'
import { DYNAMODB_THROUGHPUT_EXCEEDED_ERROR_MESSAGE } from '@/models/tiles/dynamodb/helpers'
import { getTableOperations } from '@/models/tiles/factory'

import type { QueryResolvers } from '../../__generated__/types.generated'
import { fetchTableWithViewOnlyCheck } from './view-only.helper'

const getAllRows: NonNullable<QueryResolvers['getAllRows']> = async (
  _parent,
  params,
  context,
) => {
  const { tableId, stringifiedCursor } = params

  try {
    let table: TableMetadata | undefined

    if (context.tilesViewKey) {
      const { table: fetchedTable } = await fetchTableWithViewOnlyCheck({
        tableId,
        context,
        withColumns: true,
      })

      table = fetchedTable
    } else {
      table = await context.currentUser
        .$relatedQuery('tables')
        .withGraphFetched('columns')
        .findById(tableId)
        .throwIfNotFound()
    }

    // update last accessed at for collaborator/table
    if (!context.tilesViewKey && !context.isAdminOperation) {
      await table.$relatedQuery('collaborators').patch({
        lastAccessedAt: new Date().toISOString(),
      })
    }

    // A DynamoDB cursor reaching a Postgres tile means the tile flipped mid-pagination.
    if (
      table.db === 'pg' &&
      stringifiedCursor &&
      !/^\d+$/.test(stringifiedCursor)
    ) {
      throw new TileMigratingError()
    }

    const tableOperations = getTableOperations(table.db)

    const columnIds = table.columns.map((column) => column.id)

    const { rows, stringifiedCursor: newStringifiedCursor } =
      await tableOperations.getTableRows({
        tableId,
        columnIds,
        orderByCreatedAt: table.config.migratedFromDdb === true,
        // If table is postgres, we set pagination limit
        // If table is dynamodb, the pagination size is based on dynamodb query limits
        scanLimit:
          table.db === 'pg'
            ? POSTGRES_FIND_ALL_ROWS_PAGINATION_LIMIT
            : undefined,
        stringifiedCursor:
          table.db === 'ddb' && !stringifiedCursor
            ? DYNAMODB_DEFAULT_PAGINATION_CURSOR
            : (stringifiedCursor ?? undefined),
      })

    // Convert data object to csv to minimize payload size
    rows.forEach((row) => {
      row.data = JSON.stringify(columnIds.map((columnId) => row.data[columnId]))
    })

    return {
      rows,
      columnIds,
      stringifiedCursor: newStringifiedCursor,
    }
  } catch (error) {
    logger.error(error)

    if (error instanceof ObjectionNotFoundError) {
      throw new NotFoundError('Table does not exist or you do not have access.')
    }

    if (
      error instanceof Error &&
      error.message.includes(DYNAMODB_THROUGHPUT_EXCEEDED_ERROR_MESSAGE)
    ) {
      throw new RateLimitedError(
        'Unable to fetch rows at the moment. Please retry in a bit.',
      )
    }

    if (
      error instanceof InvalidTileViewKeyError ||
      error instanceof InvalidTileViewTokenError ||
      error instanceof TileMigratingError
    ) {
      throw error
    }

    throw new Error('Error fetching rows', { cause: error })
  }
}

export default getAllRows
