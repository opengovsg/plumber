import type { Span } from 'dd-trace'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

import { recordLateScheduledStart } from '../record-late-scheduled-start'

const NOW = new Date('2026-10-20T00:00:00.000Z').getTime()

const mocks = vi.hoisted(() => ({
  redisSet:
    vi.fn<
      (typeof import('@/helpers/redis-app-data'))['redisAppDataClient']['set']
    >(),
  incrementMetric:
    vi.fn<
      (name: string, tags?: Record<string, string>, value?: number) => void
    >(),
  setTag: vi.fn<Span['setTag']>(),
  loggerWarn: vi.fn<(typeof import('@/helpers/logger'))['default']['warn']>(),
  loggerError: vi.fn<(typeof import('@/helpers/logger'))['default']['error']>(),
}))

vi.mock(import('@/helpers/redis-app-data'), () => ({
  redisAppDataClient: { set: mocks.redisSet },
  makeRedisAppDataKey: (app: string, key: string) => `${app}:${key}`,
}))

vi.mock(import('@/helpers/metrics'), () => ({
  incrementMetric: mocks.incrementMetric,
}))

vi.mock(import('@/helpers/tracer'), () => ({
  default: { scope: () => ({ active: () => ({ setTag: mocks.setTag }) }) },
}))

vi.mock(import('@/helpers/logger'), () => ({
  default: { warn: mocks.loggerWarn, error: mocks.loggerError },
}))

vi.mock(import('@/queues/action'), () => ({
  makeActionJobId: (queueName: string, jobId: string) =>
    `${queueName}:${jobId}`,
}))

// The typed error calls only expose winston's last overload, (infoObject: object).
const errorLogCall = z.tuple([z.string(), z.record(z.string(), z.unknown())])

const makeJob = (latenessMs: number) =>
  ({
    id: '42',
    data: {
      flowId: 'flow-1',
      executionId: 'execution-1',
      stepId: 'step-2',
      scheduledAt: NOW - latenessMs,
    },
  }) as never

describe(recordLateScheduledStart, () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
    mocks.redisSet.mockResolvedValue('OK')
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.clearAllMocks()
  })

  it('sets the first-start marker per job and the late marker per execution and tag', async () => {
    await recordLateScheduledStart({
      job: makeJob(400_000),
      queueName: '{app-actions-slack}',
      rateLimited: false,
    })

    expect(mocks.redisSet).toHaveBeenNthCalledWith(
      1,
      'delay:first-start:{app-actions-slack}:42',
      '1',
      'EX',
      86_400,
      'NX',
    )
    expect(mocks.redisSet).toHaveBeenNthCalledWith(
      2,
      'delay:late-execution:execution-1:false',
      '1',
      'EX',
      2_592_000,
      'NX',
    )
  })

  it('tags the active span with the lateness of an on-time start', async () => {
    await recordLateScheduledStart({
      job: makeJob(1234),
      queueName: '{app-actions-slack}',
      rateLimited: false,
    })

    expect(mocks.setTag).toHaveBeenCalledWith('delay.lateness_ms', 1234)
  })

  it('logs a late execution with its context', async () => {
    await recordLateScheduledStart({
      job: makeJob(400_000),
      queueName: '{app-actions-slack}',
      rateLimited: true,
    })

    expect(mocks.loggerWarn).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        event: 'late-execution',
        flowId: 'flow-1',
        executionId: 'execution-1',
        stepId: 'step-2',
        queueName: '{app-actions-slack}',
        rateLimited: true,
        latenessMs: 400_000,
      }),
    )
  })

  it('logs and swallows Redis errors', async () => {
    mocks.redisSet.mockRejectedValueOnce(new Error('connection lost'))

    await expect(
      recordLateScheduledStart({
        job: makeJob(400_000),
        queueName: '{app-actions-slack}',
        rateLimited: false,
      }),
    ).resolves.toBeUndefined()

    expect(mocks.loggerError).toHaveBeenCalledOnce()
    expect(mocks.loggerError).toHaveBeenCalledWith(
      'Failed to record late execution',
      expect.objectContaining({
        errorName: 'Error',
        errorMessage: 'connection lost',
      }),
    )
    expect(
      errorLogCall.parse(mocks.loggerError.mock.calls[0])[1],
    ).not.toHaveProperty('err')
    expect(mocks.incrementMetric).not.toHaveBeenCalled()
  })
})
