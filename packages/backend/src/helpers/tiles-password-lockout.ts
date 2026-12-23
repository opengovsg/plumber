import { RateLimiterRedis, RateLimiterRes } from 'rate-limiter-flexible'

import { createRedisClient, REDIS_DB_INDEX } from '@/config/redis'
import BaseError from '@/errors/base'
import { RateLimitedError } from '@/errors/graphql-errors/rate-limited'
import logger from '@/helpers/logger'

/**
 * Exported so that tests can exhaust the allowance without restating the
 * number, which would turn any retune into a test failure.
 */
export const MAX_FAILED_ATTEMPTS = 20

const ATTEMPT_WINDOW_IN_SEC = 10 * 60

// Derived, not a second 10 minutes, so the two can never drift apart.
// IMPORTANT: blockDuration replaces the counter's TTL, so a lockout shorter
// than the window would truncate it and let guesses resume sooner.
const LOCKOUT_IN_SEC = ATTEMPT_WINDOW_IN_SEC

/**
 * Keyed per (table, IP) rather than per table, so that one attacker cannot lock
 * every legitimate viewer out of a shared tile.
 */
const tilePasswordLimiter = new RateLimiterRedis({
  points: MAX_FAILED_ATTEMPTS,
  duration: ATTEMPT_WINDOW_IN_SEC,
  blockDuration: LOCKOUT_IN_SEC,
  // Without this, an outage parks the command on ioredis' offline queue, which
  // `maxRetriesPerRequest: null` never drains, and the request hangs.
  rejectIfRedisNotReady: true,
  keyPrefix: 'tiles-pw',
  storeClient: createRedisClient(REDIS_DB_INDEX.RATE_LIMIT),
})

const makeLockoutKey = (tableId: string, clientIp: string): string =>
  `${tableId}:${clientIp}`

/**
 * Charges an attempt against the caller's allowance, throwing once it is spent.
 *
 * IMPORTANT: call this before using the comparison result, so that concurrent
 * guesses cannot all clear a check-then-increment test.
 */
export const consumeTilePasswordAttempt = async (
  tableId: string,
  clientIp: string,
): Promise<void> => {
  try {
    await tilePasswordLimiter.consume(makeLockoutKey(tableId, clientIp))
  } catch (error) {
    if (!(error instanceof RateLimiterRes)) {
      logger.error('Error in tile view password lockout', {
        error: error instanceof Error ? error.message : String(error),
      })
      // Fail closed: an uncountable attempt has no brute-force ceiling at all.
      throw new BaseError(
        'Unable to verify the password right now. Please try again.',
      )
    }

    logger.warn('Tile view password locked out', {
      event: 'tiles-password-lockout',
      tableId,
      userIp: clientIp,
      remainingMs: error.msBeforeNext,
    })
    throw new RateLimitedError(
      'Too many failed password attempts. Please try again later.',
    )
  }
}

/**
 * Refuses an IP whose block is already running, so a locked-out IP does not
 * keep taking slots in the shared hash queue.
 *
 * IMPORTANT: this only reads. Refusing at exactly MAX_FAILED_ATTEMPTS would
 * skip the consume that starts the block, so the threshold is above it.
 */
export const assertTilePasswordNotBlocked = async (
  tableId: string,
  clientIp: string,
): Promise<void> => {
  let consumedPoints: number

  try {
    const res = await tilePasswordLimiter.get(makeLockoutKey(tableId, clientIp))
    consumedPoints = res?.consumedPoints ?? 0
  } catch (error) {
    logger.error('Error in tile view password lockout', {
      error: error instanceof Error ? error.message : String(error),
    })
    // Fail closed, as consumeTilePasswordAttempt does.
    throw new BaseError(
      'Unable to verify the password right now. Please try again.',
    )
  }

  if (consumedPoints > MAX_FAILED_ATTEMPTS) {
    throw new RateLimitedError(
      'Too many failed password attempts. Please try again later.',
    )
  }
}

export const clearTilePasswordAttempts = async (
  tableId: string,
  clientIp: string,
): Promise<void> => {
  try {
    await tilePasswordLimiter.delete(makeLockoutKey(tableId, clientIp))
  } catch (error) {
    // The password was already correct, so refusing the viewer now is worse.
    logger.error('Error clearing tile view password attempts', {
      error: error instanceof Error ? error.message : String(error),
    })
  }
}
