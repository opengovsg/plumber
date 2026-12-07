import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { getLdFlagValue } from '../launch-darkly'

const mocks = vi.hoisted(() => ({
  initialized: vi.fn(),
  waitForInitialization: vi.fn(),
  variation: vi.fn(),
}))

vi.mock('@launchdarkly/node-server-sdk', () => ({
  init: () => mocks,
}))

vi.mock('@/apps', () => ({ default: {} }))

const TIMEOUT_ERROR = 'LaunchDarkly client did not start within 5000 ms'
const neverSettles = () => new Promise(() => undefined)

describe('getLdFlagValue', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    mocks.variation.mockResolvedValue(true)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('reads the flag without waiting once the client has started', async () => {
    mocks.initialized.mockReturnValue(true)

    await expect(getLdFlagValue('flag', 'a@b.gov.sg', false)).resolves.toBe(
      true,
    )
    expect(mocks.waitForInitialization).not.toHaveBeenCalled()
    expect(mocks.variation).toHaveBeenCalledWith(
      'flag',
      { kind: 'user', key: 'a@b.gov.sg' },
      false,
    )
  })

  it('reads the flag when the client starts within the timeout', async () => {
    mocks.initialized.mockReturnValue(false)
    mocks.waitForInitialization.mockResolvedValue(mocks)

    await expect(getLdFlagValue('flag', null, false)).resolves.toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('rejects when the client does not start within the timeout', async () => {
    mocks.initialized.mockReturnValue(false)
    mocks.waitForInitialization.mockImplementation(neverSettles)

    const read = getLdFlagValue('flag', null, false)
    const assertion = expect(read).rejects.toThrow(TIMEOUT_ERROR)
    await vi.advanceTimersByTimeAsync(5_000)

    await assertion
    expect(mocks.variation).not.toHaveBeenCalled()
  })

  it('reads the flag once the client starts after an earlier timeout', async () => {
    mocks.initialized.mockReturnValue(false)
    mocks.waitForInitialization.mockImplementation(neverSettles)
    const firstRead = getLdFlagValue('flag', null, false)
    const assertion = expect(firstRead).rejects.toThrow(TIMEOUT_ERROR)
    await vi.advanceTimersByTimeAsync(5_000)
    await assertion

    mocks.initialized.mockReturnValue(true)

    await expect(getLdFlagValue('flag', null, false)).resolves.toBe(true)
  })

  it('rejects at once when the client failed to start', async () => {
    mocks.initialized.mockReturnValue(false)
    mocks.waitForInitialization.mockRejectedValue(
      new Error('Authentication failed. Double check your SDK key.'),
    )

    await expect(getLdFlagValue('flag', null, false)).rejects.toThrow(
      'Authentication failed',
    )
    expect(vi.getTimerCount()).toBe(0)
  })
})
