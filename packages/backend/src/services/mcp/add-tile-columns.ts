import { ForbiddenError } from '@/errors/graphql-errors'
import { UserFacingError } from '@/errors/user-facing-error'
import TableCollaborator from '@/models/table-collaborators'
import TableColumnMetadata from '@/models/table-column-metadata'
import TableMetadata from '@/models/table-metadata'
import { getTableOperations } from '@/models/tiles/factory'
import { isTileMigrating } from '@/models/tiles/migration/lease'
import type User from '@/models/user'

import { createColumnAiBuilderConfig } from './tile-ai-builder-config'
import { parseAddTileColumnsInput } from './tile-column-names'
import type { TileColumnResult } from './tile-column-names'

export interface AddTileColumnsInput {
  user: User
  tableId: string
  columns: string[]
  traceId?: string
}

export interface AddTileColumnsResult {
  id: string
  name: string
  columns: TileColumnResult[]
  skipped: string[]
}

export const addTileColumnsService = async ({
  user,
  tableId,
  columns,
  traceId,
}: AddTileColumnsInput): Promise<AddTileColumnsResult> => {
  const { tableId: parsedTableId, columns: columnNames } =
    parseAddTileColumnsInput({ tableId, columns })

  try {
    await TableCollaborator.hasAccess(user.id, parsedTableId, 'editor')
  } catch (error) {
    if (error instanceof ForbiddenError) {
      throw new UserFacingError(
        'You do not have permission to add columns to this Tile',
      )
    }

    throw error
  }

  const table = await TableMetadata.query().findById(parsedTableId)

  if (!table) {
    throw new UserFacingError('Tile not found')
  }
  if (isTileMigrating(table)) {
    throw new UserFacingError(
      'This tile is being upgraded. Try again in a few minutes.',
    )
  }

  const existing = await table.$relatedQuery('columns')

  const existingKeys = new Set(
    existing.map((column) => column.name.toLowerCase()),
  )

  const skipped: string[] = []
  const toAdd: string[] = []

  for (const name of columnNames) {
    if (existingKeys.has(name.toLowerCase())) {
      skipped.push(name)
    } else {
      toAdd.push(name)
    }
  }

  if (toAdd.length) {
    const tableOperations = getTableOperations(table.db)
    await TableColumnMetadata.transaction(async (trx) => {
      const results = await table
        .$relatedQuery('columns', trx)
        .max('position as position')

      const maxPosition = results[0].position || 0

      const inserted = await table
        .$relatedQuery('columns', trx)
        .insert(
          toAdd.map((name, i) => ({
            name,
            position: maxPosition + i + 1,
            ...(traceId && {
              config: createColumnAiBuilderConfig(traceId, 'add_tile_columns'),
            }),
          })),
        )
        .returning('id')

      await tableOperations.createTableColumns(
        parsedTableId,
        inserted.map((column) => column.id),
      )
    })
  }

  const updated = await table.$fetchGraph('columns')

  return {
    id: updated.id,
    name: updated.name,
    columns: updated.columns.map((column) => ({
      id: column.id,
      name: column.name,
      position: column.position,
    })),
    skipped,
  }
}
