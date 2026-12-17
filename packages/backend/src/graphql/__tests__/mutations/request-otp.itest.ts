import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import appConfig from '@/config/app'
import { LoginRejectedError } from '@/errors/graphql-errors'
import requestOtp from '@/graphql/mutations/request-otp'
import * as sendEmailModule from '@/helpers/send-email'
import User from '@/models/user'
import Context from '@/types/express/context'

import { generateMockContext } from './tiles/table.mock'

describe('requestOtp', () => {
  const originalIsDev = appConfig.isDev
  let context: Context
  let user: User

  beforeEach(async () => {
    // Dev mode prints the OTP instead of sending it.
    appConfig.isDev = false
    context = await generateMockContext()
    user = (await User.query().findOne({
      email: context.currentUser.email,
    }))!
    await user.$query().patch({ otpHash: null, otpSentAt: null })
  })

  afterEach(() => {
    appConfig.isDev = originalIsDev
    vi.restoreAllMocks()
  })

  const callRequestOtp = () =>
    requestOtp({}, { input: { email: user.email } }, context)

  it('activates the OTP after its email sends', async () => {
    vi.spyOn(sendEmailModule, 'sendEmail').mockResolvedValueOnce(undefined)

    await expect(callRequestOtp()).resolves.toBe(true)

    const stored = await User.query().findById(user.id)
    expect(stored?.otpHash).toStrictEqual(expect.any(String))
  })

  it('does not report an email delivery failure as a login rejection', async () => {
    vi.spyOn(sendEmailModule, 'sendEmail').mockRejectedValueOnce(
      new Error('Error sending email. Please try again later.'),
    )

    const error = await callRequestOtp().catch((caught: unknown) => caught)

    expect(error).not.toBeInstanceOf(LoginRejectedError)
  })

  it('sends only one OTP for concurrent requests', async () => {
    const sendEmail = vi
      .spyOn(sendEmailModule, 'sendEmail')
      .mockResolvedValue(undefined)

    const results = await Promise.allSettled([
      callRequestOtp(),
      callRequestOtp(),
    ])

    expect(sendEmail).toHaveBeenCalledTimes(1)
    expect(results.map((result) => result.status).sort()).toStrictEqual([
      'fulfilled',
      'rejected',
    ])
  })

  it('keeps a newer OTP when an older send finishes later', async () => {
    let finishOlderSend: () => void = () => undefined

    const sendEmail = vi
      .spyOn(sendEmailModule, 'sendEmail')
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            finishOlderSend = resolve
          }),
      )

    const olderRequest = callRequestOtp()
    await vi.waitFor(() => expect(sendEmail).toHaveBeenCalled(), {
      timeout: 10_000,
    })

    // A newer request reserved and activated its own OTP while the older send hung.
    const newerOtpHash = await user.hashOtp('NEWER2')
    await User.query()
      .findById(user.id)
      .patch({
        otpHash: newerOtpHash,
        otpSentAt: new Date(Date.now() + 60_000),
      })

    finishOlderSend()
    await expect(olderRequest).resolves.toBe(true)

    const stored = await User.query().findById(user.id)
    expect(stored?.otpHash).toBe(newerOtpHash)
  })
})
