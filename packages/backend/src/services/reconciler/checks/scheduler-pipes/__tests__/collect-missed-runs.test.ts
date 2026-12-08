import { Redis } from 'ioredis'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

import { collectMissedRuns } from '../collect-missed-runs'
import { MISSED_RUN_MARKER_TTL_SECONDS } from '../missed-runs'

const mocks = vi.hoisted(() => ({
  fetchLatestExecutionTimes:
    vi.fn<
      (typeof import('../fetch-latest-execution-times'))['fetchLatestExecutionTimes']
    >(),
  logError: vi.fn<(typeof import('@/helpers/logger'))['default']['error']>(),
}))

vi.mock(import('../fetch-latest-execution-times'), () => ({
  fetchLatestExecutionTimes: mocks.fetchLatestExecutionTimes,
}))

vi.mock(import('@/helpers/logger'), () => ({
  default: {
    info: vi.fn<(typeof import('@/helpers/logger'))['default']['info']>(),
    warn: vi.fn<(typeof import('@/helpers/logger'))['default']['warn']>(),
    error: mocks.logError,
  },
}))

// The typed error calls only expose winston's last overload, (infoObject: object).
const errorLogCall = z.tuple([z.string(), z.record(z.string(), z.unknown())])

const FLOW_OVERDUE = '1c8e8b7d-4b0d-4b44-8a28-1e5e2e1b2b22'
const FLOW_MISSING = '2d7d7c6c-3a9c-4a33-9b17-2d4d1d2c3c33'
const FLOW_BROKEN = '3e6e6d5d-2a8b-4a22-8c06-3c3c0c1d4d44'

const HOUR = 3_600_000
const NOW = Date.UTC(2026, 9, 20, 4, 0, 0)

const pipe = (flowId: string, overrides = {}) => ({
  flowId,
  publishedAt: new Date(NOW - 30 * 24 * HOUR).toISOString(),
  triggerKey: 'everyHour',
  triggerParameters: { triggersOnWeekend: true },
  ...overrides,
})

describe(collectMissedRuns, () => {
  // Unit tests swap ioredis for ioredis-mock, so the client stays in memory.
  const jobsRedis = new Redis()
  const hmget = vi.spyOn(jobsRedis, 'hmget')

  afterEach(() => {
    vi.resetAllMocks()
  })

  const collect = (
    input: Partial<Parameters<typeof collectMissedRuns>[0]> = {},
  ) =>
    collectMissedRuns({
      jobsRedis,
      missingPipes: [pipe(FLOW_MISSING)],
      overduePipes: [
        {
          pipe: pipe(FLOW_OVERDUE),
          scheduleEntry: {
            member: `flow-${FLOW_OVERDUE}`,
            runTimeMillis: NOW - 2 * HOUR,
          },
        },
      ],
      nowMillis: NOW,
      graceSeconds: 900,
      ...input,
    })

  it('collects missed runs of overdue and missing pipes', async () => {
    hmget.mockResolvedValue(['1', null])
    mocks.fetchLatestExecutionTimes.mockResolvedValue(
      new Map([[FLOW_MISSING, NOW - HOUR - 60_000]]),
    )

    const missedRuns = await collect()

    expect(hmget).toHaveBeenCalledWith(
      `{flowQ}:flow:repeat:flow-${FLOW_OVERDUE}:${NOW - 2 * HOUR}`,
      'timestamp',
      'processedOn',
    )
    expect(mocks.fetchLatestExecutionTimes).toHaveBeenCalledWith(
      [FLOW_MISSING],
      NOW - MISSED_RUN_MARKER_TTL_SECONDS * 1000,
    )
    expect(missedRuns).toStrictEqual([
      {
        flowId: FLOW_OVERDUE,
        runTimeMillis: NOW - 2 * HOUR,
        reason: 'overdue',
      },
      {
        flowId: FLOW_OVERDUE,
        runTimeMillis: NOW - HOUR,
        reason: 'stuck-at-earlier-timestamp',
      },
      {
        flowId: FLOW_MISSING,
        runTimeMillis: NOW - HOUR,
        reason: 'no-redis-entry',
      },
    ])
  })

  it('does not count T when its job already started', async () => {
    hmget.mockResolvedValue(['1', '2'])
    mocks.fetchLatestExecutionTimes.mockResolvedValue(new Map())

    const missedRuns = await collect({ missingPipes: [] })

    expect(missedRuns).toStrictEqual([
      {
        flowId: FLOW_OVERDUE,
        runTimeMillis: NOW - HOUR,
        reason: 'stuck-at-earlier-timestamp',
      },
    ])
  })

  it('skips a pipe whose schedule cannot be read and logs it', async () => {
    mocks.fetchLatestExecutionTimes.mockResolvedValue(new Map())

    const missedRuns = await collect({
      missingPipes: [
        pipe(FLOW_BROKEN, { triggerKey: 'unknown' }),
        pipe(FLOW_MISSING, { publishedAt: new Date(NOW - HOUR).toISOString() }),
      ],
      overduePipes: [],
    })

    expect(missedRuns).toStrictEqual([])
    expect(mocks.logError).toHaveBeenCalledWith(
      'Scheduler pipes check could not read a pipe schedule',
      expect.objectContaining({
        flowId: FLOW_BROKEN,
        errorName: 'Error',
        errorMessage: expect.any(String),
      }),
    )
    expect(
      errorLogCall.parse(mocks.logError.mock.calls[0])[1],
    ).not.toHaveProperty('error')
  })

  it('skips an overdue pipe whose schedule does not parse and counts the rest', async () => {
    hmget.mockResolvedValue([null, null])
    mocks.fetchLatestExecutionTimes.mockResolvedValue(new Map())

    const missedRuns = await collect({
      overduePipes: [
        {
          pipe: pipe(FLOW_BROKEN, {
            triggerKey: 'everyDay',
            triggerParameters: { triggersOnWeekend: true },
          }),
          scheduleEntry: {
            member: `flow-${FLOW_BROKEN}`,
            runTimeMillis: NOW - 2 * HOUR,
          },
        },
      ],
      missingPipes: [
        pipe(FLOW_MISSING, {
          publishedAt: new Date(NOW - 2 * HOUR).toISOString(),
        }),
      ],
    })

    expect(missedRuns).toStrictEqual([
      {
        flowId: FLOW_MISSING,
        runTimeMillis: NOW - HOUR,
        reason: 'no-redis-entry',
      },
    ])
    expect(mocks.logError).toHaveBeenCalledWith(
      'Scheduler pipes check could not read a pipe schedule',
      expect.objectContaining({ flowId: FLOW_BROKEN }),
    )
  })

  it('skips a missing pipe whose schedule does not parse', async () => {
    mocks.fetchLatestExecutionTimes.mockResolvedValue(new Map())

    const missedRuns = await collect({
      missingPipes: [
        pipe(FLOW_BROKEN, {
          triggerKey: 'everyDay',
          triggerParameters: { triggersOnWeekend: false },
        }),
      ],
      overduePipes: [],
    })

    expect(missedRuns).toStrictEqual([])
    expect(mocks.logError).toHaveBeenCalledWith(
      'Scheduler pipes check could not read a pipe schedule',
      expect.objectContaining({ flowId: FLOW_BROKEN }),
    )
  })

  it('fails the check when Redis fails', async () => {
    hmget.mockRejectedValue(new Error('redis down'))

    await expect(collect()).rejects.toThrow('redis down')
  })

  it('makes no extra calls when no pipe has a problem', async () => {
    const missedRuns = await collect({ missingPipes: [], overduePipes: [] })

    expect(missedRuns).toStrictEqual([])
    expect(hmget).not.toHaveBeenCalled()
    expect(mocks.fetchLatestExecutionTimes).not.toHaveBeenCalled()
  })
})
