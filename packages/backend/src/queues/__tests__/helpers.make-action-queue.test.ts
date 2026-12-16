import { afterEach, describe, expect, it, vi } from 'vitest'

import { makeActionQueue } from '../helpers/make-action-queue'

const mocks = vi.hoisted(() => ({
  queueConstructor:
    vi.fn<(typeof import('@taskforcesh/bullmq-pro'))['QueuePro']>(),
  processExit: vi.fn<typeof process.exit>(),
  createRedisClient:
    vi.fn<(typeof import('@/config/redis'))['createRedisClient']>(),
}))

vi.mock('@taskforcesh/bullmq-pro', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('@taskforcesh/bullmq-pro')>()

  // IMPORTANT: a class implementation would get the mock's prototype and lose the queue's methods.
  // oxlint-disable-next-line eslint/prefer-arrow-callback -- the source calls the mock with `new`, which an arrow function rejects.
  mocks.queueConstructor.mockImplementation(function buildQueue(...args) {
    return new original.QueuePro(...args)
  })

  return { ...original, QueuePro: mocks.queueConstructor }
})

vi.mock('node:process', async () => {
  const process = await vi.importActual<typeof import('process')>('process')

  return {
    default: {
      ...process,
      exit: mocks.processExit,
    },
  }
})

// Wraps the real factory, so the test can check which client the queue connects with.
vi.mock('@/config/redis', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/config/redis')>()

  return {
    ...actual,
    createRedisClient: mocks.createRedisClient.mockImplementation(
      actual.createRedisClient,
    ),
  }
})

vi.mock('@/helpers/tracer', () => ({
  default: {
    wrap: vi.fn<(typeof import('@/helpers/tracer'))['default']['wrap']>(
      () => ({}),
    ),
  },
}))

vi.mock('@/apps', () => ({
  default: {},
}))

vi.mock('@/helpers/generate-error-email', () => ({
  isErrorEmailAlreadySent: vi.fn<(flowId: string) => Promise<boolean>>(),
  sendErrorEmail:
    vi.fn<
      (typeof import('@/helpers/generate-error-email'))['sendErrorEmail']
    >(),
}))

vi.mock('@/helpers/logger', () => ({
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
      connection: mocks.createRedisClient.mock.results[0].value,
    })
  })

  it('supports specifying a redis connection prefix', () => {
    makeActionQueue({
      queueName: 'some-queue',
      redisConnectionPrefix: '{test}',
    })
    expect(mocks.queueConstructor).toHaveBeenCalledWith('some-queue', {
      connection: mocks.createRedisClient.mock.results[0].value,
      prefix: `{test}`,
    })
  })

  it('exits when redis refuses a connection', () => {
    const queue = makeActionQueue({ queueName: 'some-queue' })

    queue.emit(
      'error',
      Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:6379'), {
        code: 'ECONNREFUSED',
      }),
    )

    expect(mocks.processExit).toHaveBeenCalled()
  })
})
