import { TileMigratingError } from '@/errors/graphql-errors'
import TableCollaborator from '@/models/table-collaborators'
import TableMetadata from '@/models/table-metadata'
import { getTableOperations } from '@/models/tiles/factory'
import { isTileMigrating } from '@/models/tiles/migration/lease'

import type { MutationResolvers } from '../../__generated__/types.generated'

const createRow: NonNullable<MutationResolvers['createRow']> = async (
  _parent,
  params,
  context,
) => {
  const { tableId, data } = params.input

  await TableCollaborator.hasAccess(context.currentUser.id, tableId, 'editor')

  const table = await TableMetadata.query().findById(tableId).throwIfNotFound()

  if (isTileMigrating(table)) {
    throw new TileMigratingError()
  }

  if (!(await table.validateRows([data]))) {
    throw new Error('Invalid column id')
  }

  const tableOperations = getTableOperations(table.db)

  const row = await tableOperations.createTableRow({ tableId, data })

  return row.rowId
}

export default createRow
