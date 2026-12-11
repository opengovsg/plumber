import type { StepErrorKind } from '@plumber/types'
import { z } from 'zod'

import HttpError, { isNetworkError } from '@/errors/http'
import StepError, { GenericSolution } from '@/errors/step'

interface TwilioStepErrorInfo {
  name: string
  solution: string
  kind: StepErrorKind
}

// Each code's Twilio docs page names only the step's own values or the user's Twilio account as causes.
// https://www.twilio.com/docs/api/errors/<code>
const USER_FIXABLE_TWILIO_ERROR_CODES = new Set([
  21_211, // Invalid 'To' phone number
  21_212, // Invalid 'From' number
  21_265, // 'To' number cannot be a short code
  21_266, // 'To' and 'From' numbers cannot be the same
  21_267, // Alphanumeric sender ID cannot be used on trial accounts
  21_408, // Geo permissions disabled for the destination region
  21_602, // Message body is required
  21_603, // 'From' or 'MessagingServiceSid' is required
  21_604, // 'To' phone number is required
  21_606, // 'From' number is not a message-capable number for this account
  21_607, // Trial accounts must send from the trial or sandbox number
  21_608, // Trial account cannot message unverified numbers
  21_610, // Recipient has unsubscribed
  21_612, // Message cannot be sent with this 'To' and 'From' combination
  21_614, // 'To' number is not a valid mobile number
  21_617, // Message body exceeds 1600 characters
  21_659, // 'From' is not a Twilio number, or short code country mismatch
  21_660, // 'From' number does not belong to this account
  21_661, // 'From' number is not SMS-capable
  21_910, // 'From' and 'To' are on different channels
])

// https://www.twilio.com/docs/usage/twilios-response
const twilioErrorBodySchema = z.object({
  code: z.number(),
  message: z.string(),
})

const getTwilioErrorBody = (
  error: HttpError,
): z.infer<typeof twilioErrorBodySchema> | undefined => {
  const result = twilioErrorBodySchema.safeParse(error.response.data)

  return result.success ? result.data : undefined
}

const getTwilioStepErrorInfo = (error: HttpError): TwilioStepErrorInfo => {
  const { status } = error.response

  if (status === undefined) {
    return isNetworkError(error)
      ? {
          name: 'Could not connect to Twilio',
          solution: 'Try again later.',
          kind: 'third-party',
        }
      : {
          name: 'Could not send the request to Twilio',
          solution:
            'Please contact [Plumber support](https://go.gov.sg/plumber-support) for assistance.',
          kind: 'internal',
        }
  }

  const body = getTwilioErrorBody(error)

  if (
    status === 400 &&
    body &&
    USER_FIXABLE_TWILIO_ERROR_CODES.has(body.code)
  ) {
    return {
      name: `Twilio rejected this SMS: ${body.message}`,
      solution: `${GenericSolution.ReconfigureInvalidField} See https://www.twilio.com/docs/api/errors/${body.code} for details.`,
      kind: 'config',
    }
  }

  switch (status) {
    case 401: {
      return {
        name: 'Twilio did not accept your credentials',
        solution:
          'Check that your Twilio Account SID and Auth Token or API key are still active, then reconnect your Twilio connection.',
        kind: 'config',
      }
    }

    case 403: {
      return {
        name: 'Your Twilio credentials do not have permission to send SMS',
        solution:
          'Check the permissions of your Twilio account or API key, then reconnect your Twilio connection.',
        kind: 'config',
      }
    }

    case 404: {
      return {
        name: 'Twilio could not find your account',
        solution:
          'Check the Account SID in your Twilio connection, then reconnect it.',
        kind: 'config',
      }
    }

    case 429: {
      return {
        name: 'Too many requests sent to Twilio',
        solution: 'Try again later.',
        kind: 'internal',
      }
    }
  }

  if (status >= 500) {
    return {
      name: 'Twilio is unavailable',
      solution: 'Try again later.',
      kind: 'third-party',
    }
  }

  const prefix = `Twilio rejected the request (HTTP ${status})`

  return {
    name: body ? `${prefix}: ${body.message}` : prefix,
    solution:
      'Please contact [Plumber support](https://go.gov.sg/plumber-support) for assistance.',
    kind: 'internal',
  }
}

// oxlint-disable-next-line func-style -- TypeScript only narrows after a never-returning call to a declared function
export function rethrowAsTwilioStepError(error: unknown): never {
  if (error instanceof HttpError) {
    throw new StepError({ ...getTwilioStepErrorInfo(error), cause: error })
  }

  throw error
}
