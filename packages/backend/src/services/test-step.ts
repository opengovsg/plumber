import type { TestRunStepMetadata } from '@plumber/types'

import { BLOCK_CHECK_STEP_FLAG } from '@/config/flags'
import { UserFacingError } from '@/errors/user-facing-error'
import { getTestExecutionSteps } from '@/helpers/get-test-execution-steps'
import { getLdFlagValue } from '@/helpers/launch-darkly'
import Execution from '@/models/execution'
import ExecutionStep from '@/models/execution-step'
import Flow from '@/models/flow'
import Step from '@/models/step'
import type User from '@/models/user'
import { processAction } from '@/services/action'
import { processFlow } from '@/services/flow'
import { processTrigger } from '@/services/trigger'

export interface TestStepOptions {
  stepId: string
  testRunMetadata?: TestRunStepMetadata
  loggedInUser?: User
}

export interface TestStepResult {
  executionStep: ExecutionStep
  executionId: string
}
/**
 * What this does?
 * - We test a single step rather than from trigger to this step
 * - If a trigger is tested, a new excution is created and assigned to the flow as test_excection
 * Caveats:
 * - We do not check that prior steps have been executed. We assume that prior steps variables cant be used if they are not already tested
 * - This allows us to test steps from a if-then branch without having to test other branches
 */
const testStep = async (options: TestStepOptions): Promise<TestStepResult> => {
  if (
    (await getLdFlagValue<boolean>(
      BLOCK_CHECK_STEP_FLAG,
      options.loggedInUser?.email ?? null,
      false,
    )) === true
  ) {
    throw new UserFacingError(
      'Checking steps is temporarily unavailable. Please try again later.',
    )
  }
  const stepToTest = await Step.query()
    .findById(options.stepId)
    .withGraphFetched({
      flow: true,
    })
    .throwIfNotFound()

  let flow = stepToTest.flow
  if (flow.active) {
    throw new Error('Pipe is active. Cannot test steps in active pipe')
  }

  const testExecutionSteps = await getTestExecutionSteps(flow.id)
  const testActionExecutionSteps = testExecutionSteps.filter(
    (executionStep) => executionStep.step && executionStep.step.isAction,
  )

  /**
   * If none of the steps have been tested before, we create a new test execution
   */
  if (!testExecutionSteps.length) {
    const testExecution = await Execution.query().insert({
      flowId: flow.id,
      testRun: true,
    })
    flow.testExecution = testExecution
    flow.testExecutionId = testExecution.id
  }

  /**
   * For backwards compatibility, in the case where the test execution ID is not set
   * but has been tested before (i.e. test execution steps exist), we set the test execution ID
   */
  if (!flow.testExecutionId) {
    // For SST, the first testExecutionStep may not be a trigger step
    const testExecutionIdToSet = testExecutionSteps[0].executionId
    // We set the test execution ID to the test trigger execution id
    flow = await Flow.transaction(async (trx) => {
      const updatedFlow = await flow.$query(trx).patchAndFetch({
        testExecutionId: testExecutionIdToSet,
      })
      // We then set the execution id for the rest of the test execution steps
      await ExecutionStep.query(trx)
        .patch({
          executionId: testExecutionIdToSet,
        })
        .whereIn(
          'id',
          testActionExecutionSteps.map((execStep) => execStep.id),
        )
      return updatedFlow
    })
  }

  // testExecutionId is now guaranteed set: either it was already set, or we
  // just set it above.
  const testExecutionId = flow.testExecutionId as string

  /**
   * If step is action, replace old execution step by setting execution id to null
   * and creating a new execution step with the test execution id
   */
  if (stepToTest.isAction) {
    const { executionStep: newExecutionStep } = await processAction({
      flowId: flow.id,
      stepId: stepToTest.id,
      executionId: testExecutionId,
      testRun: true,
      metadata: options.testRunMetadata,
      loggedInUser: options.loggedInUser,
    })

    // Delete old execution steps of the same step
    await ExecutionStep.query()
      .whereNot('id', newExecutionStep.id)
      .andWhere('execution_id', testExecutionId)
      .andWhere('step_id', stepToTest.id)
      .delete()

    return {
      executionStep: newExecutionStep,
      executionId: testExecutionId,
    }
  }

  /**
   * If step is trigger, it gets a bit more complicated.
   * We need to create a new test execution and execution step.
   * Rewrite all the action execution steps with the new execution id
   */
  if (stepToTest.isTrigger) {
    const { data, error: triggerError } = await processFlow({
      flowId: flow.id,
      testRun: true,
      testRunMetadata: options.testRunMetadata,
      loggedInUser: options.loggedInUser,
    })

    const hasTriggerStepFailed = !!triggerError

    const {
      executionId: triggerExecutionId,
      executionStep: triggerExecutionStep,
    } = await processTrigger({
      flowId: flow.id,
      stepId: stepToTest.id,
      error: hasTriggerStepFailed ? triggerError : undefined,
      triggerItem: hasTriggerStepFailed ? undefined : data[0],
      testRun: true,
    })

    // testRun: true always proceeds straight to creating a real execution
    // step, so processTrigger cannot have taken its early-return path (the
    // only path that produces a null executionId/executionStep).
    if (!triggerExecutionId || !triggerExecutionStep) {
      throw new Error(
        `Trigger execution step not created for step: ${stepToTest.id}`,
      )
    }

    if (testActionExecutionSteps.length) {
      await ExecutionStep.query()
        .patch({
          executionId: triggerExecutionId,
        })
        .whereIn(
          'id',
          testActionExecutionSteps.map((execStep) => execStep.id),
        )
    }

    return {
      executionStep: triggerExecutionStep,
      executionId: triggerExecutionId,
    }
  }

  throw new Error(`Step is neither an action nor a trigger: ${stepToTest.id}`)
}

export default testStep
