import { beforeEach, describe, expect, it, vi } from 'vitest'

import { isCheckStepBlocked } from '../check-step-block'

const mocks = vi.hoisted(() => ({
  getLdFlagValue: vi.fn(),
  warn: vi.fn(),
}))

vi.mock(import('@/helpers/launch-darkly'), () => ({
  getLdFlagValue: mocks.getLdFlagValue,
}))

vi.mock('@/helpers/logger', () => ({ default: { warn: mocks.warn } }))

describe(isCheckStepBlocked, () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('blocks when the flag is on', async () => {
    mocks.getLdFlagValue.mockResolvedValue(true)

    await expect(
      isCheckStepBlocked('user@example.gov.sg'),
    ).resolves.toBeTruthy()
    expect(mocks.getLdFlagValue).toHaveBeenCalledWith(
      'block-check-step',
      'user@example.gov.sg',
      false,
    )
  })

  it('allows when the flag is off', async () => {
    mocks.getLdFlagValue.mockResolvedValue(false)

    await expect(isCheckStepBlocked('user@example.gov.sg')).resolves.toBe(false)
  })

  it('allows when LaunchDarkly fails to initialise', async () => {
    mocks.getLdFlagValue.mockRejectedValue(
      new Error('Authentication failed. Double check your SDK key.'),
    )

    await expect(isCheckStepBlocked(null)).resolves.toBe(false)
    expect(mocks.warn).toHaveBeenCalledOnce()
  })
})
