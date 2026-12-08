import { Redis } from 'ioredis'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createSchedulerPipesCheck, SCHEDULE_ENTRIES_KEY } from '..'
import { createFakeMarkerRedis } from './fake-marker-redis'

const mocks = vi.hoisted(() => ({
  fetchPublishedScheduledPipes:
    vi.fn<
      (typeof import('../fetch-published-scheduled-pipes'))['fetchPublishedScheduledPipes']
    >(),
  fetchLatestExecutionTimes:
    vi.fn<
      (flowIds: string[], sinceMillis: number) => Promise<Map<string, number>>
    >(),
  gauge:
    vi.fn<
      (
        stat: string,
        value?: number,
        tags?: Record<string, string | number> | string[],
      ) => void
    >(),
  increment:
    vi.fn<
      (
        stat: string,
        value?: number,
        tags?: Record<string, string | number> | string[],
      ) => void
    >(),
  logInfo: vi.fn<(typeof import('@/helpers/logger'))['default']['info']>(),
  logWarn: vi.fn<(typeof import('@/helpers/logger'))['default']['warn']>(),
}))

vi.mock(import('../fetch-published-scheduled-pipes'), () => ({
  fetchPublishedScheduledPipes: mocks.fetchPublishedScheduledPipes,
}))

vi.mock(import('../fetch-latest-execution-times'), () => ({
  fetchLatestExecutionTimes: mocks.fetchLatestExecutionTimes,
}))

// The real module connects to Redis on import.
vi.mock(import('@/helpers/redis-app-data'), () => ({
  makeRedisAppDataKey: (app: string, key: string) => `${app}:${key}`,
}))

vi.mock(import('@/helpers/tracer'), () => ({
  default: {
    dogstatsd: { gauge: mocks.gauge, increment: mocks.increment },
  },
}))

vi.mock(import('@/helpers/logger'), () => ({
  default: {
    info: mocks.logInfo,
    warn: mocks.logWarn,
    error: vi.fn<(typeof import('@/helpers/logger'))['default']['error']>(),
  },
}))

const FLOW_HEALTHY = '0b9f9a8e-5c1e-4c55-9a39-0f6f3f0a1a11'
const FLOW_OVERDUE = '1c8e8b7d-4b0d-4b44-8a28-1e5e2e1b2b22'
const FLOW_MISSING = '2d7d7c6c-3a9c-4a33-9b17-2d4d1d2c3c33'

const NOW = Date.UTC(2026, 9, 20, 4, 0, 0)
const HOUR = 3_600_000

const pipe = (flowId: string) => ({
  flowId,
  publishedAt: '2026-01-01T00:00:00.000Z',
  triggerKey: 'everyHour',
  triggerParameters: { triggersOnWeekend: true },
})

describe(createSchedulerPipesCheck, () => {
  // Unit tests swap ioredis for ioredis-mock, so the client stays in memory.
  const jobsRedis = new Redis()
  const zrange = vi.spyOn(jobsRedis, 'zrange')
  const hmget = vi.spyOn(jobsRedis, 'hmget')
  let markerRedis = createFakeMarkerRedis()

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
    hmget.mockResolvedValue([null, null])
    markerRedis = createFakeMarkerRedis()
    mocks.fetchLatestExecutionTimes.mockResolvedValue(new Map())
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.resetAllMocks()
  })

  const makeCheck = () =>
    createSchedulerPipesCheck({
      jobsRedis,
      markerRedis: markerRedis.client,
      config: { missedRunGraceSeconds: 900 },
    })

  it('logs the heartbeat with problem pipe counts, not their IDs', async () => {
    mocks.fetchPublishedScheduledPipes.mockResolvedValue([
      pipe(FLOW_HEALTHY),
      pipe(FLOW_OVERDUE),
      pipe(FLOW_MISSING),
    ])
    zrange.mockResolvedValue([
      `flow-${FLOW_HEALTHY}`,
      String(NOW + 60_000),
      `flow-${FLOW_OVERDUE}`,
      String(NOW - 3_600_000),
    ])

    await makeCheck().run()

    expect(zrange).toHaveBeenCalledWith(
      SCHEDULE_ENTRIES_KEY,
      0,
      -1,
      'WITHSCORES',
    )
    expect(mocks.logWarn).toHaveBeenCalledWith(
      'Scheduler pipes check found problem pipes',
      {
        event: 'reconciler-scheduler-pipes-check',
        publishedPipeCount: 3,
        missingCount: 1,
        overdueCount: 1,
        newlyCountedMissedRunCount: 168,
      },
    )
  })

  it('logs the heartbeat when every schedule is healthy', async () => {
    mocks.fetchPublishedScheduledPipes.mockResolvedValue([pipe(FLOW_HEALTHY)])
    zrange.mockResolvedValue([`flow-${FLOW_HEALTHY}`, String(NOW + 60_000)])

    await makeCheck().run()

    expect(mocks.logWarn).not.toHaveBeenCalled()
    expect(mocks.logInfo).toHaveBeenCalledWith(
      'Scheduler pipes check found no problem pipes',
      {
        event: 'reconciler-scheduler-pipes-check',
        publishedPipeCount: 1,
        missingCount: 0,
        overdueCount: 0,
        newlyCountedMissedRunCount: 0,
      },
    )
  })

  it('sends no DogStatsD metrics', async () => {
    mocks.fetchPublishedScheduledPipes.mockResolvedValue([pipe(FLOW_MISSING)])
    zrange.mockResolvedValue([])

    await makeCheck().run()

    expect(mocks.gauge).not.toHaveBeenCalled()
    expect(mocks.increment).not.toHaveBeenCalled()
  })

  it('logs no heartbeat when Postgres fails', async () => {
    mocks.fetchPublishedScheduledPipes.mockRejectedValue(new Error('pg down'))

    await expect(makeCheck().run()).rejects.toThrow('pg down')
    expect(mocks.logInfo).not.toHaveBeenCalled()
    expect(mocks.logWarn).not.toHaveBeenCalled()
  })

  it('counts missed runs of overdue and missing pipes', async () => {
    mocks.fetchPublishedScheduledPipes.mockResolvedValue([
      pipe(FLOW_OVERDUE),
      pipe(FLOW_MISSING),
    ])
    zrange.mockResolvedValue([`flow-${FLOW_OVERDUE}`, String(NOW - 2 * HOUR)])
    hmget.mockResolvedValue(['1', null])
    mocks.fetchLatestExecutionTimes.mockResolvedValue(
      new Map([[FLOW_MISSING, NOW - HOUR - 60_000]]),
    )

    await makeCheck().run()

    expect(markerRedis.commands).toContainEqual([
      'zadd',
      `scheduler:missed-runs:${FLOW_MISSING}`,
      'NX',
      NOW - HOUR,
      String(NOW - HOUR),
    ])
    expect(mocks.logWarn).toHaveBeenCalledWith(
      'Scheduler pipes check counted a missed run',
      expect.objectContaining({
        event: 'reconciler-missed-run',
        reason: 'overdue',
      }),
    )
    expect(mocks.logWarn).toHaveBeenCalledWith(
      'Scheduler pipes check counted a missed run',
      expect.objectContaining({
        event: 'reconciler-missed-run',
        reason: 'stuck-at-earlier-timestamp',
      }),
    )
    expect(mocks.logWarn).toHaveBeenCalledWith(
      'Scheduler pipes check counted a missed run',
      expect.objectContaining({
        event: 'reconciler-missed-run',
        reason: 'no-redis-entry',
      }),
    )
    expect(mocks.logWarn).toHaveBeenCalledWith(
      'Scheduler pipes check found problem pipes',
      expect.objectContaining({ newlyCountedMissedRunCount: 3 }),
    )
  })

  it('logs no heartbeat when writing a marker fails', async () => {
    mocks.fetchPublishedScheduledPipes.mockResolvedValue([pipe(FLOW_OVERDUE)])
    zrange.mockResolvedValue([`flow-${FLOW_OVERDUE}`, String(NOW - 2 * HOUR)])
    markerRedis.state.failWith = new Error('redis down')

    await expect(makeCheck().run()).rejects.toThrow('redis down')
    expect(mocks.logInfo).not.toHaveBeenCalled()
    expect(mocks.logWarn).not.toHaveBeenCalled()
  })

  it('logs no heartbeat when Redis fails', async () => {
    mocks.fetchPublishedScheduledPipes.mockResolvedValue([pipe(FLOW_HEALTHY)])
    zrange.mockRejectedValue(new Error('redis down'))

    await expect(makeCheck().run()).rejects.toThrow('redis down')
    expect(mocks.logInfo).not.toHaveBeenCalled()
    expect(mocks.logWarn).not.toHaveBeenCalled()
  })
})
