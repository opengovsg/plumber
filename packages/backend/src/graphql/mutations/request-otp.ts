import { customAlphabet } from 'nanoid/async'

import appConfig from '@/config/app'
import BaseError from '@/errors/base'
import { BadUserInputError } from '@/errors/graphql-errors'
import { UserFacingError } from '@/errors/user-facing-error'
import { getOrCreateUser } from '@/helpers/auth'
import { validateAndParseEmail } from '@/helpers/email-validator'
import { OTP_EMAIL_SUBJECT, renderOtpEmailHtml } from '@/helpers/otp-email'
import { sendEmail } from '@/helpers/send-email'

import type { MutationResolvers } from '../__generated__/types.generated'

const OTP_LENGTH = 6
const OTP_ALLOWED_CHARS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'
const generateOtpAsync = customAlphabet(OTP_ALLOWED_CHARS, OTP_LENGTH)

// 30 seconds in milliseconds
const OTP_RESEND_TIMEOUT_IN_MS = 1 * 30 * 1000
// 15 minutes in milliseconds
const OTP_VALIDITY_IN_MS = 15 * 60 * 1000

const requestOtp: NonNullable<MutationResolvers['requestOtp']> = async (
  _parent,
  params,
) => {
  const { input } = params
  if (!input) {
    throw new BadUserInputError('Missing input')
  }

  const email = await validateAndParseEmail(input.email)
  // validate email
  if (!email) {
    throw new BaseError('Email is invalid or not whitelisted.')
  }
  const user = await getOrCreateUser(email)
  if (
    user.otpSentAt &&
    Date.now() - user.otpSentAt.getTime() < OTP_RESEND_TIMEOUT_IN_MS
  ) {
    throw new UserFacingError(
      `Please wait ${Math.floor(
        (OTP_RESEND_TIMEOUT_IN_MS - Date.now() + user.otpSentAt.getTime()) /
          1000,
      )} seconds before requesting a new OTP`,
    )
  }
  const otp = await generateOtpAsync()
  const otpHash = await user.hashOtp(otp)
  // Concurrent requests can all pass the check above, so the update re-checks
  // the cooldown and only one of them sends an OTP.
  const cooldownCutoff = new Date(Date.now() - OTP_RESEND_TIMEOUT_IN_MS)
  const updatedCount = await user
    .$query()
    .patch({
      otpHash,
      otpAttempts: 0,
      otpSentAt: new Date(),
    })
    .where((builder) =>
      builder
        .whereNull('otp_sent_at')
        .orWhere('otp_sent_at', '<=', cooldownCutoff),
    )
  if (updatedCount === 0) {
    throw new UserFacingError(
      `Please wait ${OTP_RESEND_TIMEOUT_IN_MS / 1000} seconds before requesting a new OTP`,
    )
  }

  if (appConfig.isDev) {
    // adding a delay so that the otp is printed after the dd trace log
    setTimeout(() => {
      // oxlint-disable-next-line no-console
      console.log(`OTP for ${email}: \x1b[45m${otp}\x1b[0m`)
    }, 100)
  } else {
    // Send otp
    await sendEmail({
      subject: OTP_EMAIL_SUBJECT,
      body: renderOtpEmailHtml(otp, OTP_VALIDITY_IN_MS / 1000 / 60),
      recipient: email,
    })
  }
  return true
}

export default requestOtp
