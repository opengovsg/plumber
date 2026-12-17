import { EventEmitter } from 'node:events'

import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

import { REDIS_DB_INDEX } from '@/config/redis'

import { createReconcilerRedisClient, logReconcilerRedisErrors } from '../redis'

const mocks = vi.hoisted(() => ({
  createRedisClient:
    vi.fn<(typeof import('@/config/redis'))['createRedisClient']>(),
  logError: vi.fn<(typeof import('@/helpers/logger'))['default']['error']>(),
}))

// Wraps the real factory, so the test sees the database and gets the in-memory client it builds.
vi.mock('@/config/redis', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/config/redis')>()

  return {
    ...actual,
    createRedisClient: mocks.createRedisClient.mockImplementation(
      actual.createRedisClient,
    ),
  }
})

// The typed error calls only expose winston's last overload, (infoObject: object).
const errorLogCall = z.tuple([z.string(), z.record(z.string(), z.unknown())])

vi.mock('@/helpers/logger', () => ({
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
    createReconcilerRedisClient()

    expect(mocks.createRedisClient).toHaveBeenCalledWith(REDIS_DB_INDEX.JOBS)
  })

  it('logs connection errors instead of leaving them unhandled', () => {
    const client = createReconcilerRedisClient()
    client.emit('error', new Error('ECONNREFUSED'))

    expect(mocks.logError).toHaveBeenCalledWith(
      'Reconciler Redis connection error',
      expect.objectContaining({
        event: 'reconciler-redis-error',
        errorName: 'Error',
        errorMessage: 'ECONNREFUSED',
      }),
    )
    expect(
      errorLogCall.parse(mocks.logError.mock.calls[0])[1],
    ).not.toHaveProperty('error')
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
