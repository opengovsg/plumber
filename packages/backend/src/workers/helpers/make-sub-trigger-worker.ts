import type { IActionJobData, IActionRunResult } from '@plumber/types'
import type { WorkerProOptions } from '@taskforcesh/bullmq-pro'
import { UnrecoverableError, WorkerPro } from '@taskforcesh/bullmq-pro'

import appConfig from '@/config/app'
import { createRedisClient } from '@/config/redis'
import HttpError from '@/errors/http'
import { keepErrorKindViaCause } from '@/errors/step'
import { exponentialBackoffWithJitter } from '@/helpers/backoff'
import { DEFAULT_JOB_OPTIONS } from '@/helpers/default-job-configuration'
import { countExecutionEnd } from '@/helpers/execution-end'
import globalVariable from '@/helpers/global-variable'
import logger from '@/helpers/logger'
import tracer from '@/helpers/tracer'
import Execution from '@/models/execution'
import ExecutionStep from '@/models/execution-step'
import Flow from '@/models/flow'
import Step from '@/models/step'
import { enqueueActionJob } from '@/queues/action'
import { logUnpublishedPipeRun } from '@/services/action'

import { getJobQueueTimingTags } from './job-queue-timing'
import { recordLateScheduledStart } from './record-late-scheduled-start'
import { registerWorkerEventHandlers } from './worker-event-handlers'

interface MakeSubTriggerWorkerParams {
  appKey: string
  queueName: string
}

const defaultWorkerOptions: WorkerProOptions = {
  connection: createRedisClient(),
  concurrency: appConfig.workerActionConcurrency,
  removeOnComplete: {
    age: 0,
    count: 0,
  },
  settings: {
    backoffStrategy: exponentialBackoffWithJitter,
  },
}

/**
 * Sub-trigger workers listens to the same queue as actions but with some differences
 * 1. Worker will not create a new execution step for the sub-trigger, this is done by webhook handlers
 * 2. It will not need to use computeParameters since it does not rely on previous execution steps
 * 3. It handles a new kind of command "pause-execution", which is essentially a no-op
 * 4. It does not enqueue delayed actions
 * 5. It does not handle "for-each" commands
 */
export const makeSubTriggerWorker = (
  params: MakeSubTriggerWorkerParams,
): WorkerPro<IActionJobData> => {
  const { queueName } = params

  const worker: WorkerPro<IActionJobData> = new WorkerPro<IActionJobData>(
    queueName,
    tracer.wrap('workers.subtrigger', async (job) => {
      const span = tracer.scope().active()
      const jobData = job.data
      const { flowId, executionId, stepId, metadata } = jobData

      const step = await Step.query().findById(stepId).throwIfNotFound()

      const flow = await Flow.query()
        .findById(flowId)
        .withGraphJoined('user')
        .withGraphFetched('steps')
        .throwIfNotFound()

      const execution = await Execution.query()
        .findById(executionId)
        .throwIfNotFound()

      span?.addTags({
        queueName,
        flowId,
        executionId: jobData.executionId,
        stepId: jobData.stepId,
        actionKey: step?.key,
        appKey: step?.appKey,
        ...getJobQueueTimingTags(job),
        workerVersion: appConfig.version,
      })

      await recordLateScheduledStart({ job, queueName, rateLimited: false })

      const app = await step.getApp()

      if (!app) {
        throw new UnrecoverableError(`App not found for step: ${stepId}`)
      }

      const $ = await globalVariable({
        flow,
        app,
        step,
        connection: await step.$relatedQuery('connection'),
        execution,
        testRun: false,
        metadata: jobData.metadata ?? {},
      })

      const actionCommand = await step.getActionCommand()

      if (!actionCommand?.run) {
        throw new UnrecoverableError(
          `Action command has no run() for step: ${stepId}`,
        )
      }

      if (flow.active !== true) {
        logUnpublishedPipeRun({
          flowId,
          executionId,
          stepId,
          appKey: step.appKey,
          actionKey: step.key,
          jobId: job.id,
        })
      }

      try {
        const runResult = ((await actionCommand.run($, metadata)) ??
          {}) as IActionRunResult

        const jobName = `${executionId}-${step.id}`

        let nextStep: Step | null = null
        const nextStepResult = runResult?.nextStep

        switch (nextStepResult?.command) {
          case 'jump-to-step': {
            nextStep = await flow
              .$relatedQuery('steps')
              .findById(nextStepResult.stepId)
              .throwIfNotFound()
            break
          }

          case 'pause-execution': {
            // we do nothing here
            return
          }

          case 'stop-execution': {
            // nextStep is already null
            break
          }

          case 'start-for-each': {
            logger.error({
              event: 'invalid-subtrigger-command',
              command: nextStepResult.command,
              stepId,
              flowId,
              executionId,
            })
            throw new UnrecoverableError(
              `start-for-each command not allowed for sub-triggers`,
            )
          }

          default: {
            nextStep = (await step.getNextStep()) ?? null
          }
        }

        if (!nextStep) {
          const ended = await Execution.setStatus(executionId, 'success')
          countExecutionEnd(ended, 'success')

          return
        }

        const jobPayload = {
          flowId,
          executionId,
          stepId: nextStep.id,
          metadata: runResult.nextStepMetadata,
        }

        /**
         * Claim this sub-trigger by flipping its execution step to success.
         * This is to prevent the race condition when the sub-trigger webhook (C) from formsg
         * comes roughly the same time as the previous step (B) gets executed. Both will
         * attempt the enqueue the next job (D) simultaneously.
         * Scenario:  A (first submission) -> B (action) -> C (sub-trigger/ second submission)
         * -> D (next step to be enqueued).
         * So, we lock the row with `forUpdate` and let only the first one through.
         */
        const claimed = await ExecutionStep.transaction(
          async (trx): Promise<boolean> => {
            const executionStep = await ExecutionStep.query(trx)
              .findOne({
                execution_id: $.execution.id,
                step_id: $.step.id,
              })
              .forUpdate()

            if (!executionStep) {
              // this should never happen! but we can safely return here
              logger.warn('bug: Execution step not found', {
                event: 'sub-trigger-execution-step-not-found',
                executionId: $.execution.id,
                stepId: $.step.id,
              })

              return false
            }

            if (executionStep.status === 'success') {
              logger.debug({
                event: 'sub-trigger-execution-step-already-succeeded',
                executionId: $.execution.id,
                stepId: $.step.id,
                executionStepId: executionStep.id,
              })

              return false
            }

            await executionStep.$query(trx).patch({ status: 'success' })

            return true
          },
        )

        if (!claimed) {
          return
        }

        /**
         * IMPORTANT: this must stay outside the transaction above.
         * `processAction` reads prior execution steps filtered on status
         * 'success', so a next job that starts before the commit cannot see
         * this step. Its variables would silently resolve to empty strings.
         *
         * Enqueueing after the commit is still exactly-once. A competing worker
         * blocks on the row lock, then reads 'success' and claims nothing.
         */
        try {
          await enqueueActionJob({
            appKey: nextStep.appKey,
            actionKey: nextStep.key,
            jobName,
            jobData: jobPayload,
            jobOptions: DEFAULT_JOB_OPTIONS,
          })
        } catch (error) {
          // Don't retry if we failed to enqueue the next step. The claim is
          // already committed, so a retry would read 'success' and enqueue
          // nothing. The execution stalls instead of running the next step
          // twice.
          throw new UnrecoverableError(
            error instanceof Error ? error.message : String(error),
          )
        }
      } catch (error) {
        const errorMessage =
          error instanceof Error ? error.message : String(error)

        if (error instanceof HttpError) {
          const errorDetails = {
            details: error.details,
            status: error.response.status ?? null,
            statusText: error.response.statusText ?? null,
          }

          $.actionOutput.error = errorDetails
          logger.error('[sub-trigger] error', errorDetails)
        } else {
          try {
            const parsedError = JSON.parse(errorMessage)
            $.actionOutput.error = parsedError
            logger.error('[sub-trigger] error', parsedError)
          } catch {
            $.actionOutput.error = { error: errorMessage }
            logger.error('[sub-trigger] error', { error: errorMessage })
          }
        }

        const unrecoverableError = new UnrecoverableError(errorMessage)
        keepErrorKindViaCause(unrecoverableError, error)
        throw unrecoverableError
      }
    }),
    defaultWorkerOptions,
  )

  registerWorkerEventHandlers(worker, queueName)

  return worker
}
