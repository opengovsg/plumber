import { BadUserInputError, ForbiddenError } from '@/errors/graphql-errors'
import App from '@/models/app'
import { getConnection } from '@/services/connection'

import type { MutationResolvers } from '../__generated__/types.generated'

// Sensitive graphql variables redacted in morgan.ts and datadog's Sensitive Data
// Scanner

const updateConnection: NonNullable<
  MutationResolvers['updateConnection']
> = async (_parent, params, context) => {
  const { input } = params
  if (!input) {
    throw new BadUserInputError('Missing input')
  }

  const flow = await context.currentUser
    .withAccessibleFlows({ requiredRole: 'editor' })
    .findById(input.flowId)
    .throwIfNotFound({ message: 'You do not have access to this flow' })

  let connection = await getConnection({
    context,
    connectionId: input.id,
    flowId: input.flowId,
    includeOwnConnections: flow.role === 'owner',
  })

  if (!connection) {
    throw new BadUserInputError('Connection not found')
  }

  // GUARD: Prevent updating personal connections owned by others
  if (
    connection.userId !== null &&
    connection.userId !== context.currentUser.id
  ) {
    throw new ForbiddenError(
      'You cannot update a personal connection that you do not own',
    )
  }

  // IMPORTANT: system-added connection data (e.g. the Databricks schema in
  // screenName) must come only from server code.
  const app = await App.findOneByKey(connection.key)
  if (app.auth?.connectionType === 'system-added') {
    throw new ForbiddenError('This connection cannot be edited')
  }

  connection = await connection.$query().patchAndFetch({
    formattedData: {
      ...connection.formattedData,
      ...input.formattedData,
    },
  })

  return connection
}

export default updateConnection
