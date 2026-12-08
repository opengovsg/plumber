import type { IActionJobData } from '@plumber/types'
import type { JobPro } from '@taskforcesh/bullmq-pro'
import { afterEach, describe, expect, it, vi } from 'vitest'

import RetriableError, { DEFAULT_DELAY_MS } from '@/errors/retriable-error'

import { exponentialBackoffWithJitter } from '../backoff'

const mocks = vi.hoisted(() => ({
  logError: vi.fn<(typeof import('@/helpers/logger'))['default']['error']>(),
}))

vi.mock(import('@/helpers/logger'), () => ({
  default: {
    error: mocks.logError,
    info: vi.fn<(typeof import('@/helpers/logger'))['default']['info']>(),
  },
}))

describe('Backoff', () => {
  afterEach(() => {
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  it.each([
    {
      delayInMs: 'default' as const,
      expectedBaseDelay: DEFAULT_DELAY_MS,
    },
    { delayInMs: 5000, expectedBaseDelay: 5000 },
    { delayInMs: 1, expectedBaseDelay: 1 },
  ])(
    'applies jitter (delayInMs = $delayInMs)',
    async ({ delayInMs, expectedBaseDelay }) => {
      const err = new RetriableError({
        error: 'test error',
        delayInMs,
        delayType: 'step',
        kind: 'internal',
      })

      vi.spyOn(Math, 'random').mockReturnValue(0.5)

      await expect(
        exponentialBackoffWithJitter(1, undefined, err),
      ).resolves.toStrictEqual(
        Math.round(expectedBaseDelay + expectedBaseDelay / 2),
      )
      await expect(
        exponentialBackoffWithJitter(2, undefined, err),
      ).resolves.toStrictEqual(
        Math.round(
          expectedBaseDelay * 2 /* Full delay for 1st retry */ +
            expectedBaseDelay /* 50% of full delay*/,
        ),
      )
      await expect(
        exponentialBackoffWithJitter(3, undefined, err),
      ).resolves.toStrictEqual(
        Math.round(
          expectedBaseDelay * 4 /* Full delay for 2nd retry */ +
            expectedBaseDelay * 2 /* 50% of full delay*/,
        ),
      )
    },
  )

  it.each([
    {
      delayInMs: 'default' as const,
      expectedBaseDelay: DEFAULT_DELAY_MS,
    },
    { delayInMs: 5000, expectedBaseDelay: 5000 },
    { delayInMs: 1, expectedBaseDelay: 1 },
  ])(
    'will wait at least the full duration of the previous default delay',
    async ({ delayInMs, expectedBaseDelay }) => {
      const err = new RetriableError({
        error: 'test error',
        delayInMs,
        delayType: 'step',
        kind: 'internal',
      })

      vi.spyOn(Math, 'random').mockReturnValue(0)

      await expect(
        exponentialBackoffWithJitter(1, undefined, err),
      ).resolves.toStrictEqual(expectedBaseDelay)
      await expect(
        exponentialBackoffWithJitter(2, undefined, err),
      ).resolves.toStrictEqual(expectedBaseDelay * 2)
      await expect(
        exponentialBackoffWithJitter(3, undefined, err),
      ).resolves.toStrictEqual(expectedBaseDelay * 4)
      await expect(
        exponentialBackoffWithJitter(4, undefined, err),
      ).resolves.toStrictEqual(expectedBaseDelay * 8)
    },
  )

  it("uses RetriableError's default delay and logs if error is not RetriableError", async () => {
    const err = new Error('test error')
    vi.spyOn(Math, 'random').mockReturnValue(0)

    await expect(
      exponentialBackoffWithJitter(1, undefined, err),
    ).resolves.toStrictEqual(DEFAULT_DELAY_MS)
    expect(mocks.logError).toHaveBeenCalledWith(
      'Triggered BullMQ retry without RetriableError',
      { event: 'bullmq-retry-without-retriable-error' },
    )
  })

  it('logs if error is RetriableError with non-step delayType', async () => {
    const err = new RetriableError({
      error: 'test error',
      delayInMs: 10,
      delayType: 'queue',
      kind: 'internal',
    })

    vi.spyOn(Math, 'random').mockReturnValue(0)

    await expect(
      exponentialBackoffWithJitter(1, undefined, err),
    ).resolves.toStrictEqual(10)
    expect(mocks.logError).toHaveBeenCalledWith(
      'Triggered BullMQ retry with RetriableError of the wrong delay type',
      {
        event: 'bullmq-retry-wrong-delay-type',
        delayType: 'queue',
      },
    )
  })

  describe('retryTimestamp stamping', () => {
    it('stamps retryTimestamp as the time the job actually becomes eligible (now + delay), not now', async () => {
      const err = new RetriableError({
        error: 'test error',
        delayInMs: 1000,
        delayType: 'step',
        kind: 'internal',
      })

      vi.spyOn(Math, 'random').mockReturnValue(0)
      vi.spyOn(Date, 'now').mockReturnValue(123_456_789)

      const updateData = vi
        .fn<JobPro<IActionJobData>['updateData']>()
        .mockResolvedValue(undefined)

      const job = {
        data: { flowId: 'flow-id', executionId: 'exec-id', stepId: 'step-id' },
        updateData,
      } as unknown as JobPro<IActionJobData>

      await expect(
        exponentialBackoffWithJitter(1, undefined, err, job),
      ).resolves.toStrictEqual(1000)

      expect(updateData).toHaveBeenCalledWith({
        flowId: 'flow-id',
        executionId: 'exec-id',
        stepId: 'step-id',
        retryTimestamp: 123_456_789 + 1000,
      })
    })

    it('does not stamp anything when no job is provided', async () => {
      const err = new RetriableError({
        error: 'test error',
        delayInMs: 1000,
        delayType: 'step',
        kind: 'internal',
      })

      vi.spyOn(Math, 'random').mockReturnValue(0)

      await expect(
        exponentialBackoffWithJitter(1, undefined, err),
      ).resolves.toStrictEqual(1000)
    })

    it('logs and still returns the delay if stamping retryTimestamp fails', async () => {
      const err = new RetriableError({
        error: 'test error',
        delayInMs: 1000,
        delayType: 'step',
        kind: 'internal',
      })

      vi.spyOn(Math, 'random').mockReturnValue(0)
      const updateErr = new Error('redis down')

      const updateData = vi
        .fn<JobPro<IActionJobData>['updateData']>()
        .mockRejectedValue(updateErr)

      const job = {
        data: { flowId: 'flow-id', executionId: 'exec-id', stepId: 'step-id' },
        updateData,
      } as unknown as JobPro<IActionJobData>

      await expect(
        exponentialBackoffWithJitter(1, undefined, err, job),
      ).resolves.toStrictEqual(1000)

      expect(mocks.logError).toHaveBeenCalledWith(
        'Failed to stamp retryTimestamp for automatic retry',
        {
          event: 'backoff-stamp-retry-timestamp-failed',
          err: updateErr,
        },
      )
    })
  })
})
