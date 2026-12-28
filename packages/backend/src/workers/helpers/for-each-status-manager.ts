import type { IExecutionStepMetadata } from '@plumber/types'
import { UnrecoverableError } from '@taskforcesh/bullmq-pro'

import {
  TOOLBOX_ACTIONS,
  TOOLBOX_APP_KEY,
} from '@/apps/toolbox/common/constants'
import { getErrorDetailsKind } from '@/errors/step'
import { countExecutionEnd } from '@/helpers/execution-end'
import logger from '@/helpers/logger'
import { retryOnTransientDbError } from '@/helpers/retry-on-transient-db-error'
import Execution from '@/models/execution'
import ExecutionStep from '@/models/execution-step'
import type Step from '@/models/step'

/**
 * IMPORTANT: a retriable throw here re-runs an action that already succeeded.
 */
const markExecutionFailed = async (
  executionId: string,
): ReturnType<typeof Execution.setStatus> => {
  try {
    return await retryOnTransientDbError(
      () => Execution.setStatus(executionId, 'failure'),
      { context: { executionId } },
    )
  } catch (error) {
    logger.error('Failed to mark a for-each execution failed', {
      event: 'for-each-execution-status-write-failed',
      errorName: error instanceof Error ? error.name : undefined,
      errorMessage: error instanceof Error ? error.message : String(error),
      executionId,
    })

    throw new UnrecoverableError('Failed to mark a for-each execution failed')
  }
}

const failExecution = async (executionId: string): Promise<void> => {
  const ended = await markExecutionFailed(executionId)

  if (!ended) {
    return
  }

  let failedStep: ExecutionStep | undefined

  try {
    failedStep = await ExecutionStep.getLatestFailedStep(executionId)
  } catch (error) {
    // A lost kind must not fail the job that ended the execution.
    logger.error('Failed to read the failed step of a for-each execution', {
      event: 'for-each-failed-step-read-failed',
      errorName: error instanceof Error ? error.name : undefined,
      errorMessage: error instanceof Error ? error.message : String(error),
      executionId,
    })
  }

  countExecutionEnd(ended, getErrorDetailsKind(failedStep?.errorDetails))
}

const saveIterationStatus = async (
  executionId: string,
  iteration: number,
): Promise<void> => {
  try {
    await retryOnTransientDbError(
      async () => {
        const iterationSteps = await ExecutionStep.getIterationSteps(
          executionId,
          iteration,
        )

        /**
         * check for partial success as failures would have been caught earlier
         * most partial success will be due to email by postman where there
         * are blacklisted recipients.
         * partial success is indicated by status = 'success' and errorDetails !== null
         */
        const isIterationSuccessful = iterationSteps.every(
          (step) => step.status === 'success' && step.errorDetails === null,
        )

        const status = isIterationSuccessful ? 'success' : 'partial-success'
        await ExecutionStep.patchIterationStatus(executionId, iteration, status)
      },
      { context: { executionId, iteration } },
    )
  } catch (error) {
    logger.error('Failed to patch iteration status', {
      event: 'for-each-iteration-status-write-failed',
      errorName: error instanceof Error ? error.name : undefined,
      errorMessage: error instanceof Error ? error.message : String(error),
      executionId,
      iteration,
    })
  }
}

/**
 * this function helps to patch the execution status of steps in a pipe with for-each
 * it returns a boolean to decide whether to set the execution status to success
 */
export default async function processForEachStatus({
  executionId,
  currStep,
  nextStepMetadata,
}: {
  executionId: string
  // The action worker deliberately looks the step up without throwIfNotFound.
  currStep: Step | undefined
  nextStepMetadata: IExecutionStepMetadata
}): Promise<boolean> {
  const isForEach =
    currStep?.appKey === TOOLBOX_APP_KEY &&
    currStep?.key === TOOLBOX_ACTIONS.FOR_EACH

  const { isLastStep, iteration } = nextStepMetadata ?? {}

  /**
   * nextStep is always null for the for-each execution step,
   * return early so that we do not prematurely set the execution status to success
   * and it can be reflected accurately as waiting.
   *
   * if there are no iterations, the nextStepMetadata isLastStep will be set to true
   * to signal that this is the end of the execution.
   */
  if (isForEach && !isLastStep) {
    return false
  }

  if (iteration) {
    /**
     * default state is null (waiting for all iterations to execute)
     * if any iteration fails, the execution is immediately set to failure
     * if all iterations are successful, the execution is set to success
     */
    // only need to check at the last step to set the execution status
    if (isLastStep) {
      await saveIterationStatus(executionId, iteration)

      const {
        isIterationStatusSaved,
        hasLastIterationRun,
        areAllStepsSuccessful,
      } = await ExecutionStep.getForEachExecutionState(executionId, iteration)

      // No later job saves this iteration's status, so the execution would wait forever.
      // IMPORTANT: an earlier failed attempt of another iteration must not set the kind.
      if (!isIterationStatusSaved) {
        countExecutionEnd(await markExecutionFailed(executionId), 'internal')

        return false
      }

      // Iterations run in parallel, so the last one can finish while others still run.
      // IMPORTANT: ending before every iteration has a status counts a false failure in the SLA.
      if (!hasLastIterationRun) {
        return false // No status was set, still waiting
      }

      // if all steps are successful, return to let the action worker set to success
      if (!areAllStepsSuccessful) {
        await failExecution(executionId)

        return false
      }
    } else {
      return false // No status was set
    }
  }

  return true
}
