import { MAX_TOTAL_ATTACHMENT_SIZE_BYTES } from '@plumber/shared'
import type {
  IExecutionStep,
  IGlobalVariable,
  IJSONObject,
} from '@plumber/types'
import { uniq } from 'lodash'

import type { S3ObjectHead } from '@/helpers/s3'
import { COMMON_S3_BUCKET, headObjectFromS3Id } from '@/helpers/s3'
import Flow from '@/models/flow'

export type AttachmentExtensionPolicy =
  | { mode: 'allow'; extensions: readonly string[] }
  | { mode: 'block'; extensions: readonly string[] }

/**
 * Whether an attachment's extension is permitted under the given policy.
 * `allow` mode (Postman): permitted only if the extension is in the list.
 * `block` mode (SES): permitted unless the extension is in the list; a file with
 * no extension is permitted (SES accepts it, and the malware scan still gates).
 */
const isExtensionAllowed = (
  fileType: string | undefined,
  policy: AttachmentExtensionPolicy,
): boolean => {
  if (!fileType) {
    // No extension: allowed under a block-list (SES), rejected under an allow-list.
    return policy.mode === 'block'
  }

  return policy.mode === 'allow'
    ? policy.extensions.includes(fileType)
    : !policy.extensions.includes(fileType)
}

export const getDefaultReplyTo = async (flowId: string): Promise<string> => {
  const flow = await Flow.query()
    .findById(flowId)
    .withGraphFetched({ user: true })
    .throwIfNotFound()

  return flow.user.email
}

export interface FilterAttachmentsResult {
  attachmentFiles: { fileName: string; data: Uint8Array }[]
  invalidAttachments: string[]
  submissionId: string | null
  isRetryWithoutAttachments: boolean
  limitExceeded: 'attachmentCount' | 'totalSize' | null
}

export const filterAttachments = async ({
  $,
  attachmentsList,
  isPartialRetry,
  lastExecutionStep,
  extensionPolicy,
  maxAttachmentCount,
}: {
  $: IGlobalVariable
  attachmentsList: string[]
  isPartialRetry: boolean
  lastExecutionStep: IExecutionStep | null
  extensionPolicy: AttachmentExtensionPolicy
  maxAttachmentCount?: number
}): Promise<FilterAttachmentsResult> => {
  let submissionId: string | null = null
  const invalidAttachments: string[] = []
  const attachmentFiles: { fileName: string; data: Uint8Array }[] = []

  const errorName = lastExecutionStep?.errorDetails?.name

  const partialRetryButtonMessage = (
    lastExecutionStep?.errorDetails?.partialRetry as IJSONObject
  )?.buttonMessage

  /**
   * NOTE: there are different scenarios where we should retry without attachments:
   * 1. Password-protected attachment(s)
   *    Postman does not tell us reliably which attachment(s) are password-protected
   *    so we remove all attachments instead.
   *
   * 2. Unsupported attachment file type
   *    This is the old error code that is thrown when there are unsupported or password-protected attachments.
   *    We remove all attachments when retrying old executions to avoid having to retry twice in the event
   *    that there are password-protected attachments, which will cause another failure.
   *
   * 3. isPartialRetry and Resend to blacklisted recipients without attachments
   *    This is to handle executions that failed due to invalid attachments and had blacklisted recipients.
   *    Upon retry, the execution runs without attachments, but the blacklisted recipient still exists.
   *    In such scenarios, we show the partial retry button with 'Resend to blacklisted recipients without attachments',
   *    and use this to tell the worker to remove all attachments.
   *
   * All of these are retry behaviours for real executions. Test runs (check
   * step) must never auto-strip: `errorName` there comes from the *previous*
   * check-step run, so without this guard re-clicking "check step" ping-pongs
   * between stripping every attachment and re-including them. `isPartialRetry`
   * is already gated on !testRun; gate the error-name conditions the same way.
   */
  const isRetryWithoutAttachments =
    !$.execution.testRun &&
    (errorName === 'Password-protected attachment(s)' ||
      errorName === 'Unsupported attachment file type' ||
      (isPartialRetry &&
        partialRetryButtonMessage ===
          'Resend to blacklisted recipients without attachments'))

  // We verify the flowId here to ensure that the attachment is from the same flow and not
  // maliciously/ manually injected by another user who does not have access to this attachment
  const heads = await Promise.all(
    uniq(attachmentsList ?? []).map(async (attachment) => ({
      attachment,
      obj: await headObjectFromS3Id(attachment, { flowId: $.flow.id }),
    })),
  )

  const toRead: S3ObjectHead[] = []

  for (const { attachment, obj } of heads) {
    const fileName = obj.name
    const fileType = obj.name.split('.').pop()?.toLowerCase()

    if (isRetryWithoutAttachments) {
      invalidAttachments.push(fileName)
      continue
    }

    if (isExtensionAllowed(fileType, extensionPolicy)) {
      toRead.push(obj)
    } else {
      invalidAttachments.push(fileName)

      if (submissionId === null) {
        submissionId = attachment.slice(
          `s3:${COMMON_S3_BUCKET}:`.length,
          attachment.indexOf('/', `s3:${COMMON_S3_BUCKET}:`.length),
        )
      }
    }
  }

  // Limits are checked before reading any body, and returned rather than
  // thrown, so the caller can still report the invalid attachments found above.
  if (maxAttachmentCount !== undefined && toRead.length > maxAttachmentCount) {
    return {
      attachmentFiles: [],
      invalidAttachments,
      submissionId,
      isRetryWithoutAttachments,
      limitExceeded: 'attachmentCount',
    }
  }

  // An unknown size counts as too large.
  const totalSizeInBytes = toRead.reduce(
    (sum, obj) => sum + (obj.sizeInBytes ?? Infinity),
    0,
  )

  if (totalSizeInBytes > MAX_TOTAL_ATTACHMENT_SIZE_BYTES) {
    return {
      attachmentFiles: [],
      invalidAttachments,
      submissionId,
      isRetryWithoutAttachments,
      limitExceeded: 'totalSize',
    }
  }

  attachmentFiles.push(
    ...(await Promise.all(
      toRead.map(async (obj) => ({
        fileName: obj.name,
        data: await obj.read(),
      })),
    )),
  )

  if (isRetryWithoutAttachments) {
    return {
      attachmentFiles: [],
      invalidAttachments,
      submissionId,
      isRetryWithoutAttachments,
      limitExceeded: null,
    }
  }

  return {
    attachmentFiles,
    invalidAttachments,
    submissionId,
    isRetryWithoutAttachments,
    limitExceeded: null,
  }
}
