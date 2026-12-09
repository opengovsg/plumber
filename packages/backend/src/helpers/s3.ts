import type {
  GetObjectCommandInput,
  GetObjectCommandOutput,
  ObjectIdentifier,
  PutObjectCommandInput,
} from '@aws-sdk/client-s3'
import {
  DeleteObjectsCommand,
  GetObjectCommand,
  GetObjectTaggingCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3'
import type { PresignedPost } from '@aws-sdk/s3-presigned-post'
import { createPresignedPost } from '@aws-sdk/s3-presigned-post'
import { MAX_ATTACHMENT_FILE_SIZE_BYTES } from '@plumber/shared'

import appConfig from '@/config/app'
import StepError from '@/errors/step'

export const COMMON_S3_BUCKET = appConfig.s3CommonBucket
export const COMMON_S3_MOCK_FOLDER_PREFIX = `s3:${COMMON_S3_BUCKET}:mock/`

const MALWARE_SCAN_TAG_KEY = 'GuardDutyMalwareScanStatus'
const ATTACHMENT_TYPE_TAG_KEY = 'AttachmentType'

export const ATTACHMENT_TYPE = {
  TRANSITIVE: 'transitive',
  TEST: 'test',
  MANUAL: 'manual',
} as const

export const buildAttachmentTypeTagging = (
  type: (typeof ATTACHMENT_TYPE)[keyof typeof ATTACHMENT_TYPE],
): string =>
  `${encodeURIComponent(ATTACHMENT_TYPE_TAG_KEY)}=${encodeURIComponent(type)}`

export const MALWARE_SCAN_STATUS = {
  THREATS_FOUND: 'THREATS_FOUND',
  NO_THREATS_FOUND: 'NO_THREATS_FOUND',
  UNSUPPORTED: 'UNSUPPORTED',
  ACCESS_DENIED: 'ACCESS_DENIED',
  FAILED: 'FAILED',

  // note: own status to indicate scan in progress when no tag is found
  PENDING: 'PENDING',
}

export const MALWARE_SCAN_SUCCESS = MALWARE_SCAN_STATUS.NO_THREATS_FOUND

export const MALWARE_SCAN_FAILURE = [
  MALWARE_SCAN_STATUS.THREATS_FOUND,
  MALWARE_SCAN_STATUS.UNSUPPORTED,
  MALWARE_SCAN_STATUS.ACCESS_DENIED,
  MALWARE_SCAN_STATUS.FAILED,
]

// Kept as its own export so GatherSG tests can mock a smaller limit.
export const MAX_FILE_SIZE = MAX_ATTACHMENT_FILE_SIZE_BYTES

// oxlint-disable-next-line func-style -- TypeScript only narrows after a never-returning call to a declared function
function throwAttachmentError(
  errorType: string | undefined,
  metadata: Record<string, string>,
): never {
  switch (errorType) {
    case MALWARE_SCAN_STATUS.THREATS_FOUND: {
      throw new StepError({
        name: `Attachment malware scan found threats in: ${metadata.filename}`,
        solution: 'Please delete the attachment and try again.',
        kind: 'config',
      })
    }

    case MALWARE_SCAN_STATUS.UNSUPPORTED: {
      throw new StepError({
        name: `Unsupported attachment: ${metadata.filename}`,
        solution: 'Please delete the attachment and try again.',
        kind: 'config',
      })
    }

    case MALWARE_SCAN_STATUS.PENDING: {
      throw new StepError({
        name: `Attachment malware scan in progress`,
        solution: 'Please try again in a few minutes.',
        kind: 'internal',
      })
    }

    case MALWARE_SCAN_STATUS.FAILED: {
      throw new StepError({
        name: `Attachment malware scan failed`,
        solution: 'Please try again in a few minutes.',
        kind: 'third-party',
      })
    }

    // A missing scan tag lands here. It usually means GuardDuty has not scanned the file yet.
    default: {
      throw new StepError({
        name: `Attachment malware scan failed`,
        solution: 'Please try again in a few minutes.',
        kind: 'internal',
      })
    }
  }
}

const requireDevEnv = (name: string, value: string | undefined): string => {
  if (!value) {
    throw new Error(`${name} environment variable needs to be set for dev!`)
  }

  return value
}

const s3Client = new S3Client({
  region: 'ap-southeast-1',
  ...(appConfig.isDev && {
    credentials: {
      accessKeyId: requireDevEnv('S3_ACCESS_KEY', process.env.S3_ACCESS_KEY),
      secretAccessKey: requireDevEnv(
        'S3_SECRET_KEY',
        process.env.S3_SECRET_KEY,
      ),
    },
    endpoint: requireDevEnv('S3_ENDPOINT', process.env.S3_ENDPOINT),
    forcePathStyle: true,
  }),
})

export interface S3IdData {
  bucket: string
  objectKey: string
  objectName: string
}

/**
 * Extracts object info from a S3 ID.
 *
 * @returns Details about the S3 object if the input satisfies the S3 ID
 * format; null otherwise.
 */
export const parseS3Id = (id: string): S3IdData | null => {
  if (!id.startsWith('s3:')) {
    return null
  }

  const [_prefix, bucket, ...objectKeyBits] = id.split(':')

  const objectKey = objectKeyBits.join(':')

  // check for possible path traversal
  objectKey.split('/').forEach((segment) => {
    if (segment === '..') {
      throw new Error(`Invalid S3 ID: path traversal detected in ${objectKey}`)
    }
  })

  if (!bucket || objectKey.length == 0) {
    return null
  }

  return {
    bucket,
    objectKey,
    // objectKey is non-empty here (checked above), so split() always yields
    // at least one element.
    objectName: objectKey.split('/').pop() ?? objectKey,
  }
}

/**
 * Generates a pre-signed URL for uploading objects to S3.
 * The URL expires after 5 minutes.
 *
 * @param bucket - The S3 bucket name
 * @param objectKey - The key (path) where the object will be stored in S3
 * @param contentType - The content type of the object
 * @param metadata - Optional metadata to be attached to the object
 *
 * @returns A pre-signed URL that can be used to upload the object using a PUT request
 *
 * *Note 2:* This doesn't validate `objectKey`; the caller is expected to make
 * sure it's formatted correctly.
 */
export const getPresignedPost = async (
  bucket: string,
  objectKey: string,
  contentType: string,
  metadata: Record<string, string>,
): Promise<PresignedPost> => {
  if (!metadata || Object.keys(metadata).length === 0) {
    throw new Error('Metadata is required')
  }

  // Always tag manual uploads with AttachmentType. In dev, also mock the
  // GuardDuty scan tag since GuardDuty doesn't run locally.
  const devMalwareTag = appConfig.isDev
    ? `<Tag><Key>${MALWARE_SCAN_TAG_KEY}</Key><Value>${MALWARE_SCAN_STATUS.NO_THREATS_FOUND}</Value></Tag>`
    : ''

  const tagging = `<Tagging><TagSet><Tag><Key>${ATTACHMENT_TYPE_TAG_KEY}</Key><Value>${ATTACHMENT_TYPE.MANUAL}</Value></Tag>${devMalwareTag}</TagSet></Tagging>`

  const presignedPost = await createPresignedPost(s3Client, {
    Bucket: bucket,
    Key: objectKey,
    Fields: {
      key: objectKey,
      acl: 'private',
      'x-amz-meta-manualupload': 'true',
      'x-amz-meta-flowId': metadata.flowId,
      'x-amz-meta-filename': metadata.filename,
      'x-amz-meta-size': metadata.size,
      'x-amz-meta-updatedAt': metadata.updatedAt,
      tagging,
    },
    Expires: 5 * 60, // 5 minutes
    Conditions: [
      ['content-length-range', 0, MAX_FILE_SIZE],
      // using the objects below locks the values and prevent them
      // from being edited on the client
      { 'Content-Type': contentType },
      { 'x-amz-meta-manualupload': 'true' },
      { 'x-amz-meta-flowId': metadata.flowId },
      { 'x-amz-meta-filename': metadata.filename },
      { 'x-amz-meta-size': metadata.size },
      { 'x-amz-meta-updatedAt': metadata.updatedAt },
      { tagging },
    ],
  })

  return presignedPost
}

/**
 * Deletes multiple objects from our S3 store and returns true if deleted successfully.
 * *Note 1:* This doesn't validate `objectKey`; the caller is expected to make
 * sure it's formatted correctly.
 *
 * *Note 2:* This will return true even if the objectKey does not exist.
 */
export const deleteObjects = async (
  bucket: string,
  objectKeys: ObjectIdentifier[],
) => {
  try {
    const res = await s3Client.send(
      new DeleteObjectsCommand({
        Bucket: bucket,
        Delete: { Objects: objectKeys },
      }),
    )

    if (res.$metadata.httpStatusCode === 200) {
      return true
    }

    throw new Error('Error deleting object')
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    throw new Error(`Error deleting object: ${message}`, { cause: error })
  }
}

/**
 * Puts a object into our S3 store and returns a *S3 ID* representing
 * the stored object.
 *
 * *Note 1:* A S3 ID has the form `s3:bucketName:objectKey`, where `objectKey`
 * is a `/`-delimited string whose last segment is the object name (see
 * the parseId function).
 *
 * *Note 2:* This doesn't validate `objectKey`; the caller is expected to make
 * sure it's formatted correctly.
 */
export interface PutObjectParams {
  bucket: string
  objectKey: string
  body: PutObjectCommandInput['Body']
  metadata?: PutObjectCommandInput['Metadata']
  tagging?: PutObjectCommandInput['Tagging']
}

export const putObject = async ({
  bucket,
  objectKey,
  body,
  metadata,
  tagging,
}: PutObjectParams): Promise<string> => {
  await s3Client.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: objectKey,
      Body: body,
      Metadata: metadata,
      Tagging: tagging,
    }),
  )

  return `s3:${bucket}:${objectKey}`
}

export interface S3Object {
  name: string
  data: Uint8Array
}

const assertMetadataMatches = (
  idData: S3IdData,
  metadata: Record<string, string> | undefined,
  metadataToCheck: Record<string, string>,
): void => {
  for (const [key, expectedValue] of Object.entries(metadataToCheck)) {
    // s3 converts metadata keys to lowercase
    const storedValue = metadata?.[key.toLocaleLowerCase()]

    if (storedValue !== expectedValue) {
      throw new Error(
        `S3 metadata mismatch for ${idData.objectKey}: expected ${key}=${expectedValue}, got ${storedValue}`,
      )
    }
  }
}

const assertManualUploadScanned = async (
  idData: S3IdData,
  metadata: Record<string, string> | undefined,
): Promise<void> => {
  if (!metadata?.manualupload || !JSON.parse(metadata.manualupload)) {
    return
  }

  const { isValid, scanStatus } = await checkObjectScanStatus(
    idData.bucket,
    idData.objectKey,
  )

  if (!isValid) {
    throwAttachmentError(scanStatus, metadata)
  }
}

const assertObjectAccessible = async (
  id: string,
  idData: S3IdData,
  metadata: Record<string, string> | undefined,
  metadataToCheck: Record<string, string> | undefined,
): Promise<void> => {
  // We ignore metadataToCheck for common S3 mock folder
  if (
    id.startsWith(COMMON_S3_MOCK_FOLDER_PREFIX) ||
    !metadataToCheck ||
    Object.keys(metadataToCheck).length === 0
  ) {
    return
  }

  assertMetadataMatches(idData, metadata, metadataToCheck)
  await assertManualUploadScanned(idData, metadata)
}

const parseS3IdOrThrow = (id: string): S3IdData => {
  const idData = parseS3Id(id)

  if (!idData) {
    throw new Error(`Invalid S3 ID: ${id}`)
  }

  return idData
}

export class ObjectSizeExceededError extends Error {
  constructor(id: string, maxBytes: number) {
    super(
      `S3 object ${id} sent more than its checked size of ${maxBytes} bytes`,
    )
    this.name = 'ObjectSizeExceededError'
  }
}

/**
 * Reads an object body into one buffer of the checked size.
 *
 * IMPORTANT: stops the download once the body exceeds that size, so memory
 * stays within the size check even if S3 sends more than it reported.
 */
const readBodyWithinLimit = async (
  id: string,
  body: unknown,
  maxBytes: number,
): Promise<Uint8Array> => {
  if (
    typeof (body as AsyncIterable<Uint8Array>)?.[Symbol.asyncIterator] !==
    'function'
  ) {
    throw new TypeError(`Object body for ${id} is not a stream`)
  }

  const buffer = new Uint8Array(maxBytes)
  let length = 0

  for await (const chunk of body as AsyncIterable<Uint8Array>) {
    if (length + chunk.byteLength > maxBytes) {
      ;(body as { destroy?: () => void }).destroy?.()
      throw new ObjectSizeExceededError(id, maxBytes)
    }

    buffer.set(chunk, length)
    length += chunk.byteLength
  }

  return buffer.subarray(0, length)
}

export interface S3ObjectHead {
  name: string
  // Undefined only if S3 omits Content-Length.
  sizeInBytes: number | undefined
  read: () => Promise<Uint8Array>
}

/**
 * Checks an object's metadata and size without downloading it.
 *
 * Lets callers enforce a byte budget before buffering. A HEAD holds no
 * connection afterwards, so many checks cannot exhaust the S3 socket pool.
 */
export const headObjectFromS3Id = async (
  id: string,
  metadataToCheck?: Record<string, string>,
): Promise<S3ObjectHead> => {
  const idData = parseS3IdOrThrow(id)

  const {
    Metadata: metadata,
    ContentLength: contentLength,
    ETag: etag,
  } = await s3Client.send(
    new HeadObjectCommand({ Bucket: idData.bucket, Key: idData.objectKey }),
  )

  await assertObjectAccessible(id, idData, metadata, metadataToCheck)

  return {
    name: idData.objectName,
    sizeInBytes: contentLength,
    read: async () => {
      // IfMatch makes S3 reject the read if the object changed after the
      // size check.
      const { Body: objectData } = await s3Client.send<
        GetObjectCommandInput,
        GetObjectCommandOutput
      >(
        new GetObjectCommand({
          Bucket: idData.bucket,
          Key: idData.objectKey,
          IfMatch: etag,
        }),
      )

      if (!objectData) {
        throw new Error(`No object body for ${id}`)
      }

      if (contentLength === undefined) {
        throw new Error(`No object size for ${id}`)
      }

      return readBodyWithinLimit(id, objectData, contentLength)
    },
  }
}

/**
 * Obtains the object described by a Plumber S3 ID.
 *
 * If the ID has an invalid format, or we don't receive an object body, this
 * throws an `Error`.
 */
export const getObjectFromS3Id = async (
  id: string,
  metadataToCheck?: Record<string, string>,
): Promise<S3Object> => {
  const idData = parseS3IdOrThrow(id)

  const { Body: objectData, Metadata: metadata } = await s3Client.send<
    GetObjectCommandInput,
    GetObjectCommandOutput
  >(new GetObjectCommand({ Bucket: idData.bucket, Key: idData.objectKey }))

  if (!objectData) {
    throw new Error(`No object body for ${id}`)
  }

  try {
    await assertObjectAccessible(id, idData, metadata, metadataToCheck)
  } catch (error) {
    // An unread body holds its pooled connection open.
    ;(objectData as { destroy?: () => void }).destroy?.()
    throw error
  }

  return {
    name: idData.objectName,
    data: await objectData.transformToByteArray(),
  }
}

export const checkObjectScanStatus = async (
  bucket: string,
  objectKey: string,
) => {
  const { TagSet } = await s3Client.send(
    new GetObjectTaggingCommand({ Bucket: bucket, Key: objectKey }),
  )

  if (!TagSet || !TagSet.length) {
    return { isValid: false, scanStatus: MALWARE_SCAN_STATUS.PENDING }
  }

  const scanStatus = TagSet.find(
    (obj) => obj.Key === MALWARE_SCAN_TAG_KEY,
  )?.Value

  if (scanStatus === MALWARE_SCAN_SUCCESS) {
    return { isValid: true }
  }

  return { isValid: false, scanStatus }
}

export const validateObjectKey = (objectKey: string) => {
  // validate characters in object key
  const invalidCharacters = /[\\{}^`%~#<>|[\]]/u

  if (invalidCharacters.test(objectKey)) {
    return false
  }

  // validate length of object key
  const byteLength = Buffer.byteLength(objectKey, 'utf-8')

  return byteLength <= 1024
}

// NOTE: we only allow deletion of manually deleted files
// Manually uploaded files will have this id format: s3:bucket-name:flow-id/random-uuid/filename
// FormSG attachments will use variables: {{step.uuid.fields.form-id.answer}}
export const validateManualUploadId = (id: string): boolean => {
  const UUID_PATTERN =
    '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}'

  const s3IdPattern = new RegExp(
    `^s3:[^:]+:${UUID_PATTERN}\\/${UUID_PATTERN}\\/.+$`,
    'u',
  )

  return s3IdPattern.test(id)
}
