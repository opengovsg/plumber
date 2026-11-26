import { afterEach, describe, expect, it, vi } from 'vitest'

import { makeActionQueue } from '../helpers/make-action-queue'

const mocks = vi.hoisted(() => {
  const queueOn = vi.fn()

  return {
    // BullMQ queue mocks
    queueConstructor: vi.fn(
      class {
        on = queueOn
      },
    ),
    queueOn,

    // Misc mocks
    processOn: vi.fn(),
    processExit: vi.fn<(code?: number | string | null | undefined) => never>(),
  }
})

vi.mock(import('@taskforcesh/bullmq-pro'), () => ({
  QueuePro: mocks.queueConstructor,
}))

vi.mock(import('node:process'), async () => {
  const process = await vi.importActual<typeof import('process')>('process')

  return {
    default: {
      ...process,
      on: mocks.processOn,
      exit: mocks.processExit,
    },
  }
})

vi.mock(import('@/config/redis'), () => ({
  createRedisClient: vi.fn(() => 'mock redis client'),
}))

vi.mock(import('@/helpers/tracer'), () => ({
  default: {
    wrap: vi.fn<(typeof import('@/helpers/tracer'))['default']['wrap']>(
      () => ({}),
    ),
  },
}))

vi.mock(import('@/apps'), () => ({
  default: {},
}))

vi.mock(import('@/helpers/generate-error-email'), () => ({
  isErrorEmailAlreadySent: vi.fn<(flowId: string) => Promise<boolean>>(),
  sendErrorEmail:
    vi.fn<
      (typeof import('@/helpers/generate-error-email'))['sendErrorEmail']
    >(),
}))

vi.mock(import('@/helpers/logger'), () => ({
  default: {
    error: vi.fn<(typeof import('@/helpers/logger'))['default']['error']>(),
    warn: vi.fn<(typeof import('@/helpers/logger'))['default']['warn']>(),
    info: vi.fn<(typeof import('@/helpers/logger'))['default']['info']>(),
  },
}))

describe(makeActionQueue, () => {
  afterEach(() => {
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  it('creates a queue with an configured queue name', () => {
    makeActionQueue({ queueName: '{test-app-queue}' })
    expect(mocks.queueConstructor).toHaveBeenCalledWith('{test-app-queue}', {
      connection: 'mock redis client',
    })
  })

  it('supports specifying a redis connection prefix', () => {
    makeActionQueue({
      queueName: 'some-queue',
      redisConnectionPrefix: '{test}',
    })
    expect(mocks.queueConstructor).toHaveBeenCalledWith('some-queue', {
      connection: 'mock redis client',
      prefix: `{test}`,
    })
  })

  it('exits when redis refuses a connection', () => {
    makeActionQueue({ queueName: 'some-queue' })

    const onError = mocks.queueOn.mock.calls.find(
      ([event]) => event === 'error',
    )![1] as (err: Error) => void

    onError(
      Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:6379'), {
        code: 'ECONNREFUSED',
      }),
    )

    expect(mocks.processExit).toHaveBeenCalled()
  })
})
