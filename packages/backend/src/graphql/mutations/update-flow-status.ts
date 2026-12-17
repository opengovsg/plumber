import { NotFoundError } from 'objection'

import { BadUserInputError } from '@/errors/graphql-errors'
import Flow from '@/models/flow'
import { loadAccessibleFlow } from '@/services/access'
import { updateFlowStatusService } from '@/services/flow/update-flow-status'

import type { MutationResolvers } from '../__generated__/types.generated'

const updateFlowStatus: NonNullable<
  MutationResolvers['updateFlowStatus']
> = async (_parent, params, context) => {
  const { input } = params

  if (!input) {
    throw new BadUserInputError('Missing input')
  }

  const flow = await loadAccessibleFlow({
    user: context.currentUser,
    flowId: input.id,
    role: 'editor',
    graph: 'steps',
  })

  if (!flow) {
    throw new NotFoundError({ modelClass: Flow })
  }

  // updateFlowStatusService checks that each step position matches its array index.
  // withGraphFetched does not order steps.
  if (flow.steps) {
    flow.steps.sort((a, b) => a.position - b.position)
  }

  return updateFlowStatusService({
    flow,
    active: input.active,
    userId: context.currentUser.id,
    updatedAt: input.updatedAt,
  })
}

export default updateFlowStatus
