import ioRedis from 'ioredis'
import type { RedisOptions } from 'ioredis'

import logger from '@/helpers/logger'

import redisConfig from './app/redis'
import { integrationTestIsolation } from './integration-test-isolation'

const { REDIS_DB_OFFSET: redisDbOffset, REDIS_APP_DATA_DB: redisAppDataDb } =
  integrationTestIsolation

// Maximum of 16 logical DBs on a default Redis instance; integration tests start
// Redis with 256 and assign each worker its own DBs.
export const REDIS_DB_INDEX = {
  JOBS: redisDbOffset + 0,
  RATE_LIMIT: redisDbOffset + 1,
  PIPE_ERRORS: redisDbOffset + 2,
  APP_DATA: redisAppDataDb ?? redisDbOffset + 3,
  AUTH_TOKEN_DENYLIST: redisDbOffset + 4,
} as const

const reconnectOnError = (err: Error) => {
  const targetError = 'READONLY'
  logger.error('Redis connection error', err)

  if (err.message.includes(targetError)) {
    // Only reconnect when the error contains "READONLY"
    // during node failover, this is thrown: 149: -READONLY You can't write against a read only replica.
    // Using reconnectOnError, we can force the connection to reconnect on this error in order to connect to the new master.
    // We return 2 so that ioredis will resend the failed command after reconnecting.
    return 2
  }

  return false
}

/**
 * TODO:
 * database index is actually not supported in cluster mode
 * it automatically uses the database index 0.
 * We should be using prefixes instead.
 */
// Extra per-client overrides (e.g. `commandTimeout`) layered on top of the
// shared defaults below. Most callers (queues, rate limiters) rely on
// `maxRetriesPerRequest: null` blocking forever, so this only opts a specific
// client out where waiting forever is the wrong tradeoff (e.g. an
// auth-critical read on the request path).
export const createRedisClient = (
  db = REDIS_DB_INDEX.JOBS,
  extraOptions: Partial<RedisOptions> = {},
) =>
  redisConfig.redisClusterMode
    ? new ioRedis.Cluster(
        [
          {
            host: redisConfig.redisHost,
            port: redisConfig.redisPort,
          },
        ],
        {
          dnsLookup: (address, callback) => callback(null, address),
          redisOptions: {
            tls: redisConfig.redisTls ? {} : undefined,
            username: redisConfig.redisUsername,
            password: redisConfig.redisPassword,
            db,
            reconnectOnError,
            ...extraOptions,
          },
        },
      )
    : new ioRedis({
        host: redisConfig.redisHost,
        port: redisConfig.redisPort,
        tls: redisConfig.redisTls ? {} : undefined,
        username: redisConfig.redisUsername,
        password: redisConfig.redisPassword,
        enableReadyCheck: false,
        maxRetriesPerRequest: null, // commands wait forever until the connection is alive again.
        db,
        reconnectOnError,
        ...extraOptions,
      })
