import { beforeEach, describe, expect, it, vi } from 'vitest'

import { RateLimitedError } from '@/errors/graphql-errors/rate-limited'
import requestOtp from '@/graphql/mutations/request-otp'
import type Context from '@/types/express/context'

const mocks = vi.hoisted(() => {
  const patch = vi.fn((_fields: Record<string, unknown>) =>
    Object.assign(Promise.resolve(1), { where: async () => 1 }),
  )
  return {
    patch,
    user: {
      otpSentAt: null,
      hashOtp: vi.fn(async (otp: string) => `hash:${otp}`),
      $query: () => ({ patch }),
    },
    sendEmail: vi.fn(),
  }
})

vi.mock('@/config/app', () => ({ default: { isDev: false } }))
vi.mock('@/helpers/email-validator', () => ({
  validateAndParseEmail: vi.fn(async (email: string) => email),
}))
vi.mock('@/helpers/auth', () => ({
  getOrCreateUser: vi.fn(async () => mocks.user),
}))
vi.mock('@/helpers/send-email', () => ({ sendEmail: mocks.sendEmail }))

function callRequestOtp() {
  return requestOtp(
    {},
    { input: { email: 'officer@example.gov.sg' } },
    {} as Context,
  )
}

describe('requestOtp', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('never stores the OTP hash when the email fails to send', async () => {
    mocks.sendEmail.mockRejectedValueOnce(new Error('Postman down'))

    await expect(callRequestOtp()).rejects.toThrow('Postman down')

    expect(mocks.patch).toHaveBeenCalledTimes(1)
    expect(mocks.patch).toHaveBeenCalledWith(
      expect.objectContaining({ otpHash: null, otpSentAt: expect.any(Date) }),
    )
  })

  it('spends no cooldown and sends nothing when the hash queue is full', async () => {
    mocks.user.hashOtp.mockRejectedValueOnce(
      new RateLimitedError('Too many requests. Please try again shortly.'),
    )

    await expect(callRequestOtp()).rejects.toBeInstanceOf(RateLimitedError)

    expect(mocks.patch).not.toHaveBeenCalled()
    expect(mocks.sendEmail).not.toHaveBeenCalled()
  })

  it('stores the OTP hash only after the email sends', async () => {
    mocks.sendEmail.mockImplementationOnce(async () => {
      expect(mocks.patch).toHaveBeenCalledTimes(1)
      expect(mocks.patch).toHaveBeenCalledWith(
        expect.objectContaining({ otpHash: null }),
      )
    })

    await expect(callRequestOtp()).resolves.toBe(true)

    expect(mocks.patch).toHaveBeenCalledTimes(2)
    expect(mocks.patch).toHaveBeenLastCalledWith({
      otpHash: expect.stringMatching(/^hash:/),
    })
  })
})
