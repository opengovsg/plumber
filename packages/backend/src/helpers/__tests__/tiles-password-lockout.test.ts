import { RateLimiterRedis } from 'rate-limiter-flexible'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock(import('@/helpers/logger'), () => ({
  default: {
    warn: vi.fn<(typeof import('@/helpers/logger'))['default']['warn']>(),
    error: vi.fn<(typeof import('@/helpers/logger'))['default']['error']>(),
  },
}))

import BaseError from '@/errors/base'
import { RateLimitedError } from '@/errors/graphql-errors/rate-limited'

import {
  clearTilePasswordAttempts,
  consumeTilePasswordAttempt,
  MAX_FAILED_ATTEMPTS,
} from '../tiles-password-lockout'

const TABLE_ID = 'table-1'
const CLIENT_IP = '1.2.3.4'

describe('tiles password lockout', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    // Unit tests swap ioredis for ioredis-mock, so the limiter counts in memory.
    await clearTilePasswordAttempts(TABLE_ID, CLIENT_IP)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe(consumeTilePasswordAttempt, () => {
    it('resolves while the caller is within the allowance', async () => {
      const consume = vi.spyOn(RateLimiterRedis.prototype, 'consume')

      await expect(
        consumeTilePasswordAttempt(TABLE_ID, CLIENT_IP),
      ).resolves.toBeUndefined()
      expect(consume).toHaveBeenCalledWith(`${TABLE_ID}:${CLIENT_IP}`)
    })

    it('throws RateLimitedError once the allowance is spent', async () => {
      await Promise.all(
        Array.from({ length: MAX_FAILED_ATTEMPTS }, () =>
          consumeTilePasswordAttempt(TABLE_ID, CLIENT_IP),
        ),
      )

      await expect(
        consumeTilePasswordAttempt(TABLE_ID, CLIENT_IP),
      ).rejects.toThrow(RateLimitedError)
    })

    it('fails closed when the counter is unavailable', async () => {
      vi.spyOn(RateLimiterRedis.prototype, 'consume').mockRejectedValue(
        new Error('Redis connection is not ready'),
      )

      await expect(
        consumeTilePasswordAttempt(TABLE_ID, CLIENT_IP),
      ).rejects.toThrow(BaseError)
    })

    it('does not report a counter outage as a rate limit', async () => {
      vi.spyOn(RateLimiterRedis.prototype, 'consume').mockRejectedValue(
        new Error('Redis connection is not ready'),
      )

      // RATE_LIMITED tells the viewer to wait it out, which is the wrong advice
      // and the wrong HTTP status for a server fault.
      await expect(
        consumeTilePasswordAttempt(TABLE_ID, CLIENT_IP),
      ).rejects.not.toThrow(RateLimitedError)
    })
  })

  describe(clearTilePasswordAttempts, () => {
    it('swallows a counter outage', async () => {
      vi.spyOn(RateLimiterRedis.prototype, 'delete').mockRejectedValue(
        new Error('Redis connection is not ready'),
      )

      // The password already matched, so refusing the viewer now gains nothing.
      await expect(
        clearTilePasswordAttempts(TABLE_ID, CLIENT_IP),
      ).resolves.toBeUndefined()
    })
  })
})
