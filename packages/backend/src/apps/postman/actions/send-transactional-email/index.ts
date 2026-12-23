import {
  MAX_TABLE_VARIABLE_BYTES_PER_STEP,
  MAX_TABLE_VARIABLE_COLUMNS,
  MAX_TABLE_VARIABLE_ROWS,
  MAX_TOTAL_ATTACHMENT_SIZE_MB,
  SES_BLOCKED_EXTENSIONS,
} from '@plumber/shared'
import type {
  IGlobalVariable,
  IJSONArray,
  IRawAction,
  TestRunStepMetadata,
} from '@plumber/types'
import type { ZodSafeParseError } from 'zod'
import { z } from 'zod'
import { fromZodError } from 'zod-validation-error'

import StepError from '@/errors/step'
import {
  isTableLimitExceeded,
  isTableVariableMarker,
} from '@/helpers/compute-parameters'
import { getLdFlagValue } from '@/helpers/launch-darkly'
import logger from '@/helpers/logger'
import type Step from '@/models/step'

import {
  POSTMAN_ACCEPTED_EXTENSIONS,
  POSTMAN_MAX_ATTACHMENT_COUNT,
} from '../../common/constants'
import { dataOutSchema } from '../../common/data-out-validator'
import {
  resolveSesRouting,
  sendTransactionalEmails,
} from '../../common/email-helper'
import {
  COMBINED_SEND_FLAG,
  SEND_MODE_KEY,
  SendMode,
  transactionalEmailFields,
  transactionalEmailSchema,
  validateTransactionalEmailStepParameters,
} from '../../common/parameters'
import type { AttachmentExtensionPolicy } from '../../common/parameters-helper'
import {
  filterAttachments,
  getDefaultReplyTo,
} from '../../common/parameters-helper'
import { sendBlacklistEmail } from '../../common/send-blacklist-email'
import { sendInvalidAttachmentsEmail } from '../../common/send-invalid-attachments-email'
import { throwPostmanStepError } from '../../common/throw-errors'
import getDataOutMetadata from './get-data-out-metadata'

const sendEmailTestRunMetadataSchema = z
  .object({ useConfiguredEmails: z.boolean().optional() })
  .default({ useConfiguredEmails: false })

const action: IRawAction = {
  name: 'Send email',
  key: 'sendTransactionalEmail',
  description: 'Sends an email using Postman',
  arguments: transactionalEmailFields,
  validateStepParameters: validateTransactionalEmailStepParameters,

  preprocessVariable(key: string, value: unknown) {
    // Handle table variable markers - convert to HTML table
    if (isTableVariableMarker(value)) {
      // Only allow table rendering in the body field
      if (key !== 'body') {
        logger.warn('Table variable used in unsupported field', {
          event: 'table-variable-unsupported-field',
          field: key,
        })

        return ''
      }

      const result = value.renderer.render(value.data, value.selectedColumnIds)

      if (result.success === false) {
        logger.warn('Table variable failed to render', {
          event: 'table-variable-render-failed',
          error: result.error,
          message: result.message,
        })

        return ''
      }

      return result.html
    }

    // Return unchanged for non-table values
    return value
  },

  doesFileProcessing: (step: Step) =>
    Boolean(
      step.parameters.attachments &&
      (step.parameters.attachments as IJSONArray).length > 0,
    ),

  getDataOutMetadata,

  async run($) {
    return sendEmail($)
  },

  async testRun($, testRunMetadata) {
    return sendEmail($, testRunMetadata)
  },
}

const notifyInvalidAttachments = async ({
  $,
  defaultSendEmailParams,
  invalidAttachments,
  submissionId,
  isPartialRetry,
  isRetryWithoutAttachments,
}: {
  $: IGlobalVariable
  defaultSendEmailParams: {
    flowId: string
    flowName: string
    userEmail: string
    executionId: string
  }
  invalidAttachments: string[]
  submissionId: string | null
  isPartialRetry: boolean
  isRetryWithoutAttachments: boolean
}): Promise<void> => {
  const hasInvalidAttachments = invalidAttachments.length > 0

  /**
   * Send invalid attachments notification email
   * Do not send on partial retry as we would have already sent this once with the blacklist email
   * Do not send on retry when removing all attachments
   */
  if (
    hasInvalidAttachments &&
    !isPartialRetry &&
    !$.execution.testRun &&
    !isRetryWithoutAttachments &&
    submissionId
  ) {
    await sendInvalidAttachmentsEmail({
      ...defaultSendEmailParams,
      invalidAttachments,
      submissionId,
    })

    logger.warn({
      message: 'Invalid attachments',
      flowId: $.flow.id,
      executionId: $.execution.id,
      invalidAttachments: invalidAttachments.join(', '),
    })
  }
}

const getSendEmailParams = (
  $: IGlobalVariable,
  testRunMetadata?: TestRunStepMetadata,
) => {
  const {
    subject,
    body,
    destinationEmail,
    destinationEmailCc,
    senderName,
    replyTo,
    attachments: savedAttachments,
    [SEND_MODE_KEY]: sendMode,
  } = $.step.parameters

  // The editor saves [], but the API and MCP tools can save null.
  const attachments = savedAttachments ?? []

  // Production runs must always use the configured recipients. `useConfiguredEmails`
  // is only consulted on test runs, where the default is to redirect to the test
  // runner's own email so test sends never spam unrelated configured addresses.
  if (!$.execution.testRun) {
    return {
      subject,
      body,
      destinationEmail,
      destinationEmailCc,
      senderName,
      replyTo,
      attachments,
      sendMode,
    }
  }

  const parsed = sendEmailTestRunMetadataSchema.safeParse(testRunMetadata)

  const useConfiguredEmails = parsed.success
    ? (parsed.data.useConfiguredEmails ?? false)
    : false

  if (!$.user) {
    throw new StepError({
      name: 'Test run is missing the triggering user',
      solution:
        'This should not happen. Please contact [Plumber support](https://go.gov.sg/plumber-support) for assistance.',
      kind: 'internal',
    })
  }

  return {
    subject,
    body,
    destinationEmail: useConfiguredEmails
      ? destinationEmail
      : ($.loggedInUser ?? $.user).email,
    destinationEmailCc: useConfiguredEmails ? destinationEmailCc : undefined,
    senderName,
    replyTo,
    attachments,
    sendMode,
  }
}

const sendEmail = async (
  $: IGlobalVariable,
  testRunMetadata?: TestRunStepMetadata,
) => {
  if (!$.user) {
    throw new StepError({
      name: 'Flow is missing an owner',
      solution:
        'This should not happen. Please contact [Plumber support](https://go.gov.sg/plumber-support) for assistance.',
      kind: 'internal',
    })
  }

  const {
    subject,
    body,
    destinationEmail,
    destinationEmailCc,
    senderName,
    replyTo,
    attachments,
    sendMode,
  } = getSendEmailParams($, testRunMetadata)

  if (isTableLimitExceeded($.step.parameters)) {
    throw new StepError({
      name: 'Tables in this email are too large',
      solution: `Each table can have up to ${MAX_TABLE_VARIABLE_COLUMNS} columns and ${MAX_TABLE_VARIABLE_ROWS} rows. All tables in one email can add up to ${MAX_TABLE_VARIABLE_BYTES_PER_STEP / (1024 * 1024)} MB. Remove columns or rows, or shorten long cell values, then try again.`,
      kind: 'config',
    })
  }

  const result = transactionalEmailSchema.safeParse({
    [SEND_MODE_KEY]: sendMode,
    destinationEmail,
    destinationEmailCc,
    senderName,
    subject,
    body,
    replyTo: replyTo || (await getDefaultReplyTo($.flow.id)),
    attachments,
  })

  if (!result.success) {
    const validationError = fromZodError(
      (result as ZodSafeParseError<unknown>).error,
    )

    const fieldName = validationError.details[0].path[0]
    const stepErrorName = validationError.details[0].message

    const isAttachmentNotStoredError =
      fieldName === 'attachments' && stepErrorName.includes('not a S3 ID')

    const stepErrorSolution = isAttachmentNotStoredError
      ? 'This attachment was not stored in the last submission. Please make a new submission with attachments to successfully configure this pipe.'
      : 'Reconfigure the invalid field and try again.'

    throw new StepError({
      name: stepErrorName,
      solution: stepErrorSolution,
      kind: 'config',
    })
  }

  // Kill switch for combined mode. Serving the flag as false routes every
  // combined step back to one email per recipient without touching stored
  // steps. The fallback keeps combined on if LaunchDarkly is unreachable.
  const combinedEnabled = await getLdFlagValue(
    COMBINED_SEND_FLAG,
    $.user.email,
    true,
  )

  const effectiveSendMode: SendMode =
    result.data[SEND_MODE_KEY] === 'combined' && !combinedEnabled
      ? 'individual'
      : result.data[SEND_MODE_KEY]

  if (effectiveSendMode !== result.data[SEND_MODE_KEY]) {
    logger.warn('Combined send disabled, sending individually', {
      event: 'postman-combined-send-mismatch',
      flowId: $.flow.id,
      stepId: $.step.id,
      executionId: $.execution.id,
    })
  }

  let recipientsToSend = result.data.destinationEmail

  /**
   * Logic to handle retries here:
   * We dont want to send the email to the same recipient again if it has been sent before
   */
  const lastExecutionStep = await $.getLastExecutionStep({
    sameExecution: true,
    iteration: Number($.metadata?.iteration) || undefined,
  })

  /**
   * If dataOut is set and valid, it means the last step was at least successful for one recipient
   */
  const prevDataOutParseResult = dataOutSchema.safeParse(
    lastExecutionStep?.dataOut,
  )

  const isPartialRetry = Boolean(
    prevDataOutParseResult.success &&
    lastExecutionStep?.errorDetails &&
    // Don't do partial retry in test runs! always send to all recipients
    !$.execution.testRun,
  )

  // CCs are not filtered here. They receive every email sent to a To recipient,
  // retries included, so they keep a copy of each for audit.
  if (isPartialRetry && prevDataOutParseResult.success) {
    const { status, recipient } = prevDataOutParseResult.data
    recipientsToSend = recipient.filter(
      (_: string, i: number) => status[i] !== 'ACCEPTED',
    )
  }

  // Resolve the transport once, on the configured attachments and the actual
  // send recipients. This single decision drives both the file-type policy (SES
  // accepts everything except its executable block-list; Postman keeps its
  // narrower allow-list) and the send itself, so the transport can't flip if
  // filtering later strips every attachment.
  const useSes = await resolveSesRouting(
    recipientsToSend,
    result.data.attachments.length > 0,
  )

  const extensionPolicy: AttachmentExtensionPolicy = useSes
    ? { mode: 'block', extensions: SES_BLOCKED_EXTENSIONS }
    : { mode: 'allow', extensions: POSTMAN_ACCEPTED_EXTENSIONS }

  const {
    attachmentFiles,
    invalidAttachments,
    submissionId,
    isRetryWithoutAttachments,
    limitExceeded,
  } = await filterAttachments({
    $,
    attachmentsList: result.data.attachments,
    isPartialRetry,
    lastExecutionStep: lastExecutionStep ?? null,
    extensionPolicy,
    // Postman's API limit. SES limits the email by size instead.
    maxAttachmentCount: useSes ? undefined : POSTMAN_MAX_ATTACHMENT_COUNT,
  })

  const defaultSendEmailParams = {
    flowId: $.flow.id,
    flowName: $.flow.name,
    userEmail: $.user.email,
    executionId: $.execution.id,
  }

  const notifyInvalidAttachmentsParams = {
    $,
    defaultSendEmailParams,
    invalidAttachments,
    submissionId,
    isPartialRetry,
    isRetryWithoutAttachments,
  }

  // No recipients means nothing is sent, so no limit can apply.
  const hasRecipients = recipientsToSend.length > 0

  if (limitExceeded === 'totalSize' && hasRecipients) {
    await notifyInvalidAttachments(notifyInvalidAttachmentsParams)
    throw new StepError({
      name: 'Total attachment size exceeded',
      solution: `Check that the attachments do not exceed ${MAX_TOTAL_ATTACHMENT_SIZE_MB}MB in total.`,
      kind: 'config',
    })
  }

  // Plumber picks the route, so a step within the editor's limit can still
  // land on Postman. That makes this an internal failure, not a config one.
  if (limitExceeded === 'attachmentCount' && hasRecipients) {
    await notifyInvalidAttachments(notifyInvalidAttachmentsParams)
    throw new StepError({
      name: 'Too many attachments',
      solution: `This email can send at most ${POSTMAN_MAX_ATTACHMENT_COUNT} attachments right now. Remove some attachments and try again.`,
      kind: 'internal',
    })
  }

  const { dataOut, blacklistedCcs, error, errorStatus } =
    await sendTransactionalEmails(
      $.http,
      recipientsToSend,
      {
        subject: result.data.subject,
        // this is to make sure there's at least some content for every new line
        // so on the email client the new line will have some height and show up
        body: result.data.body.replaceAll(
          /(<p\s?((style=")([a-zA-Z0-9:;.\s()\-,]*)("))?>)\s*(<\/p>)/g,
          '<p style="margin: 0">&nbsp;</p>',
        ),
        ccList: result.data.destinationEmailCc,
        replyTo: result.data.replyTo,
        senderName: result.data.senderName,
        attachments: attachmentFiles,
        sendMode: effectiveSendMode,
      },
      useSes,
    )

  /**
   * Patch the status of the recipients that were sent in the previous execution
   */
  if (isPartialRetry && prevDataOutParseResult.success) {
    const prevDataOut = prevDataOutParseResult.data

    const updatedStatus = prevDataOut.status.map((oldStatus, i) => {
      const correspondingRecipient = prevDataOut.recipient[i]

      if (recipientsToSend.includes(correspondingRecipient)) {
        return dataOut.status[recipientsToSend.indexOf(correspondingRecipient)]
      }

      return oldStatus
    })

    dataOut.status = updatedStatus
    dataOut.recipient = prevDataOut.recipient
  }

  // Postman takes one recipient per call, so combined mode needs SES.
  dataOut.sendMode =
    useSes && effectiveSendMode === 'combined' ? 'combined' : 'individual'

  /**
   * If at least one succeeds, we will allow the execution step to succeed and execution to continue.
   */
  const hasAtLeastOneSuccess = dataOut.status.some(
    (status) => status === 'ACCEPTED',
  )

  if (hasAtLeastOneSuccess) {
    $.setActionItem({
      raw: {
        ...dataOut,
      },
    })
  }

  const blacklistedRecipients = dataOut.recipient.filter(
    (_, i) => dataOut.status[i] === 'BLACKLISTED',
  )

  /**
   * Send blacklist notification email if any
   * If there are any invalid attachments, it will be included in this email
   */
  if (
    (blacklistedRecipients.length > 0 || blacklistedCcs.length > 0) &&
    !$.execution.testRun
  ) {
    try {
      // The removal form and the notification treat every address alike, so
      // CCs are merged in here rather than threaded through as a second list.
      await sendBlacklistEmail({
        ...defaultSendEmailParams,
        blacklistedRecipients: [...blacklistedRecipients, ...blacklistedCcs],
      })
    } catch (error_) {
      logger.error(error_)
      logger.error({
        message: 'Error sending blacklist email',
        flowId: $.flow.id,
        executionId: $.execution.id,
        blacklistedRecipients,
        blacklistedCcs,
        error: error_,
      })
    }
  }

  await notifyInvalidAttachments(notifyInvalidAttachmentsParams)

  /**
   * If there's any rate-limit error, we will throw the rate-limit error
   * else we just throw the first error we encounter
   */
  if ((error && errorStatus) || invalidAttachments.length > 0) {
    throwPostmanStepError({
      $,
      status: errorStatus,
      error,
      isPartialSuccess: hasAtLeastOneSuccess || invalidAttachments.length > 0,
      blacklistedRecipients,
      blacklistedCcs,
      invalidAttachments,
      isRetryWithoutAttachments,
    })
  }
}

export default action
