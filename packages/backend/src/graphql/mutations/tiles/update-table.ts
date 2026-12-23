import { raw } from 'objection'
import type { PartialModelObject } from 'objection'
import pLimit from 'p-limit'
import { z } from 'zod'

import { BadUserInputError, TileMigratingError } from '@/errors/graphql-errors'
import TableCollaborator from '@/models/table-collaborators'
import TableColumnMetadata from '@/models/table-column-metadata'
import TableMetadata from '@/models/table-metadata'
import {
  MAX_COLUMN_NAME_LENGTH,
  MAX_TILE_NAME_LENGTH,
} from '@/models/tiles/constants'
import { getTableOperations } from '@/models/tiles/factory'
import { isTileMigrating } from '@/models/tiles/migration/lease'

import type { MutationResolvers } from '../../__generated__/types.generated'

export const updateTableSchema = z.object({
  id: z.string().uuid(),
  name: z.string().trim().min(1).max(MAX_TILE_NAME_LENGTH).optional(),
  addedColumns: z
    .array(z.string().trim().min(1).max(MAX_COLUMN_NAME_LENGTH))
    .optional(),
  modifiedColumns: z
    .array(
      z.object({
        id: z.string().uuid(),
        name: z.string().trim().min(1).max(MAX_COLUMN_NAME_LENGTH).optional(),
        position: z.number().int().min(0).optional(),
        config: z
          .object({
            width: z.number().int().min(1).optional(),
          })
          .optional(),
      }),
    )
    .optional(),
  deletedColumns: z.array(z.string().uuid()).optional(),
})

const updateTable: NonNullable<MutationResolvers['updateTable']> = async (
  _parent,
  params,
  context,
) => {
  const {
    id: tableId,
    name: tableName,
    addedColumns,
    modifiedColumns,
    deletedColumns,
  } = updateTableSchema.parse(params.input)

  await TableCollaborator.hasAccess(context.currentUser.id, tableId, 'editor')

  const table = await TableMetadata.query().findById(tableId).throwIfNotFound()

  const tableOperations = getTableOperations(table.db)

  // Renames and reorders only touch metadata, so they stay allowed during a migration.
  if (
    (addedColumns?.length || deletedColumns?.length) &&
    isTileMigrating(table)
  ) {
    throw new TileMigratingError()
  }

  if (tableName) {
    await table.$query().patch({
      name: tableName.trim(),
    })
  }

  if (addedColumns?.length) {
    await TableColumnMetadata.transaction(async (trx) => {
      const results = await table
        .$relatedQuery('columns', trx)
        .max('position as position') // aliasing for more convenient typing

      const maxPosition = results[0].position || 0

      const tableMetadataColumns = await table
        .$relatedQuery('columns', trx)
        .insert(
          addedColumns.map((name, i) => ({
            name,
            position: maxPosition + i + 1,
          })),
        )
        .returning('id')

      // If creation of columns fail, we roll back the creation of table column metadata
      await tableOperations.createTableColumns(
        tableId,
        tableMetadataColumns.map((column) => column.id),
      )
    })
  }

  if (modifiedColumns?.length) {
    const limit = pLimit(5)
    await TableColumnMetadata.transaction(async (trx) => {
      // Ideally, we want to update multiple columns in a single query, but there's
      // no easy way to do that with objectionjs. So we'll just do it one by one.
      // But to prevent too many queries from being executed at the same time,
      // we're setting a concurrency limit of 5.
      await Promise.all(
        modifiedColumns.map(async (column) => {
          const { id, config, ...rest } = column
          const patch: PartialModelObject<TableColumnMetadata> = rest

          if (config?.width !== undefined) {
            patch.config = raw(
              `jsonb_set(config, '{width}', to_jsonb(?::integer), true)`,
              [config.width],
            )
          }

          return await limit(() =>
            table
              .$relatedQuery('columns', trx)
              .patchAndFetchById(id, patch)
              .throwIfNotFound(),
          )
        }),
      )
    })
  }

  if (deletedColumns?.length) {
    await TableColumnMetadata.transaction(async (trx) => {
      const columns = await table.$relatedQuery('columns', trx)

      // There needs to be at least one column left
      if (columns.length <= deletedColumns.length) {
        throw new Error('Cannot delete all columns')
      }

      if (
        deletedColumns.some(
          (columnId) => !columns.some((c) => c.id === columnId),
        )
      ) {
        throw new BadUserInputError('Column does not exist')
      }

      await table
        .$relatedQuery('columns')
        .delete()
        .whereIn('id', deletedColumns)

      await tableOperations.deleteTableColumns(tableId, deletedColumns)
    })
  }

  const updatedTable = await table.$fetchGraph('columns')

  return updatedTable
}

export default updateTable
