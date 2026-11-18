import { z } from 'zod'

import { NotFoundError } from '@/errors/graphql-errors/not-found'
import { loadAccessibleFlow } from '@/services/access'

import type { QueryResolvers } from '../__generated__/types.generated'

const getFlow: NonNullable<QueryResolvers['getFlow']> = async (
  _parent,
  params,
  context,
) => {
  // To avoid the gibberish error code if a user keys in an invalid editor route e.g. editor/123
  if (!z.string().uuid().safeParse(params.id).success) {
    throw new NotFoundError('Please provide a valid pipe ID in your URL.')
  }

  const flow = await loadAccessibleFlow({
    user: context.currentUser,
    flowId: params.id,
    role: 'viewer',
    graph: {
      steps: {
        connection: true,
      },
      pendingTransfer: {
        newOwner: true,
      },
    },
  })

  if (!flow) {
    throw new NotFoundError('Pipe not found.')
  }

  // withGraphFetched does not order steps.
  if (flow.steps) {
    flow.steps.sort((a, b) => a.position - b.position)
  }

  return flow
}

export default getFlow
