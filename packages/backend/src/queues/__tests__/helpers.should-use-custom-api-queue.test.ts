import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  LD_FLAG_TIMEOUT_MS,
  shouldUseCustomApiQueue,
} from '@/queues/helpers/should-use-custom-api-queue'

const mocks = vi.hoisted(() => ({
  getLdFlagValue: vi.fn<() => Promise<boolean>>(),
  findFlow: vi.fn<() => Promise<{ user: { email: string } }>>(),
  warn: vi.fn<() => void>(),
}))

vi.mock('@/helpers/launch-darkly', () => ({
  getLdFlagValue: mocks.getLdFlagValue,
}))

vi.mock('@/helpers/logger', () => ({ default: { warn: mocks.warn } }))

vi.mock('@/models/flow', () => ({
  default: {
    query: () => ({
      findById: () => ({ withGraphJoined: mocks.findFlow }),
    }),
  },
}))

// TODO: Delete these tests when the custom-api queue flag is removed.
describe(shouldUseCustomApiQueue, () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.findFlow.mockResolvedValue({ user: { email: 'owner@open.gov.sg' } })
  })

  it("evaluates the flag for the pipe owner's email", async () => {
    mocks.getLdFlagValue.mockResolvedValue(true)

    await expect(shouldUseCustomApiQueue('flow-1')).resolves.toBe(true)
    expect(mocks.getLdFlagValue).toHaveBeenCalledWith(
      'use-queue-custom-api',
      'owner@open.gov.sg',
      false,
    )
  })

  it('shares one lookup between concurrent calls for a pipe, then looks up again', async () => {
    mocks.getLdFlagValue.mockResolvedValue(true)

    await expect(
      Promise.all([
        shouldUseCustomApiQueue('flow-1'),
        shouldUseCustomApiQueue('flow-1'),
        shouldUseCustomApiQueue('flow-1'),
      ]),
    ).resolves.toStrictEqual([true, true, true])
    expect(mocks.findFlow).toHaveBeenCalledOnce()

    await shouldUseCustomApiQueue('flow-1')

    expect(mocks.findFlow).toHaveBeenCalledTimes(2)
  })

  it('uses the main queue when LaunchDarkly fails', async () => {
    mocks.getLdFlagValue.mockRejectedValue(new Error('LaunchDarkly is down'))

    await expect(shouldUseCustomApiQueue('flow-1')).resolves.toBe(false)
    expect(mocks.warn).toHaveBeenCalledOnce()
  })

  it('uses the main queue when the flow lookup fails', async () => {
    mocks.findFlow.mockRejectedValue(new Error('Database is down'))

    await expect(shouldUseCustomApiQueue('flow-1')).resolves.toBe(false)
    expect(mocks.getLdFlagValue).not.toHaveBeenCalled()
  })

  it('uses the main queue when LaunchDarkly never initializes', async () => {
    vi.useFakeTimers()
    try {
      mocks.getLdFlagValue.mockReturnValue(new Promise(() => undefined))

      const result = shouldUseCustomApiQueue('flow-1')
      await vi.advanceTimersByTimeAsync(LD_FLAG_TIMEOUT_MS)

      await expect(result).resolves.toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })
})
