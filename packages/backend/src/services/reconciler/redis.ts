import type { EventEmitter } from 'node:events'

import { createRedisClient, REDIS_DB_INDEX } from '@/config/redis'
import logger from '@/helpers/logger'

// ioredis prints unlistened 'error' events to stderr, outside our JSON logs.
export const logReconcilerRedisErrors = (client: EventEmitter): void => {
  client.on('error', (error) => {
    logger.error('Reconciler Redis connection error', {
      event: 'reconciler-redis-error',
      errorName: error instanceof Error ? error.name : undefined,
      errorMessage: error instanceof Error ? error.message : String(error),
    })
  })
}

/**
 * Avoids `@/queues/flow`, whose exit-on-refused handler exits 0 during a Redis outage, so the run looks successful.
 */
export const createReconcilerRedisClient = (): ReturnType<
  typeof createRedisClient
> => {
  const client = createRedisClient(REDIS_DB_INDEX.JOBS)
  logReconcilerRedisErrors(client)

  return client
}
