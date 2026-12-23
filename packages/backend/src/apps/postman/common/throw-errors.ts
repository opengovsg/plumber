import {
  MessageRejected,
  TooManyRequestsException,
} from '@aws-sdk/client-sesv2'
import type { IGlobalVariable, StepErrorKind } from '@plumber/types'
import { ServiceException } from '@smithy/smithy-client'

import HttpError, { isNetworkError, isNetworkErrorCode } from '@/errors/http'
import PartialStepError from '@/errors/partial-error'
import RetriableError from '@/errors/retriable-error'
import StepError from '@/errors/step'
import logger from '@/helpers/logger'

import { SES_MAX_EMAIL_SIZE_MB } from './constants'
import type { PostmanEmailSendStatus } from './data-out-validator'
import { createRequestBlacklistFormLink } from './send-blacklist-email'

interface PostmanApiErrorData {
  code: string
  message: string
}

// These are HTTP error codes returned by Cloudflare, which likely indicate
// that Postman's origin server did not receive the request.
// Until this is fixed, we will retry these requests on behalf of the user
const POSTMAN_RETRIABLE_HTTP_CODES = new Set([500, 502, 504, 520, 524])

export const getPostmanErrorStatus = (
  error: unknown,
): PostmanEmailSendStatus => {
  if (!(error instanceof HttpError)) {
    return 'ERROR'
  }

  const postmanErrorData: PostmanApiErrorData = error.response?.data ?? {}
  const { code: errorCode, message: errorMessage } = postmanErrorData

  // catch common postman error codes and provide solution
  switch (errorCode) {
    case 'invalid_template': {
      if (errorMessage?.includes('attachments')) {
        return 'INVALID-ATTACHMENT'
      } else if (errorMessage?.includes('blacklisted')) {
        return 'BLACKLISTED'
      } else {
        // return original error if not caught
        return 'ERROR'
      }
    }

    case 'rate_limit': {
      return 'RATE-LIMITED'
    }

    case 'attachment_limit': {
      return 'ATTACHMENT-SIZE-EXCEEDED'
    }

    default: {
      if (
        error.response?.status !== undefined &&
        POSTMAN_RETRIABLE_HTTP_CODES.has(error.response.status)
      ) {
        return 'INTERMITTENT-ERROR'
      }

      // return original error if not caught
      return 'ERROR'
    }
  }
}

/**
 * Maps SES SDK errors to our internal status codes.
 *
 * SES error reference: https://docs.aws.amazon.com/ses/latest/dg/troubleshoot-error-messages.html
 *
 * Key SES errors from @aws-sdk/client-sesv2:
 *  - MessageRejected (400): email rejected — identity not verified, blacklisted, etc.
 *  - SendingPausedException (400): account sending paused by AWS
 *  - AccountSuspendedException (400): account suspended
 *  - MailFromDomainNotVerifiedException (400): MAIL FROM domain not verified
 *  - TooManyRequestsException (429): daily quota or max send rate exceeded
 *  - BadRequestException (400): malformed request
 *  - NotFoundException (404): configuration set does not exist
 *  - InternalServiceErrorException (500): SES internal error
 */
export const getSesErrorStatus = (error: unknown): PostmanEmailSendStatus => {
  if (!(error instanceof Error)) {
    return 'ERROR'
  }

  // Pre-send size guard on the SES path: SES has no structured size error, so we
  // enforce the 20MB total ourselves and surface it like Postman's
  // `attachment_limit` → ATTACHMENT-SIZE-EXCEEDED.
  if (
    error.name === 'AttachmentSizeExceededError' ||
    error.name === 'EmailSizeExceededError'
  ) {
    return 'ATTACHMENT-SIZE-EXCEEDED'
  }

  // Every AWS error response (SES, or STS when fetching credentials) is a ServiceException.
  // Other errors never got a response from AWS, e.g. network failures and timeouts.
  // The AWS SDK already retries network errors, so they are not INTERMITTENT-ERROR.
  if (!(error instanceof ServiceException)) {
    return 'ERROR'
  }

  const httpStatus = error.$metadata?.httpStatusCode

  // ThrottlingException has no modeled SDK class, so match it by name.
  if (
    httpStatus === 429 ||
    error instanceof TooManyRequestsException ||
    error.name === 'ThrottlingException'
  ) {
    return 'RATE-LIMITED'
  }

  // Server errors are transient, worth retrying.
  if (httpStatus !== undefined && httpStatus >= 500) {
    return 'INTERMITTENT-ERROR'
  }

  if (error instanceof MessageRejected) {
    const msg = error.message?.toLowerCase() ?? ''

    if (msg.includes('blacklisted') || msg.includes('suppression list')) {
      return 'BLACKLISTED'
    }
  }

  return 'ERROR'
}

// Network failures and timeouts never reach AWS, so the SDK does not wrap them in its exception class.
const isAwsNetworkError = (error: unknown): boolean => {
  if (!(error instanceof Error) || error instanceof ServiceException) {
    return false
  }

  const { code } = error as { code?: unknown }

  return error.name === 'TimeoutError' || isNetworkErrorCode(code)
}

// Postman 4xx and SES service errors reaching the catch-all stem from Plumber's API key or SES setup.
const getCatchAllKind = (error: unknown): StepErrorKind => {
  if (!(error instanceof HttpError)) {
    return isAwsNetworkError(error) ? 'third-party' : 'internal'
  }

  const status = error.response?.status

  if (status === undefined) {
    return isNetworkError(error) ? 'third-party' : 'internal'
  }

  return status >= 500 ? 'third-party' : 'internal'
}

const getInvalidAttachmentSolution = ({
  invalidAttachments,
  showAttachmentsList = true,
}: {
  invalidAttachments: string[]
  showAttachmentsList?: boolean
}) => {
  if (showAttachmentsList) {
    return `The following attachment(s) are not supported by Postman and have been removed from the email:
    \n${invalidAttachments
      .map((attachment) => `**${attachment}**`)
      .join('\n\n')}
    \nIf you require the attachment(s), log in to your form to download them for this submission.
    `
  }

  return `There were attachment(s) that could not be sent by Postman and have been removed from the email.
    \nIf you require the attachment(s), log in to your form to download them for this submission.
  `
}

const formatAddressList = (addresses: string[]): string =>
  addresses.map((address) => `**${address}**`).join('\n\n')

export const throwPostmanStepError = ({
  $,
  status,
  error,
  isPartialSuccess,
  blacklistedRecipients,
  blacklistedCcs = [],
  invalidAttachments,
  isRetryWithoutAttachments,
}: {
  $: IGlobalVariable
  status?: PostmanEmailSendStatus
  error?: unknown
  isPartialSuccess: boolean
  blacklistedRecipients: string[]
  blacklistedCcs?: string[]
  invalidAttachments: string[]
  isRetryWithoutAttachments: boolean
}) => {
  const hasInvalidAttachments = invalidAttachments.length > 0

  const invalidAttachmentsSolution = getInvalidAttachmentSolution({
    invalidAttachments,
    // should not show attachments list if we are retrying without attachments
    showAttachmentsList: !isRetryWithoutAttachments,
  })

  // Only some error paths (e.g. AttachmentSizeExceededError) produce a real
  // HttpError; StepError/RetriableError's `error`/`.details` still want a best
  // effort message either way.
  const httpError = error instanceof HttpError ? error : undefined
  const errorMessage = error instanceof Error ? error.message : undefined

  switch (status) {
    case 'BLACKLISTED': {
      if (!$.user) {
        throw new StepError({
          name: 'Flow is missing an owner',
          solution:
            'This should not happen. Please contact [Plumber support](https://go.gov.sg/plumber-support) for assistance.',
          kind: 'internal',
        })
      }

      const hasBlacklistedRecipients = blacklistedRecipients.length > 0
      const hasBlacklistedCcs = blacklistedCcs.length > 0

      let name = hasBlacklistedRecipients
        ? 'Blacklisted recipient email'
        : 'Blacklisted CC email'

      const formLink = createRequestBlacklistFormLink({
        userEmail: $.user.email,
        executionId: $.execution.id,
        blacklistedRecipients: [...blacklistedRecipients, ...blacklistedCcs],
      })

      // log individual blacklisted recipients
      for (const [isCc, addresses] of [
        [false, blacklistedRecipients],
        [true, blacklistedCcs],
      ] as const) {
        for (const address of addresses) {
          logger.info('Blacklisted recipient for postman email step', {
            event: 'postman-step-blacklisted-recipient',
            blacklistedEmail: address,
            isCc,
            stepId: $.step.id,
            executionId: $.execution.id,
            flowId: $.flow.id,
          })
        }
      }

      const sections: string[] = []

      if (hasBlacklistedRecipients) {
        sections.push(
          `The following email addresses have been blacklisted by Postman:\n\n${formatAddressList(
            blacklistedRecipients,
          )}`,
        )
      }

      if (hasBlacklistedCcs) {
        sections.push(
          `The following CC email addresses have been blacklisted by Postman and did not receive a copy:\n\n${formatAddressList(
            blacklistedCcs,
          )}`,
        )
      }

      // A CC-only blacklist has nothing to retry, so the removal-form prompt
      // is left out too.
      if (hasBlacklistedRecipients) {
        sections.push(
          `If you believe that they are valid and active, please [use this form](${formLink}) to request for removal from blacklist and try again.`,
        )
      }

      let solution = sections.join('\n\n')

      if (hasInvalidAttachments) {
        name += ` and invalid attachment(s)`
        solution += `\n\n&nbsp;\n\n${invalidAttachmentsSolution}`
      }

      // CCs are never retried on their own: they ride along on the next To
      // send, so a CC-only blacklist gets no button.
      let buttonMessage = hasBlacklistedRecipients
        ? 'Resend to blacklisted recipients'
        : ''

      if (buttonMessage && isRetryWithoutAttachments) {
        buttonMessage += ' without attachments'
      }

      if (isPartialSuccess) {
        throw new PartialStepError({
          name,
          solution,
          kind: 'config',
          partialRetry: {
            buttonMessage,
          },
        })
      }

      throw new StepError({ name, solution, kind: 'config', cause: error })
    }

    case 'RATE-LIMITED': {
      // this will be auto-retried later on
      throw new RetriableError({
        error: httpError?.details ?? errorMessage ?? 'Unknown error',
        delayInMs: 'default',
        delayType: 'queue',
        kind: 'internal',
      })
    }

    case 'INVALID-ATTACHMENT': {
      throw new StepError({
        name: 'Password-protected attachment(s)',
        solution: `Check that the attachment(s) are not password-protected.`,
        kind: 'config',
        cause: error,
      })
    }

    case 'ATTACHMENT-SIZE-EXCEEDED': {
      if (error instanceof Error && error.name === 'EmailSizeExceededError') {
        throw new StepError({
          name: 'Email size exceeded',
          solution: `Check that the whole email, including its body, tables and attachments, does not exceed ${SES_MAX_EMAIL_SIZE_MB}MB.`,
          kind: 'config',
          cause: error,
        })
      }

      throw new StepError({
        name: 'Total attachment size exceeded',
        solution: 'Check that the attachments do not exceed 20MB in total.',
        kind: 'config',
        cause: error,
      })
    }

    case 'INTERMITTENT-ERROR': {
      throw new RetriableError({
        error: httpError?.details ?? errorMessage ?? 'Unknown error',
        delayInMs: 'default',
        delayType: 'step',
        kind: 'third-party',
      })
    }

    case 'ERROR':
    default: {
      // Only Postman's Cloudflare resets retry. SES may accept an email before
      // resetting, so a retry could send it twice.
      if (httpError && errorMessage === 'socket hang up') {
        throw new RetriableError({
          error: `Retrying ${errorMessage}`,
          delayInMs: 'default',
          delayType: 'step',
          kind: 'third-party',
        })
      }

      // NOTE: we keep the INVALID-ATTACHMENT error as Postman may reject
      // attachments that are password-protected
      if (hasInvalidAttachments) {
        const name = 'Invalid attachment(s)'

        const solution = getInvalidAttachmentSolution({
          invalidAttachments,
          showAttachmentsList: true,
        })

        // throw StepError for test runs so that user cannot publish the pipe
        // until the error is fixed
        if ($.execution.testRun) {
          throw new StepError({
            name,
            solution,
            kind: 'config',
            cause: error,
          })
        }

        throw new PartialStepError({
          name,
          solution: invalidAttachmentsSolution,
          kind: 'config',
          partialRetry: { buttonMessage: '' }, // nothing to retry
        })
      }

      throw new StepError({
        name: 'Something went wrong',
        solution:
          'Please contact [Plumber support](https://go.gov.sg/plumber-support) for assistance.',
        kind: getCatchAllKind(error),
        cause: error,
      })
    }
  }
}
