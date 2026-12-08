import axios from 'axios'
import Redis from 'ioredis'
import jwt from 'jsonwebtoken'
import type { PartialModelObject } from 'objection'
import type { QueryResultRow } from 'pg'
import type { MockInstance } from 'vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import appConfig from '@/config/app'
import { BLOCK_NEW_LOGINS_FLAG } from '@/config/flags'
import { REDIS_DB_INDEX } from '@/config/redis'
import User from '@/models/user'
import { buildExpressResponse } from '@/test/express-response'
import { recordModelQueries } from '@/test/record-queries'
import type { KnexAnswer, QueryRecording } from '@/test/record-queries'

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

const mocks = vi.hoisted(() => ({
  loggerError: vi.fn<(typeof import('../logger'))['default']['error']>(),
  createRedisClient:
    vi.fn<(typeof import('@/config/redis'))['createRedisClient']>(),
}))

// Wraps the real factory, so the test can reach the denylist client auth creates at import.
vi.mock('@/config/redis', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/config/redis')>()

  return {
    ...actual,
    createRedisClient: mocks.createRedisClient.mockImplementation(
      actual.createRedisClient,
    ),
  }
})

vi.mock('axios', () => ({
  default: {
    post: vi.fn<(typeof import('axios'))['post']>(),
  },
}))

vi.mock('@/config/app', async (importOriginal) => {
  const { default: actualConfig } =
    await importOriginal<typeof import('@/config/app')>()

  return {
    default: {
      ...actualConfig,
      isProd: false,
      onboardingEmailWebhookUrl: 'https://test-webhook.com',
      adminJwtSecretKey: 'test-secret-key',
      sessionSecretKey: 'test-session-secret',
    },
  }
})

vi.mock('../logger', () => ({
  default: {
    info: vi.fn<(typeof import('../logger'))['default']['info']>(),
    error: mocks.loggerError,
  },
}))

vi.mock('../launch-darkly', () => ({
  getLdFlagValue:
    vi.fn<(typeof import('../launch-darkly'))['getLdFlagValue']>(),
}))

// A request carrying the given auth cookie, or none.
const requestWithAuthCookie = (token?: string) => {
  const { req } = buildExpressResponse()

  req.cookies = token ? { 'plumber.sid': token } : {}

  return req
}

const signToken = (payload: jwt.JwtPayload, options?: jwt.SignOptions) =>
  jwt.sign(payload, appConfig.sessionSecretKey, options)

const asUser = (json: PartialModelObject<User>) =>
  User.fromJson(json, { skipValidation: true })

// Builds a user the way a query does, where a user who never logged in has a null last_login_at.
const userFromRow = (row: QueryResultRow) => User.fromDatabaseJson(row)

const rowsOf = (answer: QueryResultRow[] | QueryResultRow | Error) => {
  if (answer instanceof Error) {
    throw answer
  }

  return { rows: Array.isArray(answer) ? answer : [answer] }
}

const emailLookup = (email: string) => ({
  statement:
    'select users.* from users where users.deleted_at is null and email = $1',
  bindings: [email],
})

const insertOf = (email: string) => ({
  statement:
    'insert into users (created_at, email, updated_at) values ($1, $2, $3) returning id',
  bindings: [expect.any(String), email, expect.any(String)],
})

// Unit tests swap ioredis for ioredis-mock, so this in-memory client holds the real denylist.
const getDenylistClient = (): Redis => {
  const { calls, results } = mocks.createRedisClient.mock

  const result =
    results[
      calls.findIndex(([db]) => db === REDIS_DB_INDEX.AUTH_TOKEN_DENYLIST)
    ]

  if (result?.type !== 'return' || !(result.value instanceof Redis)) {
    throw new TypeError('auth did not create its denylist Redis client')
  }

  return result.value
}

const denylistClient = getDenylistClient()

const denylistKeys = () => denylistClient.keys('*')

describe('Auth helpers', () => {
  // Answers the users queries of the current test. Anything it leaves unanswered fails with its SQL.
  let answerUserQuery: KnexAnswer
  let userQueries: QueryRecording
  let redisExists: MockInstance<Redis['exists']>
  let redisSet: MockInstance<Redis['set']>

  const statementsStartingWith = (prefix: string) =>
    userQueries.queries
      .filter(({ statement }) => statement.startsWith(prefix))
      .map(({ statement, bindings }) => ({ statement, bindings }))

  const userSelects = () => statementsStartingWith('select users.* from users')

  const userInserts = () => statementsStartingWith('insert into users')

  // Answers the lookup by email with `found`, and an insert and its re-fetch with `inserted`. An Error fails that query.
  const answerUsers = ({
    found = [],
    inserted,
  }: {
    found?: QueryResultRow[] | Error
    inserted?: QueryResultRow | Error
  }) => {
    answerUserQuery = ({ statement }) => {
      if (statement.startsWith('insert into users') && inserted) {
        return rowsOf(inserted)
      }

      if (statement.startsWith('select users.* from users')) {
        if (statement.includes(' email = ')) {
          return rowsOf(found)
        }

        if (inserted) {
          return rowsOf(inserted)
        }
      }
    }
  }

  // Answers the lookup by id with `rows`, or fails it with an Error.
  const answerUserLookup = (rows: QueryResultRow[] | Error) => {
    answerUserQuery = ({ statement }) => {
      if (statement.startsWith('select users.* from users')) {
        return rowsOf(rows)
      }
    }
  }

  // Answers the last-login update as if it changed `rowCount` rows.
  const answerUpdate = (rowCount: number) => {
    answerUserQuery = ({ statement }) =>
      statement.startsWith('update users set') ? { rowCount } : undefined
  }

  beforeEach(async () => {
    await denylistClient.flushall()

    answerUserQuery = (): undefined => {}

    userQueries = recordModelQueries((query) => answerUserQuery(query))
    redisExists = vi.spyOn(denylistClient, 'exists')
    redisSet = vi.spyOn(denylistClient, 'set')
  })

  afterEach(() => {
    userQueries.restore()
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
      answerUsers({ found: [{ id: 'test-user-id' }] })

      const result = await getAdminTokenUser({
        userEmail: 'coffee@plumber.local',
      })

      expect(userSelects()).toStrictEqual([
        {
          statement:
            'select users.* from users where users.deleted_at is null and email = $1',
          bindings: ['coffee@plumber.local'],
        },
      ])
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

      answerUsers({ found: [existingUser] })

      const result = await getOrCreateUser(email)

      expect(userSelects()).toStrictEqual([emailLookup(email.toLowerCase())])

      expect(userInserts()).toStrictEqual([]) // Ensure no new user was created

      expect(result).toStrictEqual(asUser(existingUser))
    })

    it('should create a new user if none exists', async () => {
      const email = 'chef@kitchen.com'
      const newUser = { id: 'new-user-id', email }

      answerUsers({ inserted: newUser }) // Simulate no user found, then the new user

      const user = await getOrCreateUser(email)

      expect(userSelects()).toStrictEqual([
        emailLookup(email.toLowerCase()),
        {
          statement:
            'select users.* from users where users.deleted_at is null and users.id in ($1)',
          bindings: ['new-user-id'],
        },
      ])

      expect(userInserts()).toStrictEqual([insertOf(email.toLowerCase())])

      expect(user).toStrictEqual(
        asUser({
          ...newUser,
          createdAt: expect.any(String),
          updatedAt: expect.any(String),
        }),
      )
    })

    it('should trim and lowercase the email before querying', async () => {
      const email = '   Barista@COFFEE.com   '
      const formattedEmail = 'barista@coffee.com'
      const user = { id: 'test-user-id', email: formattedEmail }

      answerUsers({ found: [user] })

      const result = await getOrCreateUser(email)

      expect(userSelects()).toStrictEqual([emailLookup(formattedEmail)])

      expect(result).toStrictEqual(asUser(user))
    })

    it('should handle errors from User.query().findOne', async () => {
      const email = 'barista@coffee.com'

      answerUsers({ found: new Error('Database error') })

      await expect(getOrCreateUser(email)).rejects.toThrow('Database error')

      expect(userSelects()).toStrictEqual([emailLookup(email.toLowerCase())])

      expect(userInserts()).toStrictEqual([]) // Ensure no insert attempt was made
    })

    it('should handle errors from User.query().insertAndFetch', async () => {
      const email = 'example@domain.com'

      answerUsers({ inserted: new Error('Insert error') }) // Simulate no user found, then a failed insert

      await expect(getOrCreateUser(email)).rejects.toThrow('Insert error')

      expect(userSelects()).toStrictEqual([emailLookup(email.toLowerCase())])

      expect(userInserts()).toStrictEqual([insertOf(email.toLowerCase())])
    })

    it('should reject a new login with the message served by LD', async () => {
      answerUsers({})
      vi.mocked(getLdFlagValue).mockResolvedValue(
        'Logins are paused while we migrate your agency.',
      )

      await expect(getOrCreateUser('chef@kitchen.com')).rejects.toThrow(
        'Logins are paused while we migrate your agency.',
      )

      expect(userInserts()).toStrictEqual([])
    })

    it('should evaluate the block flag against the lowercased email', async () => {
      answerUsers({ inserted: { id: 'new-user-id' } })

      await getOrCreateUser('  Chef@KITCHEN.com  ')

      expect(getLdFlagValue).toHaveBeenCalledWith(
        BLOCK_NEW_LOGINS_FLAG,
        'chef@kitchen.com',
        '',
      )
    })

    it('should not consult LD for an existing user', async () => {
      answerUsers({
        found: [{ id: 'test-user-id', email: 'barista@coffee.com' }],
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
      answerUpdate(1)

      await updateLastLogin(userId)

      expect(statementsStartingWith('update users set')).toStrictEqual([
        {
          statement:
            'update users set last_login_at = $1, updated_at = $2 where users.deleted_at is null and id = $3',
          bindings: [expect.any(Date), expect.any(String), userId],
        },
      ])
    })

    it('throws error with no user id', async () => {
      await expect(updateLastLogin('')).rejects.toThrow('User id required')
    })

    it('throws error with non-existent user id', async () => {
      answerUpdate(0)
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
    })

    it('does not send email if user has logged in before', async () => {
      const mockUser = userFromRow({
        id: 'test-id',
        email: 'test@example.com',
        last_login_at: new Date(),
        created_at: new Date(),
      })

      await sendOnboardingEmail(mockUser)
      expect(axios.post).not.toHaveBeenCalled()
    })

    it('does not send email if user was created before release date', async () => {
      const mockUser = userFromRow({
        id: 'test-id',
        email: 'test@example.com',
        created_at: new Date('2024-01-01'), // Before release date
      })

      await sendOnboardingEmail(mockUser)
      expect(axios.post).not.toHaveBeenCalled()
    })

    it('does not send email in non-prod environment', async () => {
      const mockUser = userFromRow({
        id: 'test-id',
        email: 'test@example.com',
        created_at: new Date('2025-03-11'), // After release date
      })

      await sendOnboardingEmail(mockUser)
      expect(axios.post).not.toHaveBeenCalled()
    })

    it('sends email in prod for eligible users', async () => {
      appConfig.isProd = true

      const mockUser = userFromRow({
        id: 'test-id',
        email: 'test@example.com',
        last_login_at: null,
        created_at: new Date('2025-03-11'), // After release date
      })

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

      const mockUser = userFromRow({
        id: 'test-id',
        email: 'test@example.com',
        last_login_at: null,
        created_at: new Date('2025-03-11'), // After release date
      })

      await sendOnboardingEmail(mockUser)
      expect(axios.post).not.toHaveBeenCalled()
    })
  })

  describe(getLoggedInUser, () => {
    const USER_ID = '9b2f4c1e-3a5d-4e7f-8b6a-1c2d3e4f5a6b'

    const userLookup = {
      statement: expect.stringContaining(' and users.id = $1'),
      bindings: [USER_ID],
    }

    it('returns null when there is no auth cookie', async () => {
      const req = requestWithAuthCookie()

      const result = await getLoggedInUser(req)

      expect(result).toBeNull()
      expect(userSelects()).toStrictEqual([])
    })

    it('returns the user for a valid, non-revoked token', async () => {
      const token = signToken({ userId: USER_ID })
      const req = requestWithAuthCookie(token)
      answerUserLookup([{ id: USER_ID }])

      const result = await getLoggedInUser(req)

      expect(userSelects()).toStrictEqual([userLookup])
      expect(result).toStrictEqual(asUser({ id: USER_ID }))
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
        const req = requestWithAuthCookie(signToken(payload))

        await expect(getLoggedInUser(req)).resolves.toBeNull()
        expect(userSelects()).toStrictEqual([])
      },
    )

    it('returns null when the user no longer exists', async () => {
      const token = signToken({ userId: USER_ID })
      const req = requestWithAuthCookie(token)
      answerUserLookup([])

      await expect(getLoggedInUser(req)).resolves.toBeNull()
    })

    it('propagates a failed user lookup', async () => {
      const token = signToken({ userId: USER_ID })
      const req = requestWithAuthCookie(token)
      const error = new Error('Database unavailable')
      answerUserLookup(error)

      await expect(getLoggedInUser(req)).rejects.toBe(error)
    })

    it('returns null for a token revoked by a prior logout', async () => {
      const token = signToken({ userId: USER_ID }, { expiresIn: 120 })
      const req = requestWithAuthCookie(token)
      await invalidateAuthCookie(req)

      const result = await getLoggedInUser(req)

      expect(result).toBeNull()
      expect(userSelects()).toStrictEqual([])
      // Same namespaced key scheme as invalidateAuthCookie's write, or a
      // logout's denylist entry would never be found on lookup.
      expect(redisExists).toHaveBeenCalledWith(
        expect.stringMatching(/^auth-deny:/u),
      )
    })

    it('fails open and logs when the denylist lookup errors', async () => {
      const token = signToken({ userId: USER_ID })
      const req = requestWithAuthCookie(token)
      redisExists.mockRejectedValueOnce(new Error('redis down'))
      answerUserLookup([{ id: USER_ID }])

      const result = await getLoggedInUser(req)

      expect(result).toStrictEqual(asUser({ id: USER_ID }))
      expect(mocks.loggerError).toHaveBeenCalledWith(
        'Failed to check auth token denylist',
        expect.objectContaining({
          event: 'auth-token-denylist-check-error',
        }),
      )
    })
  })

  describe(invalidateAuthCookie, () => {
    it('does nothing when there is no auth cookie', async () => {
      const req = requestWithAuthCookie()

      await invalidateAuthCookie(req)

      await expect(denylistKeys()).resolves.toStrictEqual([])
    })

    it('denylists a namespaced hash of the token, not the raw token, with a TTL matching its remaining lifetime', async () => {
      const token = signToken({ userId: 'user-1' }, { expiresIn: 120 })
      const req = requestWithAuthCookie(token)

      await invalidateAuthCookie(req)

      const keys = await denylistKeys()
      expect(keys).toHaveLength(1)
      const [key] = keys
      expect(key).not.toBe(token)
      expect(key).toMatch(/^auth-deny:/u)
      await expect(denylistClient.get(key)).resolves.toBe('1')
      const ttl = await denylistClient.ttl(key)
      expect(ttl).toBeGreaterThan(0)
      expect(ttl).toBeLessThanOrEqual(120)
    })

    it('does not attempt to denylist an already-expired token', async () => {
      const token = signToken({ userId: 'user-1' }, { expiresIn: -10 })
      const req = requestWithAuthCookie(token)

      await invalidateAuthCookie(req)

      expect(redisSet).not.toHaveBeenCalled()
      await expect(denylistKeys()).resolves.toStrictEqual([])
    })

    it('does not attempt to denylist a token with an invalid signature', async () => {
      const token = jwt.sign({ userId: 'user-1' }, 'a-different-secret', {
        expiresIn: 120,
      })

      const req = requestWithAuthCookie(token)

      await invalidateAuthCookie(req)

      expect(redisSet).not.toHaveBeenCalled()
      await expect(denylistKeys()).resolves.toStrictEqual([])
    })

    it('propagates the error when the denylist write fails, so the caller does not report success', async () => {
      const token = signToken({ userId: 'user-1' }, { expiresIn: 120 })
      const req = requestWithAuthCookie(token)
      redisSet.mockRejectedValueOnce(new Error('redis down'))

      await expect(invalidateAuthCookie(req)).rejects.toThrow('redis down')
      expect(mocks.loggerError).toHaveBeenCalledWith(
        'Failed to revoke auth token on logout',
        expect.objectContaining({ event: 'auth-token-revoke-error' }),
      )
    })
  })
})
