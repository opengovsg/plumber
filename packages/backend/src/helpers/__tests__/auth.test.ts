import { fromPartial } from '@total-typescript/shoehorn'
import axios from 'axios'
import jwt from 'jsonwebtoken'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import appConfig from '@/config/app'
import { BLOCK_NEW_LOGINS_FLAG } from '@/config/flags'
import type User from '@/models/user'

import {
  getAdminTokenUser,
  getLoggedInUser,
  getOrCreateUser,
  invalidateAuthCookie,
  parseAdminToken,
  sendOnboardingEmail,
  updateLastLogin,
} from '../auth'
import { getLdFlagValue } from '../launch-darkly'

const mockPatchWhere = vi.fn()

const mocks = vi.hoisted(() => ({
  whereUser: vi.fn(() => ({
    first: vi.fn(() => ({
      throwIfNotFound: vi.fn<() => { id: string }>(() => ({
        id: 'test-user-id',
      })),
    })),
  })),
  findOne: vi.fn(),
  insertAndFetch: vi.fn(),
  patch: vi.fn(() => ({
    where: mockPatchWhere,
  })),
  findById: vi.fn(),
  redisExists: vi.fn(),
  redisSet: vi.fn(),
  createRedisClient: vi.fn(),
  loggerError: vi.fn<(typeof import('../logger'))['default']['error']>(),
}))

vi.mock(import('@/models/user'), () => ({
  default: {
    query: vi.fn(() => ({
      where: mocks.whereUser,
      findOne: mocks.findOne,
      insertAndFetch: mocks.insertAndFetch,
      patch: mocks.patch,
      findById: mocks.findById,
    })),
  },
}))

vi.mock(import('axios'), () => ({
  default: {
    post: vi.fn<(typeof import('axios'))['default']['post']>(),
  },
}))

vi.mock(import('@/config/app'), () => ({
  default: {
    isProd: false,
    onboardingEmailWebhookUrl: 'https://test-webhook.com',
    adminJwtSecretKey: 'test-secret-key',
    sessionSecretKey: 'test-session-secret',
  },
}))

vi.mock(import('@/config/redis'), () => ({
  createRedisClient: mocks.createRedisClient.mockReturnValue({
    exists: mocks.redisExists,
    set: mocks.redisSet,
  }),
  REDIS_DB_INDEX: {
    AUTH_TOKEN_DENYLIST: 'auth-token-denylist',
  },
}))

vi.mock(import('../logger'), () => ({
  default: {
    info: vi.fn<(typeof import('../logger'))['default']['info']>(),
    error: mocks.loggerError,
  },
}))

vi.mock(import('../launch-darkly'), () => ({
  getLdFlagValue:
    vi.fn<(typeof import('../launch-darkly'))['getLdFlagValue']>(),
}))

describe('Auth helpers', () => {
  afterEach(() => {
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  describe(parseAdminToken, () => {
    beforeEach(() => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date('01 June 2024 00:00:00 GMT+8'))
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    it('returns null for a JWT-shaped token whose payload is not JSON', () => {
      const header = Buffer.from('{"alg":"HS256","typ":"JWT"}').toString(
        'base64url',
      )

      const payload = Buffer.from('not-json').toString('base64url')
      const token = `${header}.${payload}.signature`

      expect(() => parseAdminToken(token)).not.toThrow()
      expect(parseAdminToken(token)).toBeNull()
    })

    it('returns null for a token signed with a different key', () => {
      const token = jwt.sign(
        { userEmail: 'coffee@plumber.local' },
        appConfig.sessionSecretKey,
      )

      expect(parseAdminToken(token)).toBeNull()
    })

    it('can parse valid admin tokens', () => {
      const token = jwt.sign(
        { userEmail: 'coffee@plumber.local' },
        appConfig.adminJwtSecretKey,
        {
          expiresIn: 60,
        },
      )

      const result = parseAdminToken(token)
      expect(result!.userEmail).toStrictEqual('coffee@plumber.local')
    })

    it('does not accept tokens past a certain age', () => {
      const token = jwt.sign(
        { userEmail: 'coffee@plumber.local' },
        appConfig.adminJwtSecretKey,
      )

      vi.setSystemTime(Date.now() + 1000 * 60 * 60 * 24)
      expect(parseAdminToken(token)).toBeNull()
    })
  })

  describe(getAdminTokenUser, () => {
    it('queries for the user with the email in the token', async () => {
      const result = await getAdminTokenUser({
        userEmail: 'coffee@plumber.local',
      })

      expect(mocks.whereUser).toHaveBeenCalledWith(
        'email',
        'coffee@plumber.local',
      )
      expect(result!.id).toStrictEqual('test-user-id')
    })
  })

  describe(getOrCreateUser, () => {
    beforeEach(() => {
      vi.mocked(getLdFlagValue).mockResolvedValue('')
    })

    afterEach(() => {
      vi.clearAllMocks() // Clear mocks after each test
    })

    it('should return an existing user if found', async () => {
      const email = 'barista@coffee.com'
      const existingUser = { id: 'test-user-id', email }

      mocks.findOne.mockResolvedValueOnce(existingUser)

      const result = await getOrCreateUser(email)

      expect(mocks.findOne).toHaveBeenCalledOnce()
      expect(mocks.findOne).toHaveBeenCalledWith({ email: email.toLowerCase() })

      expect(mocks.insertAndFetch).not.toHaveBeenCalled() // Ensure no new user was created

      expect(result).toStrictEqual(existingUser)
    })

    it('should create a new user if none exists', async () => {
      const email = 'chef@kitchen.com'
      const newUser = { id: 'new-user-id', email }

      mocks.findOne.mockResolvedValueOnce(null) // Simulate no user found
      mocks.insertAndFetch.mockResolvedValueOnce(newUser) // Simulate new user creation

      const user = await getOrCreateUser(email)

      expect(mocks.findOne).toHaveBeenCalledOnce()
      expect(mocks.findOne).toHaveBeenCalledWith({ email: email.toLowerCase() })

      expect(mocks.insertAndFetch).toHaveBeenCalledOnce()
      expect(mocks.insertAndFetch).toHaveBeenCalledWith({
        email: email.toLowerCase(),
      })

      expect(user).toStrictEqual(newUser)
    })

    it('should trim and lowercase the email before querying', async () => {
      const email = '   Barista@COFFEE.com   '
      const formattedEmail = 'barista@coffee.com'
      const user = { id: 'test-user-id', email: formattedEmail }

      mocks.findOne.mockResolvedValueOnce(user)

      const result = await getOrCreateUser(email)

      expect(mocks.findOne).toHaveBeenCalledOnce()
      expect(mocks.findOne).toHaveBeenCalledWith({ email: formattedEmail })

      expect(result).toStrictEqual(user)
    })

    it('should handle errors from User.query().findOne', async () => {
      const email = 'barista@coffee.com'

      mocks.findOne.mockRejectedValueOnce(new Error('Database error'))

      await expect(getOrCreateUser(email)).rejects.toThrow('Database error')

      expect(mocks.findOne).toHaveBeenCalledOnce()
      expect(mocks.findOne).toHaveBeenCalledWith({ email: email.toLowerCase() })

      expect(mocks.insertAndFetch).not.toHaveBeenCalled() // Ensure no insert attempt was made
    })

    it('should handle errors from User.query().insertAndFetch', async () => {
      const email = 'example@domain.com'

      mocks.findOne.mockResolvedValueOnce(null) // Simulate no user found
      mocks.insertAndFetch.mockRejectedValueOnce(new Error('Insert error'))

      await expect(getOrCreateUser(email)).rejects.toThrow('Insert error')

      expect(mocks.findOne).toHaveBeenCalledOnce()
      expect(mocks.findOne).toHaveBeenCalledWith({ email: email.toLowerCase() })

      expect(mocks.insertAndFetch).toHaveBeenCalledOnce()
      expect(mocks.insertAndFetch).toHaveBeenCalledWith({
        email: email.toLowerCase(),
      })
    })

    it('should reject a new login with the message served by LD', async () => {
      mocks.findOne.mockResolvedValueOnce(null)
      vi.mocked(getLdFlagValue).mockResolvedValue(
        'Logins are paused while we migrate your agency.',
      )

      await expect(getOrCreateUser('chef@kitchen.com')).rejects.toThrow(
        'Logins are paused while we migrate your agency.',
      )

      expect(mocks.insertAndFetch).not.toHaveBeenCalled()
    })

    it('should evaluate the block flag against the lowercased email', async () => {
      mocks.findOne.mockResolvedValueOnce(null)
      mocks.insertAndFetch.mockResolvedValueOnce({ id: 'new-user-id' })

      await getOrCreateUser('  Chef@KITCHEN.com  ')

      expect(getLdFlagValue).toHaveBeenCalledWith(
        BLOCK_NEW_LOGINS_FLAG,
        'chef@kitchen.com',
        '',
      )
    })

    it('should not consult LD for an existing user', async () => {
      mocks.findOne.mockResolvedValueOnce({
        id: 'test-user-id',
        email: 'barista@coffee.com',
      })

      await getOrCreateUser('barista@coffee.com')

      expect(getLdFlagValue).not.toHaveBeenCalled()
    })
  })

  describe(updateLastLogin, () => {
    afterEach(() => {
      vi.clearAllMocks() // Clear mocks after each test
    })

    it('patch with correct id and date', async () => {
      const userId = 'test-user-id'
      mocks.patch().where.mockResolvedValueOnce(1)

      await updateLastLogin(userId)

      expect(mocks.patch).toHaveBeenCalledWith({
        lastLoginAt: expect.any(Date),
      })
      expect(mocks.patch().where).toHaveBeenCalledWith({ id: userId })
    })

    it('throws error with no user id', async () => {
      await expect(updateLastLogin('')).rejects.toThrow('User id required')
    })

    it('throws error with non-existent user id', async () => {
      mocks.patch().where.mockResolvedValueOnce(0)
      await expect(updateLastLogin('non-existent-id')).rejects.toThrow(
        'No user found',
      )
    })
  })

  describe(sendOnboardingEmail, () => {
    beforeEach(() => {
      vi.clearAllMocks()
    })

    afterEach(() => {
      vi.clearAllMocks()
      vi.restoreAllMocks()
      appConfig.isProd = false
      appConfig.onboardingEmailWebhookUrl = 'https://test-webhook.com'
    })

    it('does not send email if user has logged in before', async () => {
      appConfig.isProd = true

      const mockUser = fromPartial<User>({
        id: 'test-id',
        email: 'test@example.com',
        lastLoginAt: new Date(),
        createdAt: new Date('2025-03-11'), // After release date
      })

      mocks.findById.mockResolvedValueOnce(mockUser)

      await sendOnboardingEmail(mockUser)
      expect(axios.post).not.toHaveBeenCalled()
    })

    it('does not send email if user was created before release date', async () => {
      appConfig.isProd = true

      const mockUser = fromPartial<User>({
        id: 'test-id',
        email: 'test@example.com',
        lastLoginAt: null,
        createdAt: new Date('2024-01-01'), // Before release date
      })

      mocks.findById.mockResolvedValueOnce(mockUser)

      await sendOnboardingEmail(mockUser)
      expect(axios.post).not.toHaveBeenCalled()
    })

    it('does not send email in non-prod environment', async () => {
      const mockUser = fromPartial<User>({
        id: 'test-id',
        email: 'test@example.com',
        lastLoginAt: null,
        createdAt: new Date('2025-03-11'), // After release date
      })

      mocks.findById.mockResolvedValueOnce(mockUser)

      await sendOnboardingEmail(mockUser)
      expect(axios.post).not.toHaveBeenCalled()
    })

    it('sends email in prod for eligible users', async () => {
      appConfig.isProd = true

      const mockUser = fromPartial<User>({
        id: 'test-id',
        email: 'test@example.com',
        lastLoginAt: null,
        createdAt: new Date('2025-03-11'), // After release date
      })

      mocks.findById.mockResolvedValueOnce(mockUser)
      vi.mocked(axios.post).mockResolvedValueOnce({ data: {} })

      await sendOnboardingEmail(mockUser)

      expect(axios.post).toHaveBeenCalledWith(
        appConfig.onboardingEmailWebhookUrl,
        {
          email: mockUser.email,
        },
      )
    })

    it('does not send email if webhook URL is not configured', async () => {
      vi.mocked(appConfig).isProd = true
      vi.mocked(appConfig).onboardingEmailWebhookUrl = ''

      const mockUser = fromPartial<User>({
        id: 'test-id',
        email: 'test@example.com',
        lastLoginAt: null,
        createdAt: new Date('2025-03-11'), // After release date
      })

      mocks.findById.mockResolvedValueOnce(mockUser)

      await sendOnboardingEmail(mockUser)
      expect(axios.post).not.toHaveBeenCalled()
    })
  })

  describe(getLoggedInUser, () => {
    const USER_ID = '9b2f4c1e-3a5d-4e7f-8b6a-1c2d3e4f5a6b'

    const signToken = (payload: object, options?: jwt.SignOptions) =>
      jwt.sign(payload, appConfig.sessionSecretKey, options)

    beforeEach(() => {
      mocks.findById.mockReset()
      mocks.redisExists.mockReset()
    })

    it('returns null when there is no auth cookie', async () => {
      const req = { cookies: {} } as any

      const result = await getLoggedInUser(req)

      expect(result).toBeNull()
      expect(mocks.findById).not.toHaveBeenCalled()
    })

    it('returns the user for a valid, non-revoked token', async () => {
      const token = signToken({ userId: USER_ID })
      const req = { cookies: { 'plumber.sid': token } } as any
      mocks.redisExists.mockResolvedValueOnce(0)
      mocks.findById.mockResolvedValueOnce({ id: USER_ID })

      const result = await getLoggedInUser(req)

      expect(mocks.findById).toHaveBeenCalledWith(USER_ID)
      expect(result).toStrictEqual({ id: USER_ID })
    })

    it.each([
      [
        'an SSO transaction',
        { state: 'state', nonce: 'nonce', codeVerifier: 'verifier' },
      ],
      ['a tile view token', { tileId: 'tile-1', viewOnlyKey: 'key' }],
      ['a non-UUID user id', { userId: 'not-a-uuid' }],
    ])(
      'returns null for %s signed with the session key',
      async (_name, payload) => {
        const req = { cookies: { 'plumber.sid': signToken(payload) } } as any
        mocks.redisExists.mockResolvedValueOnce(0)

        await expect(getLoggedInUser(req)).resolves.toBeNull()
        expect(mocks.findById).not.toHaveBeenCalled()
      },
    )

    it('returns null when the user no longer exists', async () => {
      const token = signToken({ userId: USER_ID })
      const req = { cookies: { 'plumber.sid': token } } as any
      mocks.redisExists.mockResolvedValueOnce(0)
      mocks.findById.mockResolvedValueOnce(undefined)

      await expect(getLoggedInUser(req)).resolves.toBeNull()
    })

    it('propagates a failed user lookup', async () => {
      const token = signToken({ userId: USER_ID })
      const req = { cookies: { 'plumber.sid': token } } as any
      const error = new Error('Database unavailable')
      mocks.redisExists.mockResolvedValueOnce(0)
      mocks.findById.mockRejectedValueOnce(error)

      await expect(getLoggedInUser(req)).rejects.toBe(error)
    })

    it('returns null for a token revoked by a prior logout', async () => {
      const token = signToken({ userId: USER_ID })
      const req = { cookies: { 'plumber.sid': token } } as any
      mocks.redisExists.mockResolvedValueOnce(1)

      const result = await getLoggedInUser(req)

      expect(result).toBeNull()
      expect(mocks.findById).not.toHaveBeenCalled()
      // Same namespaced key scheme as invalidateAuthCookie's write, or a
      // logout's denylist entry would never be found on lookup.
      expect(mocks.redisExists).toHaveBeenCalledWith(
        expect.stringMatching(/^auth-deny:/),
      )
    })

    it('fails open and logs when the denylist lookup errors', async () => {
      const token = signToken({ userId: USER_ID })
      const req = { cookies: { 'plumber.sid': token } } as any
      mocks.redisExists.mockRejectedValueOnce(new Error('redis down'))
      mocks.findById.mockResolvedValueOnce({ id: USER_ID })

      const result = await getLoggedInUser(req)

      expect(result).toStrictEqual({ id: USER_ID })
      expect(mocks.loggerError).toHaveBeenCalledWith(
        'Failed to check auth token denylist',
        expect.objectContaining({
          event: 'auth-token-denylist-check-error',
        }),
      )
    })
  })

  describe(invalidateAuthCookie, () => {
    const signToken = (payload: object, options?: jwt.SignOptions) =>
      jwt.sign(payload, appConfig.sessionSecretKey, options)

    it('does nothing when there is no auth cookie', async () => {
      const req = { cookies: {} } as any

      await invalidateAuthCookie(req)

      expect(mocks.redisSet).not.toHaveBeenCalled()
    })

    it('denylists a namespaced hash of the token, not the raw token, with a TTL matching its remaining lifetime', async () => {
      const token = signToken({ userId: 'user-1' }, { expiresIn: 120 })
      const req = { cookies: { 'plumber.sid': token } } as any

      await invalidateAuthCookie(req)

      expect(mocks.redisSet).toHaveBeenCalledOnce()
      const [key, value, mode, ttl] = mocks.redisSet.mock.calls[0]
      expect(key).not.toBe(token)
      expect(key).toMatch(/^auth-deny:/)
      expect(value).toBe('1')
      expect(mode).toBe('EX')
      expect(ttl).toBeGreaterThan(0)
      expect(ttl).toBeLessThanOrEqual(120)
    })

    it('does not attempt to denylist an already-expired token', async () => {
      const token = signToken({ userId: 'user-1' }, { expiresIn: -10 })
      const req = { cookies: { 'plumber.sid': token } } as any

      await invalidateAuthCookie(req)

      expect(mocks.redisSet).not.toHaveBeenCalled()
    })

    it('does not attempt to denylist a token with an invalid signature', async () => {
      const token = jwt.sign({ userId: 'user-1' }, 'a-different-secret', {
        expiresIn: 120,
      })

      const req = { cookies: { 'plumber.sid': token } } as any

      await invalidateAuthCookie(req)

      expect(mocks.redisSet).not.toHaveBeenCalled()
    })

    it('propagates the error when the denylist write fails, so the caller does not report success', async () => {
      const token = signToken({ userId: 'user-1' }, { expiresIn: 120 })
      const req = { cookies: { 'plumber.sid': token } } as any
      mocks.redisSet.mockRejectedValueOnce(new Error('redis down'))

      await expect(invalidateAuthCookie(req)).rejects.toThrow('redis down')
      expect(mocks.loggerError).toHaveBeenCalledWith(
        'Failed to revoke auth token on logout',
        expect.objectContaining({ event: 'auth-token-revoke-error' }),
      )
    })
  })
})
