import axios from 'axios'
import { z } from 'zod'

import appConfig from '@/config/app'

import logger from './logger'
import { isSesEnabledForRecipient, sendEmailViaSes } from './ses-email-helper'

export interface PostmanEmailRequestBody {
  subject: string
  body: string
  recipient: string
  replyTo?: string
  cc?: string[]
}

const postmanErrorSchema = z.object({ message: z.string() })

const sendEmailViaPostman = async ({
  subject,
  body,
  recipient,
  replyTo,
  cc,
}: PostmanEmailRequestBody): Promise<void> => {
  try {
    await axios.post(
      'https://api.postman.gov.sg/v1/transactional/email/send',
      {
        subject,
        body,
        recipient,
        from: `Plumber <${appConfig.postman.fromAddress}>`,
        ...(replyTo && { reply_to: replyTo }),
        disable_tracking: true,
        ...(cc && { cc }),
      },
      {
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${appConfig.postman.apiKey}`,
        },
      },
    )
  } catch (error) {
    let errorMsg = 'Error sending email. Please try again later.'

    if (axios.isAxiosError(error)) {
      const postmanMessage = postmanErrorSchema.safeParse(error.response?.data)
        .data?.message

      // The request body holds the email content, e.g. a sign-in OTP.
      logger.error('Error sending email via Postman', {
        event: 'postman-email-failed',
        status: error.response?.status,
        errorCode: error.code,
        postmanMessage,
      })
      errorMsg = postmanMessage ?? error.message

      if (errorMsg.includes('blacklisted')) {
        logger.info('Blacklisted email', { email: recipient })
        errorMsg = 'Your email may be blocked.'
      }
    }

    throw new Error(errorMsg, { cause: error })
  }
}

export const sendEmail = async (
  params: PostmanEmailRequestBody,
): Promise<void> => {
  if (await isSesEnabledForRecipient(params.recipient)) {
    return sendEmailViaSes(params)
  }

  return sendEmailViaPostman(params)
}
