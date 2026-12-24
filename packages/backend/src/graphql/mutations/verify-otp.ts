import crypto from 'node:crypto'

import { BadUserInputError, LoginRejectedError } from '@/errors/graphql-errors'
import { sendOnboardingEmail, setAuthCookie } from '@/helpers/auth'
import { validateAndParseEmail } from '@/helpers/email-validator'
import User from '@/models/user'

import type { MutationResolvers } from '../__generated__/types.generated'

const MAX_OTP_ATTEMPTS = 5
const MAX_OTP_INPUT_LENGTH = 64

// 15 minutes in milliseconds
const OTP_VALIDITY_IN_MS = 15 * 60 * 1000

const verifyOtp: NonNullable<MutationResolvers['verifyOtp']> = async (
  _parent,
  params,
  context,
) => {
  const { input } = params

  if (!input) {
    throw new BadUserInputError('Missing input')
  }

  const { otp, email: emailRaw } = input
  // validate email
  const email = await validateAndParseEmail(emailRaw)

  if (!email) {
    throw new LoginRejectedError('Only .gov.sg emails are allowed.')
  }

  if (!otp) {
    throw new LoginRejectedError('No OTP provided')
  }

  if (otp.length > MAX_OTP_INPUT_LENGTH) {
    throw new LoginRejectedError('Invalid OTP')
  }

  const user = await User.query().findOne({ email: email.trim().toLowerCase() })

  if (!user) {
    throw new LoginRejectedError('No such user')
  }

  const { otpHash, otpSentAt } = user

  if (!otpHash || !otpSentAt) {
    throw new LoginRejectedError('No OTP sent')
  }

  if (otpSentAt && Date.now() - otpSentAt.getTime() > OTP_VALIDITY_IN_MS) {
    throw new LoginRejectedError('OTP expired')
  }

  // check for overflow before incrementing
  if (user.otpAttempts >= MAX_OTP_ATTEMPTS) {
    throw new LoginRejectedError('OTP attempts exceeded')
  }

  // Hashed before the increment, so a full hash queue spends no attempt
  const inputOtpHash = await user.hashOtp(otp)

  // atomically increment otp retries before comparing to prevent concurrent brute force attacks
  // IMPORTANT: matching the OTP read above stops a resend during the hash from
  // being charged for, or cleared by, a guess at the replaced OTP. A resend can
  // repeat the same code, so the send time is matched too.
  const [charged] = await User.query()
    .where({ id: user.id, otp_hash: otpHash, otp_sent_at: otpSentAt })
    .increment('otp_attempts', 1)
    .returning('otp_attempts')

  if (!charged) {
    throw new LoginRejectedError('OTP expired')
  }

  if (charged.otpAttempts > MAX_OTP_ATTEMPTS) {
    throw new LoginRejectedError('OTP attempts exceeded')
  }

  if (
    !crypto.timingSafeEqual(Buffer.from(otpHash), Buffer.from(inputOtpHash))
  ) {
    throw new LoginRejectedError('Invalid OTP')
  }

  // reset otp columns
  const resetRows = await User.query()
    .where({ id: user.id, otp_hash: otpHash, otp_sent_at: otpSentAt })
    .patch({
      otpHash: null,
      otpAttempts: 0,
      otpSentAt: null,
      lastLoginAt: new Date(),
    })

  if (resetRows === 0) {
    throw new LoginRejectedError('OTP expired')
  }

  await sendOnboardingEmail(user)
  // set auth jwt as cookie
  setAuthCookie(context.res, { userId: user.id })

  return true
}

export default verifyOtp
