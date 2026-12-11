import { NotFoundError } from 'objection'

import { BadUserInputError } from '@/errors/graphql-errors'
import { assertStepTileAccess } from '@/helpers/assert-step-tile-access'
import Step from '@/models/step'
import { loadAccessibleSteps } from '@/services/access'
import { runStepTest } from '@/services/run-step-test'

import type { MutationResolvers } from '../__generated__/types.generated'

const executeStep: NonNullable<MutationResolvers['executeStep']> = async (
  _parent,
  params,
  context,
) => {
  const { input } = params

  if (!input) {
    throw new BadUserInputError('Missing input')
  }

  const { stepId } = input
  const testRunMetadata = input.testRunMetadata ?? undefined

  const [step] = await loadAccessibleSteps({
    user: context.currentUser,
    stepIds: [stepId],
    role: 'editor',
    graph: 'flow',
  })

  if (!step) {
    throw new NotFoundError({ modelClass: Step })
  }

  // A caller-specific denial must not replace the step's shared test result.
  await assertStepTileAccess({
    userId: context.currentUser.id,
    appKey: step.appKey,
    parameters: step.parameters,
  })

  const { executionStep } = await runStepTest({
    step,
    testRunMetadata,
    loggedInUser: context.currentUser,
  })

  return executionStep
}

export default executeStep
