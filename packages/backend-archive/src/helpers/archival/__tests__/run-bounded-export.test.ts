import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../logger')

import logger from '../logger'
import { runBoundedExport } from '../run-bounded-export'

const never = () => new Promise<void>(() => {})

afterEach(() => {
  vi.clearAllMocks()
})

describe('runBoundedExport', () => {
  it('logs the duration of a finished export', async () => {
    const ok = await runBoundedExport({
      event: 'analytics.mutation_log',
      run: async () => {},
      deadlineMs: 1_000,
      stop: new AbortController().signal,
    })

    expect(ok).toBeTruthy()
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'analytics.mutation_log.complete',
        durationMs: expect.any(Number),
        deadlineMs: 1_000,
      }),
    )
  })

  it('returns at the deadline even when the export ignores the signal', async () => {
    const ok = await runBoundedExport({
      event: 'analytics.mutation_log',
      run: never,
      deadlineMs: 20,
      stop: new AbortController().signal,
    })

    expect(ok).toBe(false)
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'analytics.mutation_log.error',
        timedOut: true,
      }),
    )
  })

  it('passes the deadline to the export', async () => {
    let received: AbortSignal | undefined
    await runBoundedExport({
      event: 'analytics.mutation_log',
      run: (signal) => {
        received = signal
        return never()
      },
      deadlineMs: 20,
      stop: new AbortController().signal,
    })

    expect(received?.aborted).toBeTruthy()
  })

  it('returns at once without starting the export when stop is already aborted', async () => {
    const stopper = new AbortController()
    stopper.abort()
    const run = vi.fn(never)

    const ok = await runBoundedExport({
      event: 'analytics.pipeline_status',
      run,
      deadlineMs: 60_000,
      stop: stopper.signal,
    })

    expect(ok).toBe(false)
    expect(run).not.toHaveBeenCalled()
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'analytics.pipeline_status.error',
        timedOut: false,
      }),
    )
  })

  it('does not report a timeout when the export fails or is stopped', async () => {
    const stopper = new AbortController()
    const failed = runBoundedExport({
      event: 'analytics.mutation_log',
      run: async () => {
        throw new Error('S3 unavailable')
      },
      deadlineMs: 1_000,
      stop: new AbortController().signal,
    })
    const stopped = runBoundedExport({
      event: 'analytics.mutation_log',
      run: never,
      deadlineMs: 1_000,
      stop: stopper.signal,
    })
    stopper.abort()

    expect(await failed).toBe(false)
    expect(await stopped).toBe(false)
    expect(vi.mocked(logger.error).mock.calls).toStrictEqual([
      [expect.objectContaining({ timedOut: false })],
      [expect.objectContaining({ timedOut: false })],
    ])
  })
})
