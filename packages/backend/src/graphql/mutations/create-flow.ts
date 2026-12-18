import { BadUserInputError } from '@/errors/graphql-errors'
import Flow from '@/models/flow'

import type { MutationResolvers } from '../__generated__/types.generated'

const createFlow: NonNullable<MutationResolvers['createFlow']> = async (
  _parent,
  params,
  context,
) => {
  const { input } = params

  if (!input) {
    throw new BadUserInputError('Missing input')
  }

  const trimmedFlowName = input.flowName.trim()

  if (trimmedFlowName === '') {
    throw new Error('Pipe name needs to have at least 1 character.')
  }

  return await Flow.transaction(async (trx) => {
    const flow = await context.currentUser.$relatedQuery('flows', trx).insert({
      name: trimmedFlowName,
    })

    /**
     * We do not need to create an empty action since the AddStepButton already looks like an empty step
     */
    await flow.$relatedQuery('steps', trx).insert([
      {
        type: 'trigger',
        position: 1,
        updatedBy: context.currentUser.id,
      },
    ])

    return flow
  })
}

export default createFlow
