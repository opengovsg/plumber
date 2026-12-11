import { SendEmailCommand } from '@aws-sdk/client-sesv2'
import { MAX_TOTAL_ATTACHMENT_SIZE_BYTES } from '@plumber/shared'
import type { IHttpClient } from '@plumber/types'
import FormData from 'form-data'
import { sortBy } from 'lodash'
import pLimit from 'p-limit'

import appConfig from '@/config/app'
import type HttpError from '@/errors/http'
import StepError from '@/errors/step'
import logger from '@/helpers/logger'
import { incrementMetric } from '@/helpers/metrics'
import { sanitizeEmailHtml } from '@/helpers/sanitize-email-html'
import {
  formatFromAddress,
  getSesClient,
  isSesAttachmentsEnabledForRecipient,
  isSesEnabledForRecipient,
} from '@/helpers/ses-email-helper'
import EmailSuppressionEntry from '@/models/email-suppression-entry'

import {
  AttachmentSizeExceededError,
  EmailSizeExceededError,
} from './attachment-size'
import { buildRawEmail, withRecipient } from './build-raw-mime'
import { SES_MAX_EMAIL_SIZE_BYTES } from './constants'
import type {
  PostmanEmailDataOut,
  PostmanEmailSendStatus,
} from './data-out-validator'
import { getPostmanErrorStatus, getSesErrorStatus } from './throw-errors'

const ENDPOINT = '/v1/transactional/email/send'

interface SendTransactionalEmailResponse {
  id: string
  from: string
  recipient: string
  params: {
    body: string
    from: string
    subject: string
    reply_to: string
  }
  attachments_metadata:
    | {
        fileName: string
        fileSize: number
        hash: string
      }[]
    | null
  status:
    | 'UNSENT'
    | 'ACCEPTED'
    | 'SENT'
    | 'BOUNCED'
    | 'DELIVERED'
    | 'OPENED'
    | 'COMPLAINT'
  error_code: string | null
  error_sub_type: string | null
  created_at: string
  updated_at: string | null
  accepted_at: string | null
  sent_at: string | null
  delivered_at: string | null
  opened_at: string | null
}

interface Email {
  subject: string
  body: string
  senderName: string
  attachments?: { fileName: string; data: Uint8Array }[]
  replyTo?: string
  ccList?: string[]
}

interface PostmanPromiseFulfilled {
  status: 'ACCEPTED'
  recipient: string
  params: Omit<PostmanEmailDataOut, 'status' | 'recipient'>
}

interface PostmanPromiseRejected {
  status: PostmanEmailSendStatus
  recipient: string
  error: unknown
}

const sendViaPostman = async (
  http: IHttpClient,
  recipientEmail: string,
  email: Email,
): Promise<PostmanPromiseFulfilled> => {
  const requestData = new FormData()
  requestData.append('subject', email.subject)
  requestData.append('body', email.body)
  requestData.append('recipient', recipientEmail)
  requestData.append(
    'from',
    `${email.senderName} <${appConfig.postman.fromAddress}>`,
  )
  requestData.append('disable_tracking', 'true')

  if ((email.ccList?.length ?? 0) > 0) {
    requestData.append('cc', JSON.stringify(email.ccList))
  }

  if (email.replyTo) {
    requestData.append('reply_to', email.replyTo)
  }

  for (const attachment of email.attachments ?? []) {
    // IMPORTANT: wrap without copying. Recipients send in parallel, so a copy
    // per recipient multiplies attachment memory by the recipient count.
    requestData.append(
      'attachments',
      Buffer.from(
        attachment.data.buffer,
        attachment.data.byteOffset,
        attachment.data.byteLength,
      ),
      attachment.fileName,
    )
  }

  const response = await http.post<SendTransactionalEmailResponse>(
    ENDPOINT,
    requestData,
    {
      headers: {
        ...requestData.getHeaders(),
        Authorization: `Bearer ${appConfig.postman.apiKey}`,
      },
    },
  )

  const { body, subject, from, reply_to } = response.data.params

  return {
    status: 'ACCEPTED',
    recipient: recipientEmail,
    params: {
      body,
      subject,
      from,
      reply_to,
      ...(email.ccList?.length && { cc: email.ccList }),
    },
  }
}

const SES_RAW_SEND_CONCURRENCY = 3

const sendViaSes = async (
  recipientEmail: string,
  email: Email,
  // CC addresses to actually send to. Suppressed CCs are dropped from the SES
  // call so we don't re-send to known-bad addresses (which would re-bounce and
  // inflate the bounce rate). The full email.ccList is still reported in
  // dataOut below — only the API call is filtered.
  ccAddressesToSend: string[] | undefined,
  // Raw MIME message built once per email (no `To:` header) by
  // sendTransactionalEmails. Always set when email.attachments?.length (that's
  // the caller's contract); the per-recipient `To:` header is added cheaply
  // via withRecipient rather than rebuilding (and re-base64-encoding
  // attachments for) every recipient.
  sharedRawMessage: Buffer | undefined,
): Promise<PostmanPromiseFulfilled> => {
  if (!appConfig.ses.fromAddress) {
    throw new StepError({
      name: 'SES_FROM_ADDRESS environment variable needs to be set!',
      solution:
        'This should not happen. Please contact [Plumber support](https://go.gov.sg/plumber-support) for assistance.',
      kind: 'internal',
    })
  }

  const client = getSesClient()

  // Address sent to SES: display name is RFC 5322-quoted when it contains
  // specials (e.g. a comma) so the header isn't malformed.
  const fromAddress = formatFromAddress(
    email.senderName,
    appConfig.ses.fromAddress,
  )

  // Human-readable form for dataOut — no quoting artifacts shown to the user.
  const displayFrom = `${email.senderName} <${appConfig.ses.fromAddress}>`

  // Logged for rollout visibility — counts/sizes only, never filenames/content.
  const attachmentCount = email.attachments?.length ?? 0

  const totalAttachmentBytes =
    email.attachments?.reduce(
      (sum, attachment) => sum + attachment.data.byteLength,
      0,
    ) ?? 0

  if (email.attachments?.length) {
    // Attachments require a raw MIME message — Content.Simple can't carry them.
    // From/Cc/Reply-To/Subject/body and the transport header all live in the
    // shared MIME; To: is added per recipient below, and the envelope is still
    // set via FromEmailAddress/Destination, matching the Simple path.
    const rawMessage = withRecipient(sharedRawMessage as Buffer, recipientEmail)

    await client.send(
      new SendEmailCommand({
        FromEmailAddress: fromAddress,
        Destination: {
          ToAddresses: [recipientEmail],
          ...(ccAddressesToSend?.length && { CcAddresses: ccAddressesToSend }),
        },
        Content: { Raw: { Data: rawMessage } },
        ...(appConfig.ses.configurationSet && {
          ConfigurationSetName: appConfig.ses.configurationSet,
        }),
      }),
    )
  } else {
    await client.send(
      new SendEmailCommand({
        FromEmailAddress: fromAddress,
        Destination: {
          ToAddresses: [recipientEmail],
          ...(ccAddressesToSend?.length && { CcAddresses: ccAddressesToSend }),
        },
        Content: {
          Simple: {
            Subject: { Data: email.subject, Charset: 'utf-8' },
            Body: {
              // SES sends the body verbatim; sanitise to match the server-side
              // filtering the Postman path gets for free.
              Html: { Data: sanitizeEmailHtml(email.body), Charset: 'utf-8' },
            },
            // Marks the message as sent via the SES direct path (absent =>
            // routed through Postman). Recipient-invisible; for triage only.
            Headers: [{ Name: 'X-Plumber-Transport', Value: 'ses' }],
          },
        },
        ...(email.replyTo && { ReplyToAddresses: [email.replyTo] }),
        ...(appConfig.ses.configurationSet && {
          ConfigurationSetName: appConfig.ses.configurationSet,
        }),
      }),
    )
  }

  incrementMetric('ses.email.sent')

  // TODO: remove this log once the SES rollout is verified and stable.
  logger.info('Postman step email sent via SES', {
    event: 'postman-step-ses-email-sent',
    subject: email.subject,
    from: fromAddress,
    recipient: recipientEmail,
    ccAddressesToSend,
    attachmentCount,
    totalAttachmentBytes,
  })

  return {
    status: 'ACCEPTED',
    recipient: recipientEmail,
    params: {
      body: email.body,
      subject: email.subject,
      from: displayFrom,
      reply_to: email.replyTo,
      ...(email.ccList?.length && { cc: email.ccList }),
    },
  }
}

/**
 * Resolve whether to route via SES for the given recipients. SES is used only
 * when `ses_enabled` is true for every recipient; if the email carries
 * attachments, `ses_attachments_enabled` must also be true for every recipient.
 * Otherwise the batch goes via Postman.
 */
export const resolveSesRouting = async (
  recipients: string[],
  hasAttachments: boolean,
): Promise<boolean> => {
  const sesEnabledPerRecipient = await Promise.all(
    recipients.map(isSesEnabledForRecipient),
  )

  if (!sesEnabledPerRecipient.every(Boolean)) {
    return false
  }

  if (!hasAttachments) {
    return true
  }

  const attachmentsEnabledPerRecipient = await Promise.all(
    recipients.map(isSesAttachmentsEnabledForRecipient),
  )

  return attachmentsEnabledPerRecipient.every(Boolean)
}

export const sendTransactionalEmails = async (
  http: IHttpClient,
  recipients: string[],
  email: Email,
  // Whether to route via SES. Resolved once by the caller (see resolveSesRouting)
  // on the *configured* attachments rather than the post-filter list, so the
  // transport can't flip between runs when filtering strips attachments to zero.
  useSes: boolean,
): Promise<{
  dataOut: PostmanEmailDataOut
  errorStatus?: PostmanEmailSendStatus
  error?: unknown
}> => {
  // Pre-send suppression check (SES path only). CC addresses are included so a
  // blacklisted CC can be dropped from the SES call rather than re-sent to
  // (which would re-bounce and inflate the bounce rate). CC suppression is
  // silent — the full ccList is still reported in dataOut.
  let suppressedSet = new Set<string>()

  if (useSes) {
    const suppressedEmails = await EmailSuppressionEntry.getSuppressedEmails([
      ...recipients,
      ...(email.ccList ?? []),
    ])

    suppressedSet = new Set(suppressedEmails)

    if (suppressedSet.size > 0) {
      logger.info('Suppressed emails filtered out before sending', {
        event: 'pre-send-suppression-check',
        suppressedCount: suppressedSet.size,
        totalRecipients: recipients.length,
      })
    }
  }

  const activeRecipients = recipients.filter((r) => !suppressedSet.has(r))
  // Suppressed CCs are removed from the API call only — dataOut keeps the full
  // ccList (CC status is not tracked per the field's documented behaviour).
  const ccAddressesToSend = email.ccList?.filter((cc) => !suppressedSet.has(cc))

  // Attachments, subject, body, cc and reply-to are identical across
  // recipients — only the `To:` header differs. Build the (potentially large)
  // base64-encoded MIME message once here rather than once per recipient
  // inside sendViaSes; per-recipient `To:` is added cheaply via withRecipient.
  // Any build/size-cap failure is captured and re-thrown inside each
  // recipient's own try/catch below, so per-recipient status/error mapping
  // (e.g. ATTACHMENT-SIZE-EXCEEDED) is unchanged.
  let sharedRawMessage: Buffer | undefined
  let attachmentBuildError: unknown

  if (useSes && email.attachments?.length && activeRecipients.length) {
    const totalAttachmentBytes = email.attachments.reduce(
      (sum, attachment) => sum + attachment.data.byteLength,
      0,
    )

    if (totalAttachmentBytes > MAX_TOTAL_ATTACHMENT_SIZE_BYTES) {
      attachmentBuildError = new AttachmentSizeExceededError()
    } else if (appConfig.ses.fromAddress) {
      try {
        sharedRawMessage = await buildRawEmail({
          from: formatFromAddress(email.senderName, appConfig.ses.fromAddress),
          cc: ccAddressesToSend,
          replyTo: email.replyTo,
          subject: email.subject,
          // Sanitise to match the server-side filtering the Postman path gets free.
          html: sanitizeEmailHtml(email.body),
          attachments: email.attachments,
          headers: { 'X-Plumber-Transport': 'ses' },
        })

        if (sharedRawMessage.byteLength > SES_MAX_EMAIL_SIZE_BYTES) {
          sharedRawMessage = undefined
          attachmentBuildError = new EmailSizeExceededError()
        }
      } catch (error) {
        attachmentBuildError = error
      }
    } else {
      attachmentBuildError = new Error(
        'SES_FROM_ADDRESS environment variable needs to be set!',
      )
    }
  }

  // Logged once here (not per recipient below) since the same build error
  // applies identically to every active recipient. AttachmentSizeExceededError
  // is an expected/known outcome (user's attachments are just too big), so it's
  // not logged — only genuine build failures (e.g. buildRawEmail throwing) are.
  if (
    useSes &&
    attachmentBuildError &&
    !(attachmentBuildError instanceof AttachmentSizeExceededError) &&
    !(attachmentBuildError instanceof EmailSizeExceededError)
  ) {
    logger.error('Email send failed via SES', {
      event: 'postman-step-ses-email-failed',
      recipients: activeRecipients,
      errorName:
        attachmentBuildError instanceof Error
          ? attachmentBuildError.name
          : undefined,
      errorMessage:
        attachmentBuildError instanceof Error
          ? attachmentBuildError.message
          : String(attachmentBuildError),
    })
  }

  // Each in-flight raw SES send copies the whole MIME message, and the SDK
  // base64-encodes it again, so memory grows with parallel sends.
  const limit = pLimit(sharedRawMessage ? SES_RAW_SEND_CONCURRENCY : Infinity)

  const promises = activeRecipients.map((recipientEmail) =>
    limit(async () => {
      try {
        if (useSes) {
          if (attachmentBuildError) {
            throw attachmentBuildError
          }

          return await sendViaSes(
            recipientEmail,
            email,
            ccAddressesToSend,
            sharedRawMessage,
          )
        }

        return await sendViaPostman(http, recipientEmail, email)
      } catch (error) {
        // attachmentBuildError is already logged once above; only log genuine
        // per-recipient send failures here to avoid logging it once per recipient.
        if (useSes && error !== attachmentBuildError) {
          logger.error('Email send failed via SES', {
            event: 'postman-step-ses-email-failed',
            recipient: recipientEmail,
            errorName: error instanceof Error ? error.name : undefined,
            // The AWS error message is the actual reason (e.g. unverified
            // identity, malformed address/header). e.message is non-enumerable,
            // so it must be logged explicitly — `error: e` alone drops it.
            errorMessage:
              error instanceof Error ? error.message : String(error),
            httpStatus: (error as { $metadata?: { httpStatusCode?: number } })
              ?.$metadata?.httpStatusCode,
          })
        }

        throw {
          status: useSes
            ? getSesErrorStatus(error)
            : getPostmanErrorStatus(error),
          recipient: recipientEmail,
          error,
        } satisfies PostmanPromiseRejected
      }
    }),
  )

  const results = await Promise.allSettled(promises)
  const status: PostmanEmailSendStatus[] = []
  const recipient: string[] = []
  let params: Omit<PostmanEmailDataOut, 'status' | 'recipient'> | undefined
  const errors: PostmanPromiseRejected[] = []

  // Merge suppressed entries and send results back into input order so
  // dataOut.status[i] / dataOut.recipient[i] stay positionally aligned with
  // the original recipients list (retry logic relies on this).
  let resultIdx = 0
  recipients.forEach((recipientEmail) => {
    if (suppressedSet.has(recipientEmail)) {
      status.push('BLACKLISTED')
      recipient.push(recipientEmail)
      errors.push({
        status: 'BLACKLISTED',
        recipient: recipientEmail,
        error: {
          message: 'Email address is in suppression list',
        } as HttpError,
      })

      return
    }

    const result = results[resultIdx++]

    if (result.status === 'fulfilled') {
      status.push(result.value.status)
      recipient.push(result.value.recipient)

      if (!params) {
        // params will be same for all successful recipients
        //  so we store the first params only
        params = result.value.params
      }
    } else {
      status.push(result.reason.status)
      recipient.push(result.reason.recipient)
      errors.push(result.reason)
    }
  })

  /**
   * Since we can only return one error per postman step, we have to select in terms of priority:
   * 1. RATE-LIMITED (so we can auto-retry)
   * 2. INVALID-ATTACHMENT (probably all recipients should fail)
   * 3. ATTACHMENT-SIZE-EXCEEDED (probably all recipients should fail)
   * 4. INTERMITTENT-ERROR (some recipients failed, auto-retry)
   * 5. ERROR (probably all recipients should fail)
   * 6. BLACKLISTED (blacklisted errors are returned even if there are other errors like invalid attachment)
   */
  const sortedErrors = sortBy(errors, (error) =>
    [
      'RATE-LIMITED',
      'INVALID-ATTACHMENT',
      'ATTACHMENT-SIZE-EXCEEDED',
      'INTERMITTENT-ERROR',
      'ERROR',
      'BLACKLISTED',
    ].indexOf(error.status),
  )

  const dataOut = {
    status,
    recipient,
    ...params,
  } satisfies PostmanEmailDataOut

  return {
    dataOut,
    error: sortedErrors.length ? sortedErrors[0].error : undefined,
    errorStatus: sortedErrors.length ? sortedErrors[0].status : undefined,
  }
}
