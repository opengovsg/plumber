import { randomUUID } from 'node:crypto'

import type {
  IActionRunResult,
  IGlobalVariable,
  IJSONObject,
  TestRunStepMetadata,
} from '@plumber/types'
import { UnrecoverableError } from '@taskforcesh/bullmq-pro'

import {
  FOR_EACH_ITERATION_DELAY,
  FOR_EACH_MAX_ITERATIONS,
} from '@/apps/toolbox/common/constants'
import FileLockContentionError from '@/errors/file-lock-contention'
import HttpError from '@/errors/http'
import PartialStepError from '@/errors/partial-error'
import RequeueWithoutAttemptError from '@/errors/requeue-without-attempt'
import StepError from '@/errors/step'
import type { StepErrorOptions } from '@/errors/step'
import type { ForEachContext } from '@/helpers/compute-for-each-parameters'
import { getStepContext } from '@/helpers/compute-for-each-parameters'
import computeParameters from '@/helpers/compute-parameters'
import { DEFAULT_JOB_OPTIONS } from '@/helpers/default-job-configuration'
import { withLock } from '@/helpers/distributed-lock'
import globalVariable from '@/helpers/global-variable'
import logger from '@/helpers/logger'
import { retryOnTransientDbError } from '@/helpers/retry-on-transient-db-error'
import tracer from '@/helpers/tracer'
import Execution from '@/models/execution'
import ExecutionStep from '@/models/execution-step'
import Flow from '@/models/flow'
import Step from '@/models/step'
import type User from '@/models/user'
import { enqueueActionJob } from '@/queues/action'

import getForEachMetadata from './helpers/get-for-each-metadata'

interface ProcessActionOptions {
  flowId: string
  executionId: string
  stepId: string
  jobId?: string
  testRun?: boolean
  metadata?: TestRunStepMetadata
  loggedInUser?: User
}

const enqueueFirstForEachStep = async ({
  iterations,
  firstStepInForEach,
  executionId,
  flowId,
  metadata,
}: {
  iterations: number
  firstStepInForEach: Step
  executionId: string
  flowId: string
  metadata?: TestRunStepMetadata
}): Promise<void> => {
  // remove unnecessary metadata from steps within the for-each
  const filteredMetadata = { ...metadata }
  delete filteredMetadata?.iterations
  delete filteredMetadata?.iterationStatus

  const results = await Promise.allSettled(
    Array.from({ length: iterations }, (_, i) =>
      enqueueActionJob({
        appKey: firstStepInForEach.appKey ?? null,
        actionKey: firstStepInForEach.key ?? null,
        jobName: `${executionId}-${firstStepInForEach.id}-${i + 1}`,
        jobData: {
          flowId,
          executionId,
          stepId: firstStepInForEach.id,
          metadata: {
            ...filteredMetadata,
            iteration: i + 1,
            ...(i === iterations - 1 && { isLastIteration: true }),
          },
        },
        jobOptions: {
          ...DEFAULT_JOB_OPTIONS,
          delay: i * FOR_EACH_ITERATION_DELAY,
        },
      }),
    ),
  )

  const failures = results.filter((r) => r.status === 'rejected')

  if (failures.length > 0) {
    logger.error(`Failed to enqueue ${failures.length} for-each jobs`, {
      failures,
    })
  }
}

/**
 * errorDetails accepts only a JSON object, but some messages are other JSON, e.g. a ZodError message is an array.
 */
const getErrorDetails = (error: unknown): IJSONObject => {
  // A thrown value may be null or undefined, and String(undefined) is unhelpful.
  const message =
    error instanceof Error
      ? error.message
      : error === null || error === undefined
        ? 'Unknown error'
        : String(error)

  try {
    const parsed: unknown = JSON.parse(message)

    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      !Array.isArray(parsed)
    ) {
      // Winston interpolates a top-level message into the log text, so an object logs only "[object Object]" or throws.
      // IMPORTANT: String() also throws for JSON like {"toString":1}, whose own toString hides Object.prototype.toString.
      const { message: parsedMessage, ...rest } = parsed as IJSONObject

      return typeof parsedMessage === 'object' && parsedMessage !== null
        ? rest
        : (parsed as IJSONObject)
    }
  } catch {
    // A non-JSON message falls through to the default below.
  }

  return { error: message }
}

/**
 * Maps a thrown action error onto `$.actionOutput.error`, so the failure is
 * recorded on the execution step's `errorDetails`. Shared by the single-job path
 * (`processAction`'s catch) and the batch path (the batch worker's `runBatch`
 * failure handling), so both record identical error details.
 */
export const setActionOutputError = (
  $: IGlobalVariable,
  error: unknown,
): void => {
  if (error instanceof HttpError) {
    $.actionOutput.error = {
      details: error.details,
      status: error.response.status,
      statusText: error.response.statusText,
    }
    logger.error('Action error', {
      details: error.details,
      status: error.response.status,
      statusText: error.response.statusText,
    })
  } else {
    const errorDetails = getErrorDetails(error)
    $.actionOutput.error = errorDetails
    logger.error('Action error', errorDetails)
  }
}

/**
 * The shared execution context for a single action job: everything loaded and
 * computed by `prepareActionExecution` (helper A) before the action runs.
 *
 * The same `metadata` object reference is threaded through prepare → run →
 * record → resolve so in-place mutations (`isLastStep`, for-each bookkeeping)
 * are visible everywhere, exactly as the original monolithic `processAction`.
 */
export interface PreparedActionExecution {
  step: Step
  flow: Flow
  execution: Execution
  $: IGlobalVariable
  actionCommand: NonNullable<Awaited<ReturnType<Step['getActionCommand']>>>
  forEachContext: ForEachContext
  computedParameters: ReturnType<typeof computeParameters>
  metadata: TestRunStepMetadata
  testRun: boolean
  blockedRunReason: BlockedRunReason | null
}

/**
 * Old jobs outlive unpublishing, so they can reach draft steps that skipped publish validation.
 */
export type BlockedRunReason = 'nested-for-each'

export const UNPUBLISHED_PIPE_RUN_EVENT = 'action-ran-on-unpublished-pipe'

/**
 * Logs instead of failing, so unpublishing keeps its old runtime behaviour for users.
 */
export const logUnpublishedPipeRun = (details: {
  flowId: string
  executionId: string
  stepId: string
  appKey?: string
  actionKey?: string
  jobId?: string
}): void => {
  logger.warn({
    message: 'Live action job ran on an unpublished pipe',
    event: UNPUBLISHED_PIPE_RUN_EVENT,
    ...details,
  })
}

const getReasonIfBlocked = ({
  testRun,
  forEachContext,
  metadata,
}: Pick<
  PreparedActionExecution,
  'testRun' | 'forEachContext' | 'metadata'
>): BlockedRunReason | null => {
  if (testRun) {
    return null
  }

  // IMPORTANT: a position of -1 on a for-each step means its branch holds another for-each.
  const isNestedForEach =
    forEachContext.isForEachStep &&
    (metadata.iteration !== undefined ||
      forEachContext.forEachStepPosition === -1)

  return isNestedForEach ? 'nested-for-each' : null
}

/**
 * Helper A — load the Step/Flow/Execution, build the global variable `$`, run
 * the iteration-aware prior-execution-steps query and compute the step's
 * parameters. Does NOT run the action. Shared by the single-job path
 * (`processAction`) and the batch path (called once per job before `runBatch`).
 */
export const prepareActionExecution = async (
  options: ProcessActionOptions,
): Promise<PreparedActionExecution> => {
  const {
    flowId,
    stepId,
    executionId,
    testRun = false,
    metadata = {},
    loggedInUser,
  } = options

  const step = await Step.query().findById(stepId).throwIfNotFound()

  const flow = await Flow.query()
    .findById(flowId)
    .withGraphJoined('user')
    .withGraphFetched('steps')
    .throwIfNotFound()

  if (flow.config?.isForceClogged) {
    throw new UnrecoverableError(`Pipe ${flowId} has been force clogged`)
  }

  const execution = await Execution.query()
    .findById(executionId)
    .throwIfNotFound()

  const { forEachStepPosition, stepPositions, isForEachStep, isLastStep } =
    getStepContext(flow, step)

  // we use this to indicate an iteration in the for-each is complete
  if (!testRun && forEachStepPosition > -1 && isLastStep && metadata) {
    metadata.isLastStep = true
  }

  const app = step.getApp()

  if (!app) {
    throw new Error(`App not found for step: ${step.id}`)
  }

  const $ = await globalVariable({
    flow,
    app,
    step,
    connection: await step.$relatedQuery('connection'),
    execution,
    testRun,
    metadata,
    loggedInUser,
  })

  const priorExecutionSteps = await ExecutionStep.query()
    .where({
      execution_id: $.execution.id,
      // only get successful execution steps
      status: 'success',
    })
    .where((builder) => {
      // NOTE: when the step is within a for-each loop, we only want to retrieve the execution steps before the for-each
      // and all the execution steps for the current iteration.
      if (metadata.iteration !== undefined) {
        builder.whereRaw(`(execution_steps.metadata ->> 'iteration') is null`)
        builder.orWhereRaw(
          `(execution_steps.metadata ->> 'iteration')::int = ?`,
          [metadata.iteration],
        )
      }
    })

  const actionCommand = step.getActionCommand()

  if (!actionCommand) {
    throw new Error(`Action command not found for step: ${step.id}`)
  }

  if (!actionCommand.run) {
    throw new Error(`Action command has no run() for step: ${step.id}`)
  }

  const forEachContext: ForEachContext = {
    executionStepMetadata: metadata,
    forEachStepPosition,
    stepPositions,
    isForEachStep,
  }

  const computedParameters = computeParameters(
    $.step.parameters,
    priorExecutionSteps,
    actionCommand.preprocessVariable,
    forEachContext,
    actionCommand.preserveArrayVariables,
  )

  $.step.parameters = computedParameters

  if (!testRun && flow.active !== true) {
    logUnpublishedPipeRun({
      flowId,
      executionId,
      stepId,
      appKey: step.appKey,
      actionKey: step.key,
      jobId: options.jobId,
    })
  }

  return {
    step,
    flow,
    execution,
    $,
    actionCommand,
    forEachContext,
    computedParameters,
    metadata,
    testRun,
    blockedRunReason: getReasonIfBlocked({
      testRun,
      forEachContext,
      metadata,
    }),
  }
}

/**
 * Helper B — record a single job's execution step. Computes the success/failure
 * status (including the non-test PartialStepError success-flip), mutates the
 * for-each metadata for non-test runs, and inserts the execution step (with an
 * app-generated id, idempotent on conflict). Returns the inserted step.
 */
export const recordExecutionStep = async ({
  prepared,
  runResult,
  executionError,
  jobId,
}: {
  prepared: PreparedActionExecution
  runResult: IActionRunResult
  executionError: unknown
  jobId?: string
}): Promise<ExecutionStep> => {
  const {
    execution,
    $,
    step,
    testRun,
    metadata,
    forEachContext,
    computedParameters,
  } = prepared

  /**
   * During non-test runs and the error is a PartialStepError, we want to mark the step as successful
   * so it continues to the next step
   */
  const status: ExecutionStep['status'] =
    !executionError || (!testRun && executionError instanceof PartialStepError)
      ? 'success'
      : 'failure'

  // update metadata specially for for-each
  if (!testRun) {
    getForEachMetadata({
      forEachContext,
      metadata,
      dataOut: $.actionOutput.data?.raw ?? null,
      runResult,
    })
  }

  // we generate an execution step id here instead of relying on the db generation to prevent possibility of duplicate entry during retries
  const executionStepId = randomUUID()

  const executionStep = await retryOnTransientDbError(
    () =>
      execution
        .$relatedQuery('executionSteps')
        .insertAndFetch({
          id: executionStepId,
          stepId: $.step.id,
          status,
          dataIn: computedParameters,
          dataOut: $.actionOutput.data?.raw ?? null,
          errorDetails: $.actionOutput.error ?? null,
          appKey: $.app.key,
          jobId,
          key: step.key,
          metadata: { ...metadata, ...$.actionOutput.data?.meta },
        })
        .onConflict('id')
        .ignore(),
    { context: { executionId: execution.id, stepId: $.step.id, jobId } },
  )

  return executionStep
}

/**
 * Helper C — resolve the next step to enqueue from the action's run result.
 * Handles jump-to-step, the start-for-each fan-out side-effect, stop-execution,
 * the disallowed pause-execution, and the default `getNextStep()`. Returns the
 * resolved next step (or null when there is none / the fan-out enqueues itself).
 */
export const resolveNextStep = async ({
  prepared,
  runResult,
}: {
  prepared: PreparedActionExecution
  runResult: IActionRunResult
}): Promise<Step | null> => {
  const { step, flow, execution, $, metadata, testRun } = prepared
  const flowId = flow.id
  const stepId = step.id
  const executionId = execution.id

  let nextStep: Step | null = null

  switch (runResult.nextStep?.command) {
    case 'jump-to-step': {
      nextStep = await flow
        .$relatedQuery('steps')
        .findById(runResult.nextStep.stepId)
        .throwIfNotFound()
      break
    }

    case 'start-for-each': {
      /**
       * FOR-EACH:
       * we do not have a next step because we enqueue the next step here
       * each iteration of the for-each step will have its own job.
       * we also intentionally add a delay between each iteration to avoid
       * overwhelming the workers.
       */
      nextStep = null
      const dataOut = $.actionOutput.data?.raw ?? null

      const iterations = Math.min(
        FOR_EACH_MAX_ITERATIONS,
        Number(dataOut?.iterations ?? 0),
      )

      // NOTE: unlikely that iterations will be negative, but just in case
      if (!iterations || iterations <= 0) {
        break
      }

      const firstStepInForEach = await step.getNextStep()

      // testing for-each step should not enqueue any jobs
      if (!testRun && firstStepInForEach) {
        await enqueueFirstForEachStep({
          iterations,
          firstStepInForEach,
          executionId,
          flowId,
          metadata,
        })
      }

      break
    }

    case 'stop-execution': {
      // Nothing to do, nextStep is already null.
      break
    }

    case 'pause-execution': {
      logger.error({
        event: 'invalid-action-command',
        command: 'pause-execution',
        stepId,
        flowId,
        executionId,
      })
      throw new UnrecoverableError(
        'pause-execution command not allowed for actions',
      )
    }

    default: {
      nextStep = (await step.getNextStep()) ?? null
    }
  }

  return nextStep
}

/**
 * Resolve the per-resource distributed-lock key for an action run, or null when
 * the app's queue declares no `getLockKey` hook (lock skipped). Shared by the
 * single-job (`processAction`) and batch (`make-action-batch-worker`) paths.
 */
export const resolveLockKey = async (
  $: IGlobalVariable,
): Promise<string | null> =>
  $.app.queue?.getLockKey ? await $.app.queue.getLockKey($) : null

const BLOCKED_RUN_ERRORS: Record<BlockedRunReason, StepErrorOptions> = {
  'nested-for-each': {
    name: 'Only one "Repeat for each item" step is allowed',
    solution:
      'Remove the extra "Repeat for each item" step, publish the pipe, then retry this step.',
    kind: 'config',
  },
}

export const makeBlockedRunError = (reason: BlockedRunReason): StepError =>
  new StepError(BLOCKED_RUN_ERRORS[reason])

export const processAction = async (options: ProcessActionOptions) => {
  const { flowId, stepId, executionId, jobId } = options

  const prepared = await prepareActionExecution(options)
  const { $, actionCommand, testRun, metadata, computedParameters } = prepared

  // Record the execution step, resolve the next step, and build the
  // processAction result. Shared by the normal run path AND the test-run
  // contention and re-queue paths below, so a test run whose file lock is contended surfaces
  // as a recorded FAILED step (which the editor renders inline) rather than a
  // thrown error - exactly like any other step failure.
  const recordAndResolve = async (
    runResult: IActionRunResult,
    executionError: unknown,
  ) => {
    const executionStep = await recordExecutionStep({
      prepared,
      runResult,
      executionError,
      jobId,
    })

    const nextStep = await resolveNextStep({ prepared, runResult })

    return {
      flowId,
      stepId,
      executionId,
      executionStep,
      computedParameters,
      nextStep,
      nextStepMetadata: {
        ...runResult.nextStepMetadata,
        ...metadata,
      },
      executionError,
    }
  }

  // A blocked job skips the lock, so lock contention cannot requeue it without recording its failure.
  if (prepared.blockedRunReason) {
    const blockedRunError = makeBlockedRunError(prepared.blockedRunReason)
    setActionOutputError($, blockedRunError)

    return recordAndResolve({}, blockedRunError)
  }

  const requeueDelayMs = $.app.queue?.getRequeueDelayMs
    ? await $.app.queue.getRequeueDelayMs($)
    : null
  if (requeueDelayMs !== null) {
    // A test run cannot be re-queued, so it records the friendly error inline.
    if (testRun) {
      const executionError = new StepError({
        name: 'This tile is being upgraded.',
        solution: 'Try again in a few minutes.',
        kind: 'internal',
      })
      setActionOutputError($, executionError)
      return recordAndResolve({}, executionError)
    }
    throw new RequeueWithoutAttemptError(requeueDelayMs)
  }

  // Acquire the per-resource lock (if the app's queue declares one via
  // getLockKey) AFTER prepare — so we have the computed params / fileId — but
  // BEFORE any execution step is recorded. Contention short-circuits via
  // `onContention` without writing a spurious failure step: the worker
  // translates FileLockContentionError into a no-attempt group re-queue, and
  // test runs surface a user-facing StepError. The lock is released once run +
  // record + resolve are done (inside withLock's `finally`). A null key means
  // the app declares no lock, so the action runs directly.
  const lockKey = await resolveLockKey($)
  const span = tracer.scope().active()

  const runAction = async () => {
    let runResult: IActionRunResult = {}
    let executionError: unknown = null

    try {
      // Cannot assign directly to runResult due to void return type.
      // IMPORTANT: Call through actionCommand so run keeps its this.
      const result =
        testRun && actionCommand.testRun
          ? await actionCommand.testRun($, metadata)
          : await actionCommand.run?.($, metadata)

      if (result) {
        runResult = result
      }
    } catch (error) {
      executionError = error
      setActionOutputError($, error)
    }

    return recordAndResolve(runResult, executionError)
  }

  if (!lockKey) {
    return runAction()
  }

  return withLock(lockKey, runAction, {
    span,
    onContention: (key) => {
      // A test run cannot be re-queued, so surface contention as a normal
      // failed step: record the friendly StepError as this step's failure and
      // RETURN the result, so the editor renders it inline (via the executeStep
      // resolver's `executionStep` return) instead of throwing out of
      // processAction as a raw error.
      if (testRun) {
        const executionError = new StepError({
          name: 'This file is busy right now.',
          solution: 'Please try again in a moment.',
          kind: 'internal',
        })

        setActionOutputError($, executionError)

        return recordAndResolve({}, executionError)
      }

      span?.addTags({ 'lock.requeued': true })
      throw new FileLockContentionError(key)
    },
  })
}
