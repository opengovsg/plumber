import type { IGlobalVariable, IJSONValue, StepErrorKind } from '@plumber/types'
import type { AxiosError } from 'axios'
import axios from 'axios'
import FormData from 'form-data'
import { z } from 'zod'

import HttpError, { isNetworkError } from '@/errors/http'
import StepError from '@/errors/step'
import logger from '@/helpers/logger'
import {
  COMMON_S3_BUCKET,
  getObjectFromS3Id,
  MAX_FILE_SIZE,
  putObject,
} from '@/helpers/s3'

import { GATHER_FILE_API_UPLOAD_URL } from './constants'

export const attachmentsSchema = z.record(
  z.string(),
  z.object({
    name: z.string().min(1),
    mimeType: z.string().min(1),
    size: z.number(),
    s3Id: z.string().min(1).optional(),
  }),
)

// GatherSG's file-api rejects uploads past this count per field.
export const MAX_ATTACHMENTS_PER_FIELD = 10

type ParsedAttachment = z.infer<typeof attachmentsSchema>[string]

type EnrichedAttachment = ParsedAttachment & { s3Id: string }

export type ProcessedAttachment = EnrichedAttachment & {
  attachmentUuid: string
}

const getAttachmentDownloadFailureKind = (error: unknown): StepErrorKind => {
  if (!(error instanceof HttpError)) {
    return 'internal'
  }

  const status = error.response?.status

  if (status === undefined) {
    return isNetworkError(error) ? 'third-party' : 'internal'
  }

  if (status === 401 || status === 403) {
    return 'config'
  }

  return status >= 500 ? 'third-party' : 'internal'
}

const downloadAndStoreAttachmentInS3 = async (
  $: IGlobalVariable,
  caseUuid: IJSONValue,
  attachmentUuid: string,
  attachment: ParsedAttachment,
): Promise<string> => {
  try {
    // NOTE: there should not be any instance where there is no execution id
    // we skip saving attachments if there is no execution id as it becomes useless
    if (!$.execution.id) {
      logger.error(
        `Failed to process attachment ${attachmentUuid} for case ${caseUuid}:`,
        'Missing execution id',
      )
      throw new Error('Failed to store attachments')
    }

    const filename = attachment.name

    if (attachment.size > MAX_FILE_SIZE) {
      const sizeText = MAX_FILE_SIZE / (1024 * 1024)
      throw new StepError({
        name: `Attachment ${filename} exceeds maximum size of ${sizeText}MB`,
        solution: `Please check that your case attachments do not exceed ${sizeText}MB.`,
        kind: 'config',
      })
    }

    const { data: attachmentBinary } = await $.http.get(
      '/cases/:caseUuid/attachments/:attachmentUuid',
      {
        responseType: 'arraybuffer',
        urlPathParams: {
          caseUuid,
          attachmentUuid,
        },
      },
    )

    const objectKey = `${$.execution.id}/${$.step.appKey}/${String(
      caseUuid,
    )}/${attachmentUuid}/${filename}`

    const s3Id = await putObject({
      bucket: COMMON_S3_BUCKET,
      objectKey,
      body: attachmentBinary,
      metadata: {
        flowId: String($.flow.id),
        stepId: String($.step.id),
        executionId: String($.execution.id),
        caseUuid: String(caseUuid),
        attachmentUuid,
      },
    })

    return s3Id
  } catch (error) {
    logger.error(
      `Failed to process attachment ${attachmentUuid} for case ${caseUuid}`,
      {
        event: 'gathersg-process-attachment-failed',
        errorName: error instanceof Error ? error.name : typeof error,
        errorMessage: error instanceof Error ? error.message : String(error),
        caseUuid,
        attachmentUuid,
      },
    )

    if (error instanceof StepError) {
      throw error
    }

    throw new StepError({
      name: `Failed to process attachment ${attachmentUuid} for case ${caseUuid}`,
      solution:
        'Please check that your case attachments are accessible and try again.',
      kind: getAttachmentDownloadFailureKind(error),
      cause: error instanceof HttpError ? error : undefined,
    })
  }
}

export const processAttachments = async (
  $: IGlobalVariable,
  caseUuid: IJSONValue,
  attachments: Record<string, unknown>,
): Promise<ProcessedAttachment[]> => {
  if (!attachments) {
    return []
  }

  const parsedAttachments = attachmentsSchema.safeParse(attachments)

  if (!parsedAttachments.success) {
    // internal: only an Ownself Gather API change breaks this, and Plumber owns keeping up with it.
    throw new StepError({
      name: `Invalid attachments: ${parsedAttachments.error.message}`,
      solution:
        'Please check that your case attachments are accessible and try again.',
      kind: 'internal',
    })
  }

  return await Promise.all(
    Object.entries(parsedAttachments.data).map(
      async ([attachmentUuid, attachment]) => {
        const s3Id = await downloadAndStoreAttachmentInS3(
          $,
          caseUuid,
          attachmentUuid,
          attachment,
        )

        return { attachmentUuid, ...attachment, s3Id }
      },
    ),
  )
}

export interface GatherUploadedFile {
  uuid: string
  name: string
  mimeType: string
  size: number
  expireAt: string
}

/**
 * Step 1 of the upload handshake: mint a per-field upload token via the CMS API
 * (x-api-key + CMS base through the addAuthHeader beforeRequest hook).
 */
export const generateUploadToken = async (
  $: IGlobalVariable,
  { field, type, caseUuid }: { field: string; type: string; caseUuid: string },
): Promise<string> => {
  const { data } = await $.http.post<{ data: { token: string } }>(
    '/cases/upload/token',
    { field, type, uuid: caseUuid },
  )

  const token = data?.data?.token

  if (!token) {
    // internal: only an Ownself Gather API change breaks this, and Plumber owns keeping up with it.
    throw new StepError({
      name: 'Ownself Gather did not return an upload token',
      solution:
        'Please try again. If this persists, check that your Ownself Gather API key is valid.',
      kind: 'internal',
    })
  }

  return token
}

/**
 * Step 2 of the upload handshake: upload one file to the File API with the
 * bearer token. Uses a standalone axios call because the File API has a
 * different base + Bearer auth than the app's $.http client.
 */
export const uploadFileToGather = async (
  token: string,
  file: { name: string; data: Uint8Array },
): Promise<GatherUploadedFile> => {
  const form = new FormData()
  form.append('file', Buffer.from(file.data), file.name)

  try {
    const { data } = await axios.post<{ data: GatherUploadedFile }>(
      GATHER_FILE_API_UPLOAD_URL,
      form,
      {
        headers: {
          ...form.getHeaders(),
          Authorization: `Bearer ${token}`,
        },
        // Disable axios' default body-size guard; per-file size is already
        // bounded by MAX_FILE_SIZE before we reach this point.
        maxBodyLength: Infinity,
        maxContentLength: Infinity,
      },
    )

    return data.data
  } catch (error) {
    // Normalize to HttpError so the action's catch can map it consistently.
    throw new HttpError(error as AxiosError)
  }
}

/**
 * Upload the files for one target attachment field: fetch each file from S3
 * (flow-ownership + virus-scan enforced by getObjectFromS3Id), enforce the
 * shared MAX_FILE_SIZE, mint a single token for the field, upload each file,
 * and return the resulting file uuids in order.
 */
export const uploadCaseAttachments = async ({
  $,
  caseUuid,
  field,
  fieldType,
  s3Ids,
}: {
  $: IGlobalVariable
  caseUuid: string
  field: string
  fieldType: string
  s3Ids: string[]
}): Promise<string[]> => {
  if (!s3Ids.length) {
    return []
  }

  if (s3Ids.length > MAX_ATTACHMENTS_PER_FIELD) {
    throw new StepError({
      name: `Field ${field} has ${s3Ids.length} attachments, exceeding the maximum of ${MAX_ATTACHMENTS_PER_FIELD}`,
      solution: `Please check that your case attachments do not exceed ${MAX_ATTACHMENTS_PER_FIELD} files per field.`,
      kind: 'config',
    })
  }

  const files = await Promise.all(
    s3Ids.map(async (s3Id) => {
      const obj = await getObjectFromS3Id(s3Id, { flowId: $.flow.id })

      if (obj.data.byteLength > MAX_FILE_SIZE) {
        const sizeText = MAX_FILE_SIZE / (1024 * 1024)
        throw new StepError({
          name: `Attachment ${obj.name} exceeds maximum size of ${sizeText}MB`,
          solution: `Please check that your case attachments do not exceed ${sizeText}MB.`,
          kind: 'config',
        })
      }

      return obj
    }),
  )

  // One token is minted per field and reused for all of that field's files
  // (the upload API accepts multiple files per token). Confirm against the
  // live API if multi-file uploads to a single field ever start failing.
  const token = await generateUploadToken($, {
    field,
    type: fieldType,
    caseUuid,
  })

  const uuids: string[] = []

  // Upload sequentially to avoid concurrent uploads racing on the same token.
  for (const file of files) {
    const uploaded = await uploadFileToGather(token, file)
    uuids.push(uploaded.uuid)
  }

  return uuids
}
