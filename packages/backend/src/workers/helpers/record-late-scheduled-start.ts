import type { IActionJobData } from '@plumber/types'
import type { JobPro } from '@taskforcesh/bullmq-pro'

import { DELAY_STEP_GRACE_SECONDS } from '@/config/workers'
import logger from '@/helpers/logger'
import { incrementMetric } from '@/helpers/metrics'
import {
  makeRedisAppDataKey,
  redisAppDataClient,
} from '@/helpers/redis-app-data'
import tracer from '@/helpers/tracer'
import { makeActionJobId } from '@/queues/action'

const FIRST_START_MARKER_TTL_SECONDS = 24 * 60 * 60

// Matches the 30-day SLO window.
const LATE_EXECUTION_MARKER_TTL_SECONDS = 30 * 24 * 60 * 60

/**
 * Counts an execution as late when a job starts more than the grace period
 * after its scheduled time.
 *
 * IMPORTANT: never throws, so a metric failure cannot fail the step.
 */
export const recordLateScheduledStart = async ({
  job,
  queueName,
  rateLimited,
}: {
  job: JobPro<IActionJobData>
  queueName: string
  rateLimited: boolean
}): Promise<void> => {
  const { flowId, executionId, stepId, scheduledAt, retryTimestamp } = job.data

  // Only consider jobs scheduled by a delay action, not jobs delayed by retries or rate limits.
  // IMPORTANT: a delay action's job that a rate limit holds back still counts as late (e.g. an M365 Excel step after a delay action).
  if (scheduledAt === undefined || retryTimestamp !== undefined || !job.id) {
    return
  }

  try {
    // Stalls and rate-limit re-runs start the same job again later.
    const isFirstStart = await redisAppDataClient.set(
      makeRedisAppDataKey(
        'delay',
        `first-start:${makeActionJobId(queueName, job.id)}`,
      ),
      '1',
      'EX',
      FIRST_START_MARKER_TTL_SECONDS,
      'NX',
    )

    if (isFirstStart !== 'OK') {
      return
    }

    const latenessMs = Date.now() - scheduledAt
    tracer.scope().active()?.setTag('delay.lateness_ms', latenessMs)

    if (latenessMs <= DELAY_STEP_GRACE_SECONDS * 1000) {
      return
    }

    // The SLA counts executions. A marker per tag stops a rate-limited late step hiding another late step.
    const isFirstLateStep = await redisAppDataClient.set(
      makeRedisAppDataKey(
        'delay',
        `late-execution:${executionId}:${rateLimited}`,
      ),
      '1',
      'EX',
      LATE_EXECUTION_MARKER_TTL_SECONDS,
      'NX',
    )

    if (isFirstLateStep !== 'OK') {
      return
    }

    incrementMetric('plumber.executions.late_after_delay', {
      rate_limited: String(rateLimited),
    })
    logger.warn('Step after a delay step started late', {
      event: 'late-execution',
      flowId,
      executionId,
      stepId,
      queueName,
      rateLimited,
      latenessMs,
    })
  } catch (error) {
    logger.error('Failed to record late execution', {
      event: 'late-execution-record-failed',
      errorName: error instanceof Error ? error.name : undefined,
      errorMessage: error instanceof Error ? error.message : String(error),
      flowId,
      executionId,
      stepId,
      queueName,
    })
  }
}
