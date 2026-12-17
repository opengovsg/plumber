import { scryptSync } from 'crypto'

import type { Response } from 'express'
import jwt from 'jsonwebtoken'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import appConfig from '@/config/app'
import { LoginRejectedError } from '@/errors/graphql-errors'
import { RateLimitedError } from '@/errors/graphql-errors/rate-limited'
import verifyOtp from '@/graphql/mutations/verify-otp'
import * as auth from '@/helpers/auth'
import * as scrypt from '@/helpers/scrypt'
import User from '@/models/user'
import type Context from '@/types/express/context'

import { generateMockContext } from './tiles/table.mock'

const TEST_OTP = '123456'

// Sending email is a network call, so it stays faked.
const sendOnboardingEmail = vi.fn<typeof auth.sendOnboardingEmail>()
const setCookie = vi.fn<Response['cookie']>()

describe(verifyOtp, () => {
  let context: Context
  let validOtpHash: string
  let user: User

  beforeEach(async () => {
    vi.spyOn(auth, 'sendOnboardingEmail').mockImplementation(
      sendOnboardingEmail,
    )

    context = await generateMockContext()
    // The real setAuthCookie writes the session cookie onto the response.
    const res: Pick<Response, 'cookie'> = { cookie: setCookie }
    context.res = res as Response

    user = (await User.query().findOne({
      email: context.currentUser.email,
    }))!

    validOtpHash = await user.hashOtp(TEST_OTP)
  })

  afterEach(() => {
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  it('should throw error when is not gov.sg email', async () => {
    await expect(
      verifyOtp(
        {},
        { input: { otp: '123456', email: 'test@example.com' } },
        context,
      ),
    ).rejects.toThrow('Only .gov.sg emails are allowed.')
  })

  it('should throw error when no otp provided', async () => {
    await expect(
      verifyOtp(
        {},
        { input: { otp: '', email: context.currentUser.email } },
        context,
      ),
    ).rejects.toThrow('No OTP provided')
  })

  it('should throw error when no user found', async () => {
    await expect(
      verifyOtp(
        {},
        { input: { otp: '123456', email: 'non-existent-user@open.gov.sg' } },
        context,
      ),
    ).rejects.toThrow('No such user')
  })

  it('should throw error when no otp sent', async () => {
    await User.query()
      .patch({ otpHash: 'some-hash' })
      .where({ email: context.currentUser.email })
    await expect(
      verifyOtp(
        {},
        { input: { otp: '123456', email: context.currentUser.email } },
        context,
      ),
    ).rejects.toThrow('No OTP sent')
  })

  it('should throw error when no otp sent', async () => {
    await User.query()
      .patch({ otpSentAt: new Date() })
      .where({ email: context.currentUser.email })
    await expect(
      verifyOtp(
        {},
        { input: { otp: '123456', email: context.currentUser.email } },
        context,
      ),
    ).rejects.toThrow('No OTP sent')
  })

  it('should throw error when otp is expired', async () => {
    await User.query()
      .patch({
        otpHash: validOtpHash,
        otpSentAt: new Date(Date.now() - 15 * 60 * 1000 - 1),
      })
      .where({ email: context.currentUser.email })
    await expect(
      verifyOtp(
        {},
        { input: { otp: '123456', email: context.currentUser.email } },
        context,
      ),
    ).rejects.toThrow('OTP expired')
  })

  it('should throw error when otp attempts exceeded and should not increment otp attempts', async () => {
    await User.query()
      .patch({
        otpAttempts: 5,
        otpSentAt: new Date(),
        otpHash: validOtpHash,
      })
      .where({
        email: context.currentUser.email,
      })

    await expect(
      verifyOtp(
        {},
        { input: { otp: 'incorrect-otp', email: context.currentUser.email } },
        context,
      ),
    ).rejects.toThrow('OTP attempts exceeded')

    const user = await User.query().findOne({
      email: context.currentUser.email,
    })

    expect(user?.otpAttempts).toBe(5) // should not have incremented
  })

  it('should increment otp attempts if otp attempts not exceeded', async () => {
    await User.query()
      .patch({ otpHash: validOtpHash, otpSentAt: new Date() })
      .where({ email: context.currentUser.email })

    await expect(
      verifyOtp(
        {},
        { input: { otp: 'invalid-otp', email: context.currentUser.email } },
        context,
      ),
    ).rejects.toBeInstanceOf(LoginRejectedError)

    const user = await User.query().findOne({
      email: context.currentUser.email,
    })

    expect(user?.otpAttempts).toBe(1)

    expect(sendOnboardingEmail).not.toHaveBeenCalled()
    expect(setCookie).not.toHaveBeenCalled()
  })

  it('accepts an otp hash stored before hashing became async', async () => {
    await User.query()
      .patch({
        otpHash: scryptSync(TEST_OTP, user.email, 64).toString('base64'),
        otpSentAt: new Date(),
      })
      .where({ email: context.currentUser.email })

    await expect(
      verifyOtp(
        {},
        { input: { otp: TEST_OTP, email: context.currentUser.email } },
        context,
      ),
    ).resolves.toBe(true)
  })

  it('does not spend an otp attempt when the hash queue is full', async () => {
    await User.query()
      .patch({ otpHash: validOtpHash, otpSentAt: new Date() })
      .where({ email: context.currentUser.email })
    vi.spyOn(scrypt, 'hashWithScrypt').mockRejectedValueOnce(
      new RateLimitedError('Too many requests. Please try again shortly.'),
    )

    await expect(
      verifyOtp(
        {},
        { input: { otp: TEST_OTP, email: context.currentUser.email } },
        context,
      ),
    ).rejects.toBeInstanceOf(RateLimitedError)

    const refreshed = await User.query().findOne({
      email: context.currentUser.email,
    })

    expect(refreshed?.otpAttempts).toBe(0)
    await expect(
      verifyOtp(
        {},
        { input: { otp: TEST_OTP, email: context.currentUser.email } },
        context,
      ),
    ).resolves.toBe(true)
  })

  it('does not charge, clear or accept an OTP replaced during the hash', async () => {
    await User.query()
      .patch({ otpHash: validOtpHash, otpSentAt: new Date() })
      .where({ email: context.currentUser.email })
    const newerOtpHash = await user.hashOtp('NEWER2')
    const hashWithScrypt = scrypt.hashWithScrypt
    vi.spyOn(scrypt, 'hashWithScrypt').mockImplementationOnce(
      async (...args) => {
        // A resend lands while this guess is still hashing.
        await User.query()
          .patch({
            otpHash: newerOtpHash,
            otpAttempts: 0,
            otpSentAt: new Date(),
          })
          .where({ email: context.currentUser.email })

        return hashWithScrypt(...args)
      },
    )

    await expect(
      verifyOtp(
        {},
        { input: { otp: TEST_OTP, email: context.currentUser.email } },
        context,
      ),
    ).rejects.toThrow('OTP expired')

    const stored = await User.query().findOne({
      email: context.currentUser.email,
    })

    expect(stored?.otpHash).toBe(newerOtpHash)
    expect(stored?.otpAttempts).toBe(0)
    expect(setCookie).not.toHaveBeenCalled()
  })

  it('does not accept an OTP resent with the same code during the hash', async () => {
    await User.query()
      .patch({ otpHash: validOtpHash, otpSentAt: new Date(Date.now() - 1000) })
      .where({ email: context.currentUser.email })
    const hashWithScrypt = scrypt.hashWithScrypt
    vi.spyOn(scrypt, 'hashWithScrypt').mockImplementationOnce(
      async (...args) => {
        // The resend happens to generate the same code, so only the send time changes.
        await User.query()
          .patch({ otpAttempts: 0, otpSentAt: new Date() })
          .where({ email: context.currentUser.email })

        return hashWithScrypt(...args)
      },
    )

    await expect(
      verifyOtp(
        {},
        { input: { otp: TEST_OTP, email: context.currentUser.email } },
        context,
      ),
    ).rejects.toThrow('OTP expired')

    const stored = await User.query().findOne({
      email: context.currentUser.email,
    })

    expect(stored?.otpHash).toBe(validOtpHash)
    expect(stored?.otpAttempts).toBe(0)
    expect(setCookie).not.toHaveBeenCalled()
  })

  it('should reset otp attempts, send onboarding email and set auth cookie for valid otp', async () => {
    await User.query()
      .patch({ otpHash: validOtpHash, otpSentAt: new Date() })
      .where({ email: context.currentUser.email })

    await verifyOtp(
      {},
      { input: { otp: TEST_OTP, email: context.currentUser.email } },
      context,
    )

    const user = await User.query().findOne({
      email: context.currentUser.email,
    })

    expect(user?.otpAttempts).toBe(0)
    expect(sendOnboardingEmail).toHaveBeenCalled()
    expect(setCookie).toHaveBeenCalledWith(
      'plumber.sid',
      expect.any(String),
      expect.objectContaining({ httpOnly: true }),
    )
    const [[, token]] = setCookie.mock.calls
    expect(jwt.verify(String(token), appConfig.sessionSecretKey)).toMatchObject(
      {
        userId: user?.id,
      },
    )
  })
})
