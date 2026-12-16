import type { Request, Response } from 'express'
import { RateLimiterRedis, RateLimiterRes } from 'rate-limiter-flexible'
import type { MockInstance } from 'vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { logger } from '@/helpers/logger'
import User from '@/models/user'
import { buildExpressResponse } from '@/test/express-response'
import { runExpressMiddleware } from '@/test/run-express-middleware'

import { rateLimitApi } from '../../middleware/rate-limit'

const setRemoteAddress = (req: Request, remoteAddress: string) => {
  Object.defineProperty(req.socket, 'remoteAddress', {
    value: remoteAddress,
    configurable: true,
  })
}

describe('Rate Limiting Middleware', () => {
  let mockReq: Request
  let mockRes: Response
  let resStatus: MockInstance<Response['status']>
  let resJson: MockInstance<Response['json']>
  let consume: MockInstance<RateLimiterRedis['consume']>
  let logWarn: MockInstance<typeof logger.warn>
  let logError: MockInstance<typeof logger.error>

  beforeEach(() => {
    mockRes = buildExpressResponse()
    mockReq = mockRes.req
    setRemoteAddress(mockReq, '127.0.0.1')
    mockReq.context = {
      req: mockReq,
      res: mockRes,
      currentUser: User.fromDatabaseJson({
        id: 'test-user-id',
        email: 'test@plumber.gov.sg',
      }),
      isAdminOperation: false,
    }

    resStatus = vi.spyOn(mockRes, 'status')
    resJson = vi.spyOn(mockRes, 'json')
    consume = vi.spyOn(RateLimiterRedis.prototype, 'consume')
    logWarn = vi.spyOn(logger, 'warn').mockReturnValue(logger)
    logError = vi.spyOn(logger, 'error').mockReturnValue(logger)
  })

  afterEach(() => {
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  describe(rateLimitApi, () => {
    it('should allow request when under rate limit', async () => {
      const outcome = await runExpressMiddleware(rateLimitApi, mockReq, mockRes)

      expect(consume).toHaveBeenCalledWith('test-user-id')
      expect(outcome).toStrictEqual({ nextCalls: 1, nextErrors: [] })
      expect(resStatus).not.toHaveBeenCalled()
    })

    it('should use user ID for rate limiting when user is authenticated', async () => {
      const outcome = await runExpressMiddleware(rateLimitApi, mockReq, mockRes)

      expect(consume).toHaveBeenCalledWith('test-user-id')
      expect(outcome).toStrictEqual({ nextCalls: 1, nextErrors: [] })
    })

    it('should use IP address when user is not authenticated', async () => {
      mockReq.context = {
        req: mockReq,
        res: mockRes,
        currentUser: null,
        isAdminOperation: false,
      }
      setRemoteAddress(mockReq, '192.168.1.1')

      const outcome = await runExpressMiddleware(rateLimitApi, mockReq, mockRes)

      expect(consume).toHaveBeenCalledWith('192.168.1.1')
      expect(outcome).toStrictEqual({ nextCalls: 1, nextErrors: [] })
    })

    it('should key off cf-connecting-ip when the request is proxied through Cloudflare', async () => {
      mockReq.context = {
        req: mockReq,
        res: mockRes,
        currentUser: null,
        isAdminOperation: false,
      }
      // 173.245.48.1 is the Cloudflare edge appended by the ALB (orange cloud),
      // so cf-connecting-ip is authoritative; the X-Forwarded-For junk is ignored.
      mockReq.headers = {
        'cf-connecting-ip': '203.0.113.42',
        'x-forwarded-for': '198.51.100.99, 173.245.48.1',
      }

      const outcome = await runExpressMiddleware(rateLimitApi, mockReq, mockRes)

      expect(consume).toHaveBeenCalledWith('203.0.113.42')
      expect(outcome).toStrictEqual({ nextCalls: 1, nextErrors: [] })
    })

    it('should return 429 when rate limit is exceeded', async () => {
      const rateLimitError = Object.assign(new RateLimiterRes(), {
        msBeforeNext: 5000,
      })

      consume.mockRejectedValueOnce(rateLimitError)

      const outcome = await runExpressMiddleware(rateLimitApi, mockReq, mockRes)

      expect(resStatus).toHaveBeenCalledWith(429)
      expect(resJson).toHaveBeenCalledWith({
        error: 'Too many requests',
        message: 'Rate limit exceeded. Please try again later.',
      })
      expect(outcome).toStrictEqual({ nextCalls: 0, nextErrors: [] })
    })

    it('should log rate limit violations', async () => {
      const rateLimitError = Object.assign(new RateLimiterRes(), {
        msBeforeNext: 3000,
      })

      consume.mockRejectedValueOnce(rateLimitError)

      await runExpressMiddleware(rateLimitApi, mockReq, mockRes)

      expect(logWarn).toHaveBeenCalledWith(
        'API endpoint rate limited',
        expect.objectContaining({
          event: 'api-rate-limited',
          userId: 'test-user-id',
          remainingMs: 3000,
        }),
      )
    })

    it('should handle errors gracefully and continue', async () => {
      const genericError = new Error('Redis connection failed')
      consume.mockRejectedValueOnce(genericError)

      const outcome = await runExpressMiddleware(rateLimitApi, mockReq, mockRes)

      expect(logError).toHaveBeenCalledWith(
        'Error in rate limiting middleware',
        { error: genericError },
      )
      expect(outcome).toStrictEqual({ nextCalls: 1, nextErrors: [] })
      expect(resStatus).not.toHaveBeenCalled()
    })

    it('should use IP fallback when no user is available', async () => {
      mockReq.context = {
        req: mockReq,
        res: mockRes,
        currentUser: null,
        isAdminOperation: false,
      }
      setRemoteAddress(mockReq, '10.0.0.1')
      mockReq.headers = {}

      const outcome = await runExpressMiddleware(rateLimitApi, mockReq, mockRes)

      expect(consume).toHaveBeenCalledWith('10.0.0.1')
      expect(outcome).toStrictEqual({ nextCalls: 1, nextErrors: [] })
    })
  })
})
