/**
 * Business-critical: late starts after a delay step count against the SLA.
 *
 *   "For delayed jobs, anything that executed later than 5 mins past the
 *   scheduled time should count as failures in our SLA."
 *
 * Each late execution counts once per `rate_limited` tag, so dropping
 * rate-limited lateness from the SLO never hides other lateness.
 */
import type { IActionJobData } from '@plumber/types'
import { JobPro } from '@taskforcesh/bullmq-pro'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import bulkRetryExecutions from '@/graphql/mutations/bulk-retry-executions'
import bulkRetryIterations from '@/graphql/mutations/bulk-retry-iterations'
import { redisAppDataClient } from '@/helpers/redis-app-data'
import User from '@/models/user'
import { mainActionQueue } from '@/queues/action'
import { recordModelQueries } from '@/test/record-queries'
import type { QueryRecording } from '@/test/record-queries'

import { advanceAfterStep } from '../helpers/advance-after-step'

const NOW = new Date('2026-10-20T00:00:00.000Z').getTime()

const mocks = vi.hoisted(() => ({
  incrementMetric:
    vi.fn<(typeof import('@/helpers/metrics'))['incrementMetric']>(),
  enqueueActionJob:
    vi.fn<(typeof import('@/queues/action'))['enqueueActionJob']>(),
  getActionJob: vi.fn<(typeof import('@/queues/action'))['getActionJob']>(),
  delayAsMilliseconds:
    vi.fn<(typeof import('@/helpers/delay-as-milliseconds'))['default']>(),
}))

// IMPORTANT: BullMQ's Lua scripts do not run on the unit tests' ioredis-mock, so enqueueing and job lookup stay faked.
vi.mock(import('@/queues/action'), async (importOriginal) => ({
  ...(await importOriginal()),
  enqueueActionJob: mocks.enqueueActionJob,
  getActionJob: mocks.getActionJob,
}))

vi.mock(import('@/helpers/metrics'), () => ({
  incrementMetric: mocks.incrementMetric,
}))

vi.mock(import('@/helpers/delay-as-milliseconds'), () => ({
  default: mocks.delayAsMilliseconds,
}))

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
})

afterEach(async () => {
  vi.useRealTimers()
  vi.clearAllMocks()
  vi.unstubAllEnvs()
  await redisAppDataClient.flushall()
})

describe('recordLateScheduledStart', () => {
  const QUEUE_NAME = '{app-actions-slack}'

  const loadRecordLateScheduledStart = async (graceSeconds?: string) => {
    vi.stubEnv('DELAY_STEP_GRACE_SECONDS', graceSeconds)
    vi.resetModules()

    const { recordLateScheduledStart } =
      await import('../helpers/record-late-scheduled-start')

    return recordLateScheduledStart
  }

  const hasRedisKey = async (key: string) => {
    const { redisAppDataClient: client } =
      await import('@/helpers/redis-app-data')

    return (await client.exists(key)) === 1
  }

  const makeJob = ({
    id = 'job-1',
    executionId = 'execution-1',
    latenessMs,
    ...data
  }: {
    id?: string
    executionId?: string
    latenessMs?: number
    retryTimestamp?: number
  }) =>
    ({
      id,
      data: {
        flowId: 'flow-1',
        executionId,
        stepId: 'step-2',
        ...(latenessMs === undefined ? {} : { scheduledAt: NOW - latenessMs }),
        ...data,
      },
    }) as never

  const lateCount = (rateLimited = false) =>
    mocks.incrementMetric.mock.calls.filter(
      ([name, tags]) =>
        name === 'plumber.executions.late_after_delay' &&
        tags?.rate_limited === String(rateLimited),
    ).length

  it('counts a job starting 300,001 ms after scheduledAt once', async () => {
    const recordLateScheduledStart = await loadRecordLateScheduledStart()

    await recordLateScheduledStart({
      job: makeJob({ latenessMs: 300_001 }),
      queueName: QUEUE_NAME,
      rateLimited: false,
    })

    expect(mocks.incrementMetric).toHaveBeenCalledOnce()
    expect(lateCount()).toBe(1)
  })

  it('does not count a job starting exactly 300,000 ms after scheduledAt', async () => {
    const recordLateScheduledStart = await loadRecordLateScheduledStart()

    await recordLateScheduledStart({
      job: makeJob({ latenessMs: 300_000 }),
      queueName: QUEUE_NAME,
      rateLimited: false,
    })

    expect(mocks.incrementMetric).not.toHaveBeenCalled()
  })

  it('moves both bounds when the grace period changes', async () => {
    const recordLateScheduledStart = await loadRecordLateScheduledStart('600')

    for (const [executionId, latenessMs] of [
      ['execution-1', 300_001],
      ['execution-2', 600_000],
      ['execution-3', 600_001],
    ] as const) {
      await recordLateScheduledStart({
        job: makeJob({ id: executionId, executionId, latenessMs }),
        queueName: QUEUE_NAME,
        rateLimited: false,
      })
    }

    expect(mocks.incrementMetric).toHaveBeenCalledOnce()
    await expect(
      hasRedisKey('delay:late-execution:execution-3:false'),
    ).resolves.toBe(true)
  })

  it('does not count a job without scheduledAt', async () => {
    const recordLateScheduledStart = await loadRecordLateScheduledStart()

    await recordLateScheduledStart({
      job: makeJob({}),
      queueName: QUEUE_NAME,
      rateLimited: false,
    })

    expect(mocks.incrementMetric).not.toHaveBeenCalled()
  })

  it('does not count a job with retryTimestamp', async () => {
    const recordLateScheduledStart = await loadRecordLateScheduledStart()

    await recordLateScheduledStart({
      job: makeJob({ latenessMs: 3_600_000, retryTimestamp: NOW - 1000 }),
      queueName: QUEUE_NAME,
      rateLimited: false,
    })

    expect(mocks.incrementMetric).not.toHaveBeenCalled()
  })

  it('does not count a second start of the same late job', async () => {
    const recordLateScheduledStart = await loadRecordLateScheduledStart()
    const job = makeJob({ latenessMs: 400_000 })

    await recordLateScheduledStart({
      job,
      queueName: QUEUE_NAME,
      rateLimited: false,
    })
    vi.advanceTimersByTime(60_000)
    await recordLateScheduledStart({
      job,
      queueName: QUEUE_NAME,
      rateLimited: false,
    })

    expect(mocks.incrementMetric).toHaveBeenCalledOnce()
  })

  it('does not count a late re-run of a job whose first start was on time', async () => {
    const recordLateScheduledStart = await loadRecordLateScheduledStart()
    const job = makeJob({ latenessMs: 1000 })

    await recordLateScheduledStart({
      job,
      queueName: QUEUE_NAME,
      rateLimited: false,
    })
    vi.advanceTimersByTime(10 * 60_000)
    await recordLateScheduledStart({
      job,
      queueName: QUEUE_NAME,
      rateLimited: false,
    })

    expect(mocks.incrementMetric).not.toHaveBeenCalled()
  })

  it('counts a rate-limited late start as rate_limited:true', async () => {
    const recordLateScheduledStart = await loadRecordLateScheduledStart()

    await recordLateScheduledStart({
      job: makeJob({ latenessMs: 300_001 }),
      queueName: QUEUE_NAME,
      rateLimited: true,
    })

    expect(mocks.incrementMetric).toHaveBeenCalledOnce()
    expect(lateCount(true)).toBe(1)
  })

  it.each([false, true])(
    'does not count a second late step with rate_limited:%s in the same execution',
    async (rateLimited) => {
      const recordLateScheduledStart = await loadRecordLateScheduledStart()

      await recordLateScheduledStart({
        job: makeJob({ id: 'job-1', latenessMs: 400_000 }),
        queueName: QUEUE_NAME,
        rateLimited,
      })
      await recordLateScheduledStart({
        job: makeJob({ id: 'job-2', latenessMs: 500_000 }),
        queueName: QUEUE_NAME,
        rateLimited,
      })

      expect(mocks.incrementMetric).toHaveBeenCalledOnce()
      expect(lateCount(rateLimited)).toBe(1)
    },
  )

  it('still counts a late step without a rate limit after a rate-limited late step in the same execution', async () => {
    const recordLateScheduledStart = await loadRecordLateScheduledStart()

    await recordLateScheduledStart({
      job: makeJob({ id: 'job-1', latenessMs: 400_000 }),
      queueName: '{app-actions-m365-excel}',
      rateLimited: true,
    })
    await recordLateScheduledStart({
      job: makeJob({ id: 'job-2', latenessMs: 500_000 }),
      queueName: QUEUE_NAME,
      rateLimited: false,
    })

    expect(lateCount(true)).toBe(1)
    expect(lateCount(false)).toBe(1)
  })
})

describe(advanceAfterStep, () => {
  const advanceFrom = async (currStep: { appKey: string; key: string }) => {
    await advanceAfterStep({
      processResult: {
        flowId: 'flow-1',
        executionId: 'execution-1',
        nextStep: { id: 'next-step-1', appKey: 'slack' } as never,
        executionStep: { isFailed: false, dataOut: {} } as never,
        nextStepMetadata: {},
        executionError: null,
      },
      currStep: { id: 'curr-step-1', ...currStep } as never,
      context: {
        isQueueDelayable: false,
        span: {} as never,
        worker: {} as never,
        job: {} as never,
      },
    })

    return mocks.enqueueActionJob.mock.calls[0][0].jobData
  }

  it.each(['delayFor', 'delayUntil'])(
    'sets scheduledAt for a %s step',
    async (key) => {
      mocks.delayAsMilliseconds.mockReturnValueOnce(60_000)

      const jobData = await advanceFrom({ appKey: 'delay', key })

      expect(jobData.scheduledAt).toBe(NOW + 60_000)
    },
  )

  it('sets scheduledAt to now when a past delayUntil target gives a negative delay', async () => {
    mocks.delayAsMilliseconds.mockReturnValueOnce(-1500)

    const jobData = await advanceFrom({ appKey: 'delay', key: 'delayUntil' })

    expect(jobData.scheduledAt).toBe(NOW)
  })

  it('does not set scheduledAt for any other step', async () => {
    const jobData = await advanceFrom({
      appKey: 'toolbox',
      key: 'forEach',
    })

    expect(jobData).not.toHaveProperty('scheduledAt')
  })
})

describe('bulk retry', () => {
  const jobData: IActionJobData = {
    flowId: 'flow-1',
    executionId: 'execution-1',
    stepId: 'step-1',
    metadata: { iteration: 1 },
    scheduledAt: NOW - 3 * 24 * 60 * 60 * 1000,
  }

  let modelQueries: QueryRecording

  beforeEach(() => {
    modelQueries = recordModelQueries(({ statement }) => {
      if (statement.startsWith('select executions.id from executions')) {
        return { rows: [{ id: 'execution-1' }] }
      }

      if (
        statement.startsWith(
          'select distinct on (execution_id) id, execution_id, status, job_id from execution_steps',
        )
      ) {
        return {
          rows: [
            {
              id: 'execution-step-1',
              execution_id: 'execution-1',
              status: 'failure',
              job_id: 'old-job-1',
            },
          ],
        }
      }

      if (statement.startsWith('with latest_attempts as')) {
        return {
          rows: [
            {
              id: 'execution-step-1',
              execution_id: 'execution-1',
              step_id: 'step-1',
              status: 'failure',
              job_id: 'old-job-1',
              app_key: 'slack',
              key: 'sendMessage',
              metadata: { iteration: 1 },
            },
          ],
        }
      }

      const isRetryPatch =
        statement.startsWith('update executions set') ||
        statement.startsWith('update execution_steps set')

      return isRetryPatch ? { rowCount: 1 } : undefined
    })

    const oldJob = new JobPro<IActionJobData>(
      mainActionQueue,
      'execution-1-step-1',
      jobData,
      {},
      'old-job-1',
    )

    vi.spyOn(oldJob, 'getState').mockResolvedValue('failed')
    vi.spyOn(oldJob, 'remove').mockResolvedValue()
    mocks.getActionJob.mockResolvedValue(oldJob)
    mocks.enqueueActionJob.mockResolvedValue(
      new JobPro<IActionJobData>(
        mainActionQueue,
        'execution-1-step-1',
        jobData,
        {},
        'new-job-1',
      ),
    )
  })

  afterEach(() => {
    modelQueries.restore()
  })

  const context = {
    currentUser: User.fromJson({
      id: '8f1e2a3b-4c5d-4e6f-8a9b-0c1d2e3f4a5b',
      email: 'user@example.gov.sg',
    }),
  }

  it.each([
    {
      name: 'bulkRetryExecutions',
      retry: () =>
        bulkRetryExecutions(
          {},
          { input: { flowId: 'flow-1' } },
          context as never,
          {} as never,
        ),
    },
    {
      name: 'bulkRetryIterations',
      retry: () =>
        bulkRetryIterations(
          {},
          { input: { executionId: 'execution-1' } },
          context as never,
          {} as never,
        ),
    },
  ])('$name drops scheduledAt from the re-enqueued job', async ({ retry }) => {
    await retry()

    const { scheduledAt: _scheduledAt, ...rest } = jobData
    expect(mocks.enqueueActionJob).toHaveBeenCalledOnce()
    expect(mocks.enqueueActionJob.mock.calls[0][0].jobData).toStrictEqual(rest)
  })
})
