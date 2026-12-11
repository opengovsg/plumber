import type { IFlowAiBuilderSuggestion } from '@plumber/types'

import { isIfThenStep } from '@/apps/toolbox/common/constants'
import { UserFacingError } from '@/errors/user-facing-error'
import { assertStepParametersWithinLimits } from '@/helpers/step-parameter-limits'
import Flow from '@/models/flow'
import Step from '@/models/step'
import type User from '@/models/user'

import type { McpStepInput } from './create-flow-with-steps'
import { assertStepCreatable, createStepInTransaction } from './create-step'

/** The pipe exists but no action was added, so the caller still needs its id. */
export class MrfPipeStepsError extends UserFacingError {
  constructor(
    message: string,
    public readonly flowId: string,
  ) {
    super(message)
    this.name = 'MrfPipeStepsError'
  }
}

/** The stage steps could not be created, so the whole pipe was rolled back. */
export class MrfStageStepsError extends UserFacingError {
  constructor() {
    super(
      'The pipe was not created because its stage steps could not be created. Tell the user, then call create_pipe again.',
    )
    this.name = 'MrfStageStepsError'
  }
}

interface Tail {
  stepId: string
  isInsideBlock: boolean
}

const MAX_ATTEMPTS = 3

// Postgres serialization_failure, raised when a concurrent edit conflicts.
const SERIALIZATION_FAILURE = '40001'

/**
 * Checks each action's parameters as addMrfActions will store them.
 *
 * IMPORTANT: addMrfActions runs after the pipe commits, so a rejection there leaves a partial pipe.
 */
export const assertMrfActionsWithinLimits = (actions: McpStepInput[]): void => {
  let ifThenCount = 0

  for (const action of actions) {
    assertStepParametersWithinLimits({
      ...(isIfThenStep(action) && {
        depth: 0,
        branchName: `Branch ${++ifThenCount}`,
      }),
      ...action.parameters,
    })
  }
}

/**
 * Adds a create_pipe request's actions to a pipe whose MRF stage steps
 * already exist, in one transaction so either every action lands or none do.
 * Each action goes through the same code as a create_step call. The stage
 * steps sit right after the trigger, which is why these actions can't be
 * inserted with the trigger.
 */
export const addMrfActions = async ({
  user,
  flowId,
  actions,
  traceId,
  suggested,
}: {
  user: User
  flowId: string
  actions: McpStepInput[]
  traceId: string
  // The pipe's AI Builder suggestions. suggested[0] is the trigger, so
  // actions[k] is suggested[k + 1].
  suggested: IFlowAiBuilderSuggestion[]
}): Promise<string[]> => {
  let current: McpStepInput | undefined

  try {
    for (const action of actions) {
      current = action
      assertStepCreatable(action.appKey, action.key as string)
    }

    const flowSteps = await Step.query()
      .where('flow_id', flowId)
      .orderBy('position', 'asc')

    const stageSteps = flowSteps.filter(
      (step) => step.appKey === 'formsg' && step.key === 'mrfSubmission',
    )

    // Stage 1 is the trigger, so stage N is anchors[N - 1].
    const anchors = [flowSteps[0], ...stageSteps]

    // The steps inside an If block carry no stage of their own.
    const withMissingStage = actions.find(
      (action) =>
        action.mrfStage !== undefined && !anchors[action.mrfStage - 1],
    )

    if (withMissingStage) {
      current = withMissingStage
      throw new Error(`Stage ${withMissingStage.mrfStage} does not exist.`)
    }

    for (let attempt = 1; ; attempt++) {
      try {
        return await Step.transaction(async (trx) => {
          await trx.raw('SET TRANSACTION ISOLATION LEVEL SERIALIZABLE;')

          const createdStepIds: string[] = []
          const tails = new Map<string, Tail>()
          let ifThenCount = 0

          for (let index = 0; index < actions.length; index++) {
            const action = actions[index]
            const stage = action.mrfStage as number
            const branch = action.mrfBranch ?? 'approve'
            const anchor = anchors[stage - 1]

            const approvalBranch =
              branch === 'reject'
                ? { branch: 'reject' as const, stepId: anchor.id }
                : undefined

            const blockSize = isIfThenStep(action)
              ? (action.ifThenChildCount ?? 0)
              : 0

            const groupKey = `${stage}:${branch}`

            let previous: Tail = tails.get(groupKey) ?? {
              stepId: anchor.id,
              isInsideBlock: false,
            }

            for (const [offset, member] of actions
              .slice(index, index + 1 + blockSize)
              .entries()) {
              current = member

              const created = await createStepInTransaction(trx, {
                user,
                pipeId: flowId,
                appKey: member.appKey,
                key: member.key as string,
                previousStepId: previous.stepId,
                // The first step after a block must land outside it.
                afterIfThenBlock: offset === 0 && previous.isInsideBlock,
                approvalBranch,
                traceId,
              })

              const parameters = {
                ...created.parameters,
                ...(isIfThenStep(member) && {
                  branchName: `Branch ${++ifThenCount}`,
                }),
                ...member.parameters,
              }

              await Step.query(trx)
                .patch({ parameters })
                .where('steps.id', created.id)

              createdStepIds.push(created.id)
              previous = { stepId: created.id, isInsideBlock: blockSize > 0 }
            }

            tails.set(groupKey, previous)
            index += blockSize
          }

          // Same transaction, so the ids commit only with their steps.
          await Flow.saveAiBuilderSuggestions(
            flowId,
            suggested.map((suggestion, index) =>
              index === 0
                ? suggestion
                : { ...suggestion, stepId: createdStepIds[index - 1] },
            ),
            trx,
          )

          return createdStepIds
        })
      } catch (error) {
        const isConflict =
          (error as { code?: string }).code === SERIALIZATION_FAILURE

        if (!isConflict || attempt >= MAX_ATTEMPTS) {
          throw error
        }
      }
    }
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    throw new MrfPipeStepsError(
      `The pipe was created (id ${flowId}) with its stage steps, but no action was added. ${current?.appKey}/${current?.key} failed: ${reason} Call get_flow, then add the actions with create_step.`,
      flowId,
    )
  }
}
