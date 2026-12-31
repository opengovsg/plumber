import type { IActionJobData, IAppQueue } from '@plumber/types'
import { UnrecoverableError, WorkerPro } from '@taskforcesh/bullmq-pro'
import type { JobPro, WorkerProOptions } from '@taskforcesh/bullmq-pro'

import appConfig from '@/config/app'
import { createRedisClient } from '@/config/redis'
import { WORKER_CONCURRENCY } from '@/config/workers'
import FileLockContentionError from '@/errors/file-lock-contention'
import { keepErrorKindViaCause } from '@/errors/step'
import { wasGroupPausedWhileWaiting } from '@/helpers/actions/extend-group-pause'
import { exponentialBackoffWithJitter } from '@/helpers/backoff'
import { logger } from '@/helpers/logger'
import { retryOnTransientDbError } from '@/helpers/retry-on-transient-db-error'
import tracer from '@/helpers/tracer'
import ExecutionStep from '@/models/execution-step'
import Step from '@/models/step'
import { makeActionJobId } from '@/queues/action'
import { processAction } from '@/services/action'

import { advanceAfterStep } from './advance-after-step'
import { isStepDeletedOrThrow } from './handle-failed-job'
import { getJobQueueTimingTags } from './job-queue-timing'
import { recordLateScheduledStart } from './record-late-scheduled-start'
import { requeueOnFileLockContention } from './requeue-on-file-lock-contention'
import { registerWorkerEventHandlers } from './worker-event-handlers'

const convertParamsToBullMqOptions = (
  params: MakeActionWorkerParams,
) /* inferred type */ => {
  const { appKey, queueName, redisConnectionPrefix, queueConfig } = params
  const { isQueueDelayable, queueRateLimit } = queueConfig

  const concurrency =
    WORKER_CONCURRENCY[appKey as keyof typeof WORKER_CONCURRENCY] ||
    appConfig.workerActionConcurrency

  const workerOptions: WorkerProOptions = {
    connection: createRedisClient(),
    concurrency,
    settings: {
      backoffStrategy: exponentialBackoffWithJitter,
    },
  }

  if (redisConnectionPrefix) {
    workerOptions.prefix = redisConnectionPrefix
  }

  if (queueRateLimit) {
    workerOptions.limiter = queueRateLimit
  }

  let groupSettings: WorkerProOptions['group'] | null = null

  if (queueConfig.groupLimits) {
    const { groupLimits } = queueConfig

    switch (groupLimits.type) {
      case 'concurrency': {
        groupSettings = { concurrency: groupLimits.concurrency }
        break
      }

      case 'rate-limit': {
        groupSettings = { limit: groupLimits.limit }
        break
      }
    }
  }

  if (groupSettings) {
    workerOptions.group = groupSettings
  }

  return {
    queueName,
    workerOptions,
    isQueueDelayable,
    delayGroupOnRateLimit: queueConfig.delayGroupOnRateLimit === true,
  }
}

interface MakeActionWorkerParams {
  appKey: string
  queueName: string
  redisConnectionPrefix?: string
  queueConfig: IAppQueue
}

/**
 * Creates a worker for an action queue.
 *
 * To keep complexity managable, we enforce that all action queue workers use
 * the same worker processor / callback - hence this function.
 */
export const makeActionWorker = (
  params: MakeActionWorkerParams,
): WorkerPro<IActionJobData> => {
  const { queueName, workerOptions, isQueueDelayable, delayGroupOnRateLimit } =
    convertParamsToBullMqOptions(params)

  const isLateStartRateLimited = async (
    job: JobPro<IActionJobData>,
  ): Promise<boolean> => {
    const queueHasRateLimit = Boolean(params.queueConfig.queueRateLimit)

    const groupLimitsCountAsRateLimit =
      params.queueConfig.groupLimits?.purpose === 'api-limit'

    const groupId = job.opts.group?.id

    // An ungrouped job on a group-limited queue never waits on a group limit.
    if (queueHasRateLimit || groupId === undefined) {
      return queueHasRateLimit
    }

    if (groupLimitsCountAsRateLimit) {
      return true
    }

    const { scheduledAt } = job.data

    if (
      params.queueConfig.delayGroupOnRateLimit !== true ||
      scheduledAt === undefined
    ) {
      return false
    }

    // Unlike the pipe's own backlog, a 429 pause comes from the user's API.
    try {
      return await wasGroupPausedWhileWaiting({
        queueName,
        groupId,
        dueAt: scheduledAt,
        startedAt: job.processedOn ?? Date.now(),
      })
    } catch (error) {
      logger.warn('Failed to read the group pause for a late start', {
        event: 'group-pause-read-failed',
        queueName,
        errorMessage: error instanceof Error ? error.message : String(error),
      })

      return false
    }
  }

  const worker: WorkerPro<IActionJobData> = new WorkerPro<IActionJobData>(
    queueName,
    tracer.wrap(
      // Fix trace service name to workers.action regardless of queue name, so
      // that we can more easily monitor all actions.
      'workers.action',
      async (job) => {
        const span = tracer.scope().active()

        const jobData = job.data

        if (!job.id) {
          throw new UnrecoverableError(
            `Job in ${queueName} is missing its BullMQ ID`,
          )
        }

        const jobId = makeActionJobId(queueName, job.id)

        // The reason why we dont add .throwIfNotFound() here is to prevent job
        // retries delegating the error throwing and handling to processAction
        // where it also queries for Step.
        const currStep = await Step.query().findById(jobData.stepId)

        span?.addTags({
          queueName,
          flowId: jobData.flowId,
          executionId: jobData.executionId,
          stepId: jobData.stepId,
          actionKey: currStep?.key,
          appKey: currStep?.appKey,
          jobId,
          ...getJobQueueTimingTags(job),
          workerVersion: appConfig.version,
        })

        await recordLateScheduledStart({
          job,
          queueName,
          rateLimited: await isLateStartRateLimited(job),
        })

        const processResult = await processAction({ ...jobData, jobId }).catch(
          async (error) => {
            // Lost the per-file lock race (see file-lock.ts). Re-queue onto the
            // group with a short delay WITHOUT consuming an attempt - no failed
            // step was recorded, so this contention stays invisible.
            if (error instanceof FileLockContentionError) {
              return requeueOnFileLockContention(worker, job)
            }

            const iteration = jobData.metadata?.iteration

            if (iteration) {
              await retryOnTransientDbError(async () => {
                // IMPORTANT: a sibling can count the failure before
                // handleFailedJob applies its deleted-step exclusion.
                if (await isStepDeletedOrThrow(jobData.stepId)) {
                  return
                }

                await ExecutionStep.patchIterationStatus(
                  jobData.executionId,
                  iteration,
                  'failure',
                )
              }).catch((patchError) => {
                logger.error('Failed to mark for-each iteration failed', {
                  err: patchError,
                  flowId: jobData.flowId,
                  executionId: jobData.executionId,
                  stepId: jobData.stepId,
                  iteration,
                })
              })
            }

            // This happens when the prerequisite steps for the action fails
            // (e.g. db error, missing execution, flow, step, etc...) in such
            // cases, we do not want to retry
            const unrecoverableError = new UnrecoverableError(
              error.message || 'Action failed to execute',
            )

            // handleFailedJob logs each failure's kind for SLI computation, and
            // reads the kind from this error's `cause`. Without the StepError
            // as cause, every failure here would count as internal.
            keepErrorKindViaCause(unrecoverableError, error)
            throw unrecoverableError
          },
        )

        await advanceAfterStep({
          processResult,
          currStep,
          context: {
            isQueueDelayable,
            delayGroupOnRateLimit,
            span,
            worker,
            job,
          },
        })
      },
    ),
    workerOptions,
  )

  registerWorkerEventHandlers(worker, queueName)

  return worker
}
