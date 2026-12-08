import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  shutdownTelemetry:
    vi.fn<(typeof import('@/instrumentation'))['shutdownTelemetry']>(),
  flushServerEvents:
    vi.fn<(typeof import('@/helpers/server-events'))['flushServerEvents']>(),
  info: vi.fn<(typeof import('@/helpers/logger'))['default']['info']>(),
  warn: vi.fn<(typeof import('@/helpers/logger'))['default']['warn']>(),
  error: vi.fn<(typeof import('@/helpers/logger'))['default']['error']>(),
}))

vi.mock(import('@/instrumentation'), () => ({
  shutdownTelemetry: mocks.shutdownTelemetry,
}))

vi.mock(import('@/helpers/server-events'), () => ({
  flushServerEvents: mocks.flushServerEvents,
}))

vi.mock(import('@/helpers/logger'), () => ({
  default: { info: mocks.info, warn: mocks.warn, error: mocks.error },
}))

import { registerGracefulShutdown } from '../graceful-shutdown'

type Drain = Parameters<typeof registerGracefulShutdown>[1][number]

// Avoids SIGTERM and SIGINT, which the test runner may handle itself.
const SIGNALS: NodeJS.Signals[] = ['SIGUSR2', 'SIGHUP']

const flushPromises = () => new Promise((resolve) => setImmediate(resolve))

beforeEach(() => {
  vi.clearAllMocks()
  mocks.shutdownTelemetry.mockResolvedValue(undefined)
  mocks.flushServerEvents.mockResolvedValue(undefined)
})

afterEach(() => {
  for (const signal of SIGNALS) {
    process.removeAllListeners(signal)
  }
})

describe(registerGracefulShutdown, () => {
  it('flushes telemetry only after every drain settles', async () => {
    let finishSlowDrain = () => {}

    const slowDrain = vi.fn<Drain>(
      () =>
        new Promise<void>((resolve) => {
          finishSlowDrain = resolve
        }),
    )

    const fastDrain = vi.fn<Drain>().mockResolvedValue(undefined)
    registerGracefulShutdown(SIGNALS, [slowDrain, fastDrain])

    process.emit('SIGUSR2')
    await flushPromises()

    expect(slowDrain).toHaveBeenCalledOnce()
    expect(fastDrain).toHaveBeenCalledOnce()
    expect(mocks.shutdownTelemetry).not.toHaveBeenCalled()

    finishSlowDrain()
    await flushPromises()

    expect(mocks.shutdownTelemetry).toHaveBeenCalledOnce()
  })

  it('still flushes telemetry when a drain rejects', async () => {
    registerGracefulShutdown(SIGNALS, [
      () => Promise.reject(new Error('Redis down')),
    ])

    process.emit('SIGUSR2')
    await flushPromises()

    expect(mocks.error).toHaveBeenCalledWith(
      'Failed to drain during shutdown',
      {
        error: 'Redis down',
      },
    )
    expect(mocks.shutdownTelemetry).toHaveBeenCalledOnce()
  })

  it('shuts down once when several signals arrive', async () => {
    const drain = vi.fn<Drain>().mockResolvedValue(undefined)
    registerGracefulShutdown(SIGNALS, [drain])

    process.emit('SIGUSR2')
    process.emit('SIGHUP')
    await flushPromises()

    expect(drain).toHaveBeenCalledOnce()
    expect(mocks.shutdownTelemetry).toHaveBeenCalledOnce()
  })

  it('flushes server events after the drains and before telemetry', async () => {
    const order: string[] = []
    mocks.flushServerEvents.mockImplementation(async () => {
      order.push('events')
    })
    mocks.shutdownTelemetry.mockImplementation(async () => {
      order.push('telemetry')
    })

    const drain = vi.fn<Drain>(async () => {
      order.push('drain')
    })

    registerGracefulShutdown(SIGNALS, [drain])

    process.emit('SIGUSR2')
    await flushPromises()

    expect(order).toStrictEqual(['drain', 'events', 'telemetry'])
  })

  it('still flushes telemetry when the event flush fails', async () => {
    mocks.flushServerEvents.mockRejectedValue(new Error('PostHog down'))
    registerGracefulShutdown(SIGNALS, [])

    process.emit('SIGUSR2')
    await flushPromises()

    expect(mocks.warn).toHaveBeenCalledWith(
      'Failed to flush server events during shutdown',
      { error: 'PostHog down' },
    )
    expect(mocks.shutdownTelemetry).toHaveBeenCalledOnce()
  })

  it('logs a failed telemetry flush', async () => {
    mocks.shutdownTelemetry.mockRejectedValue(new Error('HTTP 413'))
    registerGracefulShutdown(SIGNALS, [])

    process.emit('SIGUSR2')
    await flushPromises()

    expect(mocks.warn).toHaveBeenCalledWith(
      'Failed to flush AI telemetry during shutdown',
      { error: 'HTTP 413' },
    )
  })
})
