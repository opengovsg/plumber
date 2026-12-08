import { Redis } from 'ioredis'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { createReconcilerChecks } from '..'

vi.mock(import('../scheduler-pipes/fetch-published-scheduled-pipes'), () => ({
  fetchPublishedScheduledPipes:
    vi.fn<
      (typeof import('../scheduler-pipes/fetch-published-scheduled-pipes'))['fetchPublishedScheduledPipes']
    >(),
}))

vi.mock(import('../scheduler-pipes/fetch-latest-execution-times'), () => ({
  fetchLatestExecutionTimes:
    vi.fn<
      (flowIds: string[], sinceMillis: number) => Promise<Map<string, number>>
    >(),
}))

vi.mock(import('@/helpers/redis-app-data'), () => ({
  makeRedisAppDataKey:
    vi.fn<(typeof import('@/helpers/redis-app-data'))['makeRedisAppDataKey']>(),
}))

// Unit tests swap ioredis for ioredis-mock, so these clients stay in memory.
const REDIS_CLIENTS = {
  jobsRedis: new Redis(),
  markerRedis: new Redis(),
}

describe(createReconcilerChecks, () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('includes the scheduler pipes and delayed jobs checks', () => {
    const checks = createReconcilerChecks(REDIS_CLIENTS)

    expect(checks).toStrictEqual([
      { name: 'scheduler-pipes', run: expect.any(Function) },
      { name: 'delayed-jobs', run: expect.any(Function) },
    ])
  })

  it('fails fast on an invalid grace period', () => {
    vi.stubEnv('SCHEDULE_MISSED_RUN_GRACE_SECONDS', '0')

    expect(() => createReconcilerChecks(REDIS_CLIENTS)).toThrow()
  })
})
