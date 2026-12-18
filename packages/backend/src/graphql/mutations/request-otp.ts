import { customAlphabet } from 'nanoid/async'

import appConfig from '@/config/app'
import { BadUserInputError, LoginRejectedError } from '@/errors/graphql-errors'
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
    throw new LoginRejectedError('Email is invalid or not whitelisted.')
  }

  const user = await getOrCreateUser(email)

  if (
    user.otpSentAt &&
    Date.now() - user.otpSentAt.getTime() < OTP_RESEND_TIMEOUT_IN_MS
  ) {
    throw new LoginRejectedError(
      `Please wait ${Math.floor(
        (OTP_RESEND_TIMEOUT_IN_MS - Date.now() + user.otpSentAt.getTime()) /
          1000,
      )} seconds before requesting a new OTP`,
    )
  }

  const otp = await generateOtpAsync()
  // Hashed before the reservation, so a full hash queue spends no cooldown and
  // sends nothing.
  const otpHash = await user.hashOtp(otp)
  const otpSentAt = new Date()

  // Clears the previous OTP, whose lifetime would otherwise restart from the new otpSentAt.
  // IMPORTANT: matching the otpSentAt read above lets only one concurrent request send an OTP.
  const reservedRows = await user
    .$query()
    .patch({ otpHash: null, otpAttempts: 0, otpSentAt })
    .where((builder) =>
      user.otpSentAt
        ? builder.where('otp_sent_at', user.otpSentAt)
        : builder.whereNull('otp_sent_at'),
    )

  if (reservedRows === 0) {
    throw new LoginRejectedError('Please wait before requesting a new OTP')
  }

  if (appConfig.isDev) {
    // adding a delay so that the otp is printed after the dd trace log
    setTimeout(() => {
      // oxlint-disable-next-line no-console
      console.log(`OTP for ${email}: \u001B[45m${otp}\u001B[0m`)
    }, 100)
  } else {
    await sendEmail({
      subject: OTP_EMAIL_SUBJECT,
      body: renderOtpEmailHtml(otp, OTP_VALIDITY_IN_MS / 1000 / 60),
      recipient: email,
    })
  }

  // A failed send's error path may leak the OTP, so only a delivered OTP becomes valid.
  // IMPORTANT: the otpSentAt match stops a slow older send from replacing a newer OTP.
  await user.$query().patch({ otpHash }).where('otp_sent_at', otpSentAt)

  return true
}

export default requestOtp
