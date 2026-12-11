import type { IFlowAiBuilderSuggestion, IStep } from '@plumber/types'
import z from 'zod'

import { BadUserInputError } from '@/errors/graphql-errors'
import { getStepVersion } from '@/helpers/get-step-version'
import { getAllLdFlags, getRestrictedAppKeys } from '@/helpers/launch-darkly'
import logger from '@/helpers/logger'
import Flow from '@/models/flow'
import { createStepAiBuilderConfig } from '@/services/mcp/step-ai-builder-config'
import { prepareStepParametersForSave } from '@/services/step-definition'

import { MutationResolvers } from '../../__generated__/types.generated'
import { getActionStepsSchema } from './schemas/action-steps-schema'
import { generateSchema } from './schemas/schema-generator'

const createFlowWithSteps: NonNullable<
  MutationResolvers['createFlowWithSteps']
> = async (_parent, params, context) => {
  const { input } = params
  if (!input) {
    throw new BadUserInputError('Missing input')
  }
  const { steps, flowName, aiBuilderConfig } = input

  const restrictedApps = getRestrictedAppKeys(
    await getAllLdFlags(context.currentUser.email),
  )

  // Generate schema to validate trigger step against the available triggers in apps
  // we also pass restricted apps into the schema so the assistant knows which apps the user cannot use
  const triggerSchema = generateSchema(
    z.object({ type: z.literal('trigger') }),
    'trigger',
    restrictedApps,
  )
  const actionStepsSchema = getActionStepsSchema(restrictedApps)

  const trimmedFlowName = flowName.trim()
  if (trimmedFlowName === '') {
    throw new Error('Pipe name needs to have at least 1 character.')
  }

  if (
    !steps.every((step, index) => {
      // positions must always start at 1
      // and must be contiguous
      if (index === 0) {
        return step.position === 1
      }
      const previousPosition = steps[index - 1].position
      return previousPosition != null && step.position === previousPosition + 1
    })
  ) {
    throw new Error('Must be contiguous steps!')
  }

  // validate the trigger step
  const validatedTrigger = triggerSchema.safeParse(steps[0])
  if (!validatedTrigger.success) {
    logger.error(
      'Failed to create flow with steps: Pipe must always start with a trigger',
      {
        error: validatedTrigger.error.issues,
      },
    )
    throw new Error('Pipe must always start with a trigger')
  }

  // validate the action steps
  const validatedActions = actionStepsSchema.safeParse(steps.slice(1))
  if (!validatedActions.success) {
    logger.error(
      'Failed to create flow with steps: Pipe contains invalid action steps',
      {
        error: validatedActions.error.issues,
      },
    )
    throw new Error('Pipe contains invalid action steps')
  }

  const normalizedActionSteps = validatedActions.data.map(
    (actionStep, index) => ({
      ...steps[index + 1],
      ...actionStep,
    }),
  )
  // Keep the first step as the trigger; only action steps are rehydrated from validatedActions.
  const normalizedSteps = [steps[0], ...normalizedActionSteps].map(
    (step: IStep) => ({
      ...step,
      parameters:
        step.appKey && step.key
          ? prepareStepParametersForSave(
              step.appKey,
              step.key,
              step.type,
              step.parameters || {},
            )
          : step.parameters,
    }),
  )

  // Analytics diffs these against the saved steps to see how much users change the proposal.
  // The contiguity check above guarantees step.position === index + 1.
  const suggested: IFlowAiBuilderSuggestion[] = steps.map((step, index) => ({
    position: index + 1,
    appKey: step.appKey ?? null,
    key: step.key ?? null,
  }))

  return Flow.transaction(async (trx) => {
    const flow = await context.currentUser.$relatedQuery('flows', trx).insert({
      name: trimmedFlowName,
      config: {
        aiBuilderConfig: { ...aiBuilderConfig, suggested },
      },
    })

    const stepsToInsert = normalizedSteps.map((step: IStep) => {
      return {
        version: getStepVersion(step.appKey, step.key),
        type: step.type,
        appKey: step.appKey,
        key: step.key,
        config: {
          ...(step?.config || {}),
          ...createStepAiBuilderConfig(aiBuilderConfig.traceId, 'create_pipe'),
        },
        parameters: step?.parameters || {},
        position: step.position,
        updatedBy: context.currentUser.id,
      }
    })

    const insertedSteps = await flow
      .$relatedQuery('steps', trx)
      .insert(stepsToInsert)
    await Flow.saveAiBuilderSuggestions(
      flow.id,
      suggested.map((suggestion, index) => ({
        ...suggestion,
        stepId: insertedSteps[index].id,
      })),
      trx,
    )

    // Re-read, since the suggestions gained step ids after the insert.
    return flow.$query(trx)
  })
}

export default createFlowWithSteps
