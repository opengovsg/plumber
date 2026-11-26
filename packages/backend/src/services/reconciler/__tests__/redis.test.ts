import { EventEmitter } from 'node:events'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { createReconcilerRedisClient, logReconcilerRedisErrors } from '../redis'

const mocks = vi.hoisted(() => ({
  createRedisClient: vi.fn(),
  logError: vi.fn(),
}))

vi.mock(import('@/config/redis'), () => ({
  REDIS_DB_INDEX: { JOBS: 0 },
  createRedisClient: mocks.createRedisClient,
}))

vi.mock(import('@/helpers/logger'), () => ({
  default: {
    error: mocks.logError,
    warn: vi.fn<(typeof import('@/helpers/logger'))['default']['warn']>(),
    info: vi.fn<(typeof import('@/helpers/logger'))['default']['info']>(),
  },
}))

describe(createReconcilerRedisClient, () => {
  afterEach(() => {
    vi.clearAllMocks()
  })

  it('connects to the jobs database', () => {
    mocks.createRedisClient.mockReturnValue(new EventEmitter())

    createReconcilerRedisClient()

    expect(mocks.createRedisClient).toHaveBeenCalledWith(0)
  })

  it('logs connection errors instead of leaving them unhandled', () => {
    const client = new EventEmitter()
    mocks.createRedisClient.mockReturnValue(client)

    createReconcilerRedisClient()
    client.emit('error', new Error('ECONNREFUSED'))

    expect(mocks.logError).toHaveBeenCalledWith(
      'Reconciler Redis connection error',
      expect.objectContaining({
        event: 'reconciler-redis-error',
        errorName: 'Error',
        errorMessage: 'ECONNREFUSED',
      }),
    )
    expect(mocks.logError.mock.calls[0][1]).not.toHaveProperty('error')
  })

  it('logs connection errors of a client it did not create', () => {
    const client = new EventEmitter()

    logReconcilerRedisErrors(client)
    client.emit('error', new Error('ECONNREFUSED'))

    expect(mocks.logError).toHaveBeenCalledWith(
      'Reconciler Redis connection error',
      expect.objectContaining({ event: 'reconciler-redis-error' }),
    )
  })
})
