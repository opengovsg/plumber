import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

import { runChecksOnce } from '../run-checks'
import type { ReconcilerCheck } from '../run-checks'

const mocks = vi.hoisted(() => ({
  logError: vi.fn<(typeof import('@/helpers/logger'))['default']['error']>(),
}))

vi.mock(import('@/helpers/logger'), () => ({
  default: {
    error: mocks.logError,
    warn: vi.fn<(typeof import('@/helpers/logger'))['default']['warn']>(),
    info: vi.fn<(typeof import('@/helpers/logger'))['default']['info']>(),
  },
}))

// The typed error calls only expose winston's last overload, (infoObject: object).
const errorLogCall = z.tuple([z.string(), z.record(z.string(), z.unknown())])

const makeCheck = (
  name: string,
  run: () => Promise<void> = async () => {},
): ReconcilerCheck & { run: ReturnType<typeof vi.fn> } => ({
  name,
  run: vi.fn<() => Promise<void>>(run),
})

describe(runChecksOnce, () => {
  afterEach(() => {
    vi.clearAllMocks()
  })

  it('runs every check once and returns true when all succeed', async () => {
    const first = makeCheck('first')
    const second = makeCheck('second')

    await expect(runChecksOnce({ checks: [first, second] })).resolves.toBe(true)

    expect(first.run).toHaveBeenCalledOnce()
    expect(second.run).toHaveBeenCalledOnce()
    expect(mocks.logError).not.toHaveBeenCalled()
  })

  it('returns true when there are no checks', async () => {
    await expect(runChecksOnce({ checks: [] })).resolves.toBe(true)
  })

  it('runs the other checks and returns false when a check rejects', async () => {
    const error = new Error('boom')

    const failing = makeCheck('failing', async () => {
      throw error
    })

    const other = makeCheck('other')

    await expect(runChecksOnce({ checks: [failing, other] })).resolves.toBe(
      false,
    )

    expect(other.run).toHaveBeenCalledOnce()
    expect(mocks.logError).toHaveBeenCalledWith(
      'Reconciler check failed',
      expect.objectContaining({
        event: 'reconciler-check-failed',
        checkName: 'failing',
        errorName: 'Error',
        errorMessage: 'boom',
      }),
    )
    expect(
      errorLogCall.parse(mocks.logError.mock.calls[0])[1],
    ).not.toHaveProperty('error')
  })

  it('runs the other checks when a check throws synchronously', async () => {
    const throwing: ReconcilerCheck = {
      name: 'throwing',
      run: () => {
        throw new Error('sync boom')
      },
    }

    const other = makeCheck('other')

    await expect(runChecksOnce({ checks: [throwing, other] })).resolves.toBe(
      false,
    )

    expect(other.run).toHaveBeenCalledOnce()
    expect(mocks.logError).toHaveBeenCalledWith(
      'Reconciler check failed',
      expect.objectContaining({ checkName: 'throwing' }),
    )
  })

  it('does not delay the other checks while a check hangs', async () => {
    let otherFinished = false
    const hung = makeCheck('hung', () => new Promise<void>(() => {}))

    const other = makeCheck('other', async () => {
      otherFinished = true
    })

    let settled = false
    void runChecksOnce({ checks: [hung, other] }).then(() => {
      settled = true
    })

    await vi.waitFor(() => expect(otherFinished).toBe(true))
    expect(settled).toBe(false)
  })
})
