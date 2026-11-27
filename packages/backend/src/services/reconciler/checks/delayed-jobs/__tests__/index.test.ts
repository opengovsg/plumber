import type { Redis } from 'ioredis'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createDelayedJobsCheck } from '..'

const mocks = vi.hoisted(() => ({
  logInfo: vi.fn<(typeof import('@/helpers/logger'))['default']['info']>(),
  logWarn: vi.fn<(typeof import('@/helpers/logger'))['default']['warn']>(),
}))

vi.mock(import('@/helpers/logger'), () => ({
  default: {
    info: mocks.logInfo,
    warn: mocks.logWarn,
    error: vi.fn<(typeof import('@/helpers/logger'))['default']['error']>(),
  },
}))

const NOW = Date.UTC(2026, 9, 28, 4, 18, 0)

const QUEUES = [
  { prefix: '{actionQ}', name: 'action' },
  { prefix: 'bull', name: '{app-actions-m365-excel}' },
]

describe(createDelayedJobsCheck, () => {
  const zcount = vi.fn<Redis['zcount']>()

  const createCheck = (graceSeconds = 300) =>
    createDelayedJobsCheck({
      jobsRedis: { zcount },
      queues: QUEUES,
      graceSeconds,
    })

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.resetAllMocks()
  })

  it('is named delayed-jobs', () => {
    expect(createCheck().name).toBe('delayed-jobs')
  })

  it("counts each queue's delayed set by its own key prefix", async () => {
    zcount.mockResolvedValue(0)

    await createCheck().run()

    expect(zcount.mock.calls.map(([key]) => key)).toStrictEqual([
      '{actionQ}:action:delayed',
      'bull:{app-actions-m365-excel}:delayed',
    ])
  })

  it('counts only jobs due more than the grace period before now', async () => {
    zcount.mockResolvedValue(0)

    await createCheck().run()

    // A job due exactly 300000 ms ago scores at least this bound, so it stays uncounted.
    expect(zcount).toHaveBeenCalledWith(
      '{actionQ}:action:delayed',
      '-inf',
      `(${(NOW - 300_000) * 0x10_00}`,
    )
  })

  it('moves the bound with the grace period', async () => {
    zcount.mockResolvedValue(0)

    await createCheck(600).run()

    expect(zcount).toHaveBeenCalledWith(
      '{actionQ}:action:delayed',
      '-inf',
      `(${(NOW - 600_000) * 0x10_00}`,
    )
  })

  it('logs one line per queue with its overdue count', async () => {
    zcount.mockResolvedValueOnce(0).mockResolvedValueOnce(3)

    await createCheck().run()

    expect(mocks.logInfo).toHaveBeenCalledOnce()
    expect(mocks.logInfo).toHaveBeenCalledWith(expect.any(String), {
      event: 'reconciler-delayed-jobs-check',
      queue: 'action',
      overdueCount: 0,
    })
    expect(mocks.logWarn).toHaveBeenCalledOnce()
    expect(mocks.logWarn).toHaveBeenCalledWith(expect.any(String), {
      event: 'reconciler-delayed-jobs-check',
      queue: '{app-actions-m365-excel}',
      overdueCount: 3,
    })
  })

  it('rejects and logs no line when one count fails', async () => {
    const error = new Error('Connection is closed.')
    zcount.mockResolvedValueOnce(0).mockRejectedValueOnce(error)

    await expect(createCheck().run()).rejects.toBe(error)

    expect(mocks.logInfo).not.toHaveBeenCalled()
    expect(mocks.logWarn).not.toHaveBeenCalled()
  })
})
