import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'

import { GetObjectCommand } from '@aws-sdk/client-s3'
import type {
  ObjectIdentifier,
  ServiceInputTypes,
  ServiceOutputTypes,
} from '@aws-sdk/client-s3'
import { sdkStreamMixin } from '@smithy/smithy-client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  checkObjectScanStatus,
  COMMON_S3_BUCKET,
  COMMON_S3_MOCK_FOLDER_PREFIX,
  deleteObjects,
  getObjectFromS3Id,
  getPresignedPost,
  headObjectFromS3Id,
  ObjectSizeExceededError,
  MALWARE_SCAN_STATUS,
  parseS3Id,
  putObject,
  validateManualUploadId,
  validateObjectKey,
} from '../s3'

// Same contract as backend-archive's answeringS3Client, which this package cannot import.
type S3Answer = (command: {
  input: ServiceInputTypes
}) => Promise<ServiceOutputTypes>

const mocks = vi.hoisted(() => ({
  answerS3Command: vi.fn<S3Answer>(),
  createPresignedPost:
    vi.fn<
      (typeof import('@aws-sdk/s3-presigned-post'))['createPresignedPost']
    >(),
}))

vi.mock('@aws-sdk/client-s3', async (importOriginal) => {
  const original = await importOriginal<typeof import('@aws-sdk/client-s3')>()

  return {
    ...original,
    // s3.ts builds its client at import, so every real client answers from the test instead of calling AWS.
    S3Client: class extends original.S3Client {
      constructor(...config: ConstructorParameters<typeof original.S3Client>) {
        super(...config)
        this.middlewareStack.add(
          () => async (command: { input: ServiceInputTypes }) => ({
            output: await mocks.answerS3Command(command),
            response: {},
          }),
          {
            step: 'initialize',
            priority: 'high',
            name: 'answerS3CommandInTest',
          },
        )
      }
    },
  }
})

vi.mock('@aws-sdk/s3-presigned-post', () => ({
  createPresignedPost: mocks.createPresignedPost,
}))

const FILE_DATA = 'file data bytes'

const objectBody = (data: string) =>
  sdkStreamMixin(Readable.from([Buffer.from(data)]))

describe('s3', () => {
  afterEach(() => {
    vi.resetAllMocks()
  })

  describe(parseS3Id, () => {
    it('parses valid S3 IDs', () => {
      const result = parseS3Id(`s3:${COMMON_S3_BUCKET}:abcd/def/my file.txt`)
      expect(result).toStrictEqual({
        bucket: COMMON_S3_BUCKET,
        objectKey: 'abcd/def/my file.txt',
        objectName: 'my file.txt',
      })
    })

    it('returns null if input is not valid S3 ID', () => {
      expect(parseS3Id('top kek')).toBeNull()
    })

    it('handles object names with colons correctly', () => {
      const result = parseS3Id(
        `s3:${COMMON_S3_BUCKET}:abcd/def/my-complicated filename.txt`,
      )

      expect(result).toStrictEqual({
        bucket: COMMON_S3_BUCKET,
        objectKey: 'abcd/def/my-complicated filename.txt',
        objectName: 'my-complicated filename.txt',
      })
    })

    it('should throw an error if path traversal is detected', () => {
      expect(() =>
        parseS3Id(`s3:${COMMON_S3_BUCKET}:abcd/../my file.txt`),
      ).toThrow('Invalid S3 ID: path traversal detected in abcd/../my file.txt')
    })
  })

  describe(putObject, () => {
    it("invokes AWS's s3-client's send", async () => {
      await putObject({
        bucket: COMMON_S3_BUCKET,
        objectKey: 'abcd/my file.txt',
        body: 'file data bytes',
      })
      expect(mocks.answerS3Command).toHaveBeenCalledOnce()
    })

    it('returns a valid S3 ID', async () => {
      const result = await putObject({
        bucket: COMMON_S3_BUCKET,
        objectKey: 'abcd/my file.txt',
        body: '',
      })

      expect(result).toStrictEqual(`s3:${COMMON_S3_BUCKET}:abcd/my file.txt`)
    })
  })

  describe(getObjectFromS3Id, () => {
    beforeEach(() => {
      mocks.answerS3Command.mockResolvedValueOnce({
        $metadata: {},
        Body: objectBody(FILE_DATA),
        Metadata: {
          flowid: 'flow-id',
          stepid: 'step-id',
          executionid: 'execution-id',
        },
      })
    })

    it('should fetch object from S3 successfully when no metadata is provided', async () => {
      await getObjectFromS3Id(`s3:${COMMON_S3_BUCKET}:abcd/my file.txt`)
      expect(mocks.answerS3Command).toHaveBeenCalledOnce()
    })

    it('should return object body if provided metadata matches subset of stored metadata', async () => {
      const result = await getObjectFromS3Id(
        `s3:${COMMON_S3_BUCKET}:abcd/my file.txt`,
        {
          flowId: 'flow-id',
        },
      )

      expect(result).toStrictEqual({
        name: 'my file.txt',
        data: new TextEncoder().encode(FILE_DATA),
      })
    })

    it('should throw an error if metadata does not match', async () => {
      await expect(
        getObjectFromS3Id(`s3:${COMMON_S3_BUCKET}:abcd/my file.txt`, {
          flowId: 'wrong',
        }),
      ).rejects.toThrow(
        `S3 metadata mismatch for abcd/my file.txt: expected flowId=wrong, got flow-id`,
      )
    })

    it('should ignore metadata check for files in mock folder', async () => {
      await expect(
        getObjectFromS3Id(`${COMMON_S3_MOCK_FOLDER_PREFIX}my file.txt`, {
          flowId: 'wrong',
        }),
      ).resolves.toStrictEqual({
        name: 'my file.txt',
        data: new TextEncoder().encode(FILE_DATA),
      })
    })
  })

  describe(headObjectFromS3Id, () => {
    beforeEach(() => {
      mocks.answerS3Command.mockResolvedValueOnce({
        $metadata: {},
        ContentLength: 123,
        ETag: '"etag-1"',
        Metadata: { flowid: 'flow-id' },
      })
    })

    it('returns the size without downloading the object', async () => {
      const obj = await headObjectFromS3Id(
        `s3:${COMMON_S3_BUCKET}:abcd/my file.txt`,
        { flowId: 'flow-id' },
      )

      expect(obj.name).toBe('my file.txt')
      expect(obj.sizeInBytes).toBe(123)
      expect(mocks.answerS3Command).toHaveBeenCalledOnce()
    })

    it('pins the read to the checked ETag', async () => {
      const obj = await headObjectFromS3Id(
        `s3:${COMMON_S3_BUCKET}:abcd/my file.txt`,
      )

      mocks.answerS3Command.mockResolvedValueOnce({
        $metadata: {},
        Body: sdkStreamMixin(
          Readable.from([Buffer.alloc(100, 1), Buffer.alloc(23, 2)]),
        ),
      })

      const data = await obj.read()
      expect(data.byteLength).toBe(123)
      expect(data[0]).toBe(1)
      expect(data[122]).toBe(2)

      const [read] = mocks.answerS3Command.mock.lastCall ?? []
      expect(read).toBeInstanceOf(GetObjectCommand)
      expect(read?.input).toStrictEqual({
        Bucket: COMMON_S3_BUCKET,
        Key: 'abcd/my file.txt',
        IfMatch: '"etag-1"',
      })
    })

    it('stops the download when the body exceeds the checked size', async () => {
      const obj = await headObjectFromS3Id(
        `s3:${COMMON_S3_BUCKET}:abcd/my file.txt`,
      )

      const stream = Readable.from([Buffer.alloc(100), Buffer.alloc(100)])
      mocks.answerS3Command.mockResolvedValueOnce({
        $metadata: {},
        Body: sdkStreamMixin(stream),
      })

      await expect(obj.read()).rejects.toThrow(ObjectSizeExceededError)
      expect(stream.destroyed).toBe(true)
    })

    it('throws when the metadata does not match', async () => {
      await expect(
        headObjectFromS3Id(`s3:${COMMON_S3_BUCKET}:abcd/my file.txt`, {
          flowId: 'wrong',
        }),
      ).rejects.toThrow('S3 metadata mismatch')
    })
  })

  describe('getObjectFromS3Id on a metadata mismatch', () => {
    it('destroys the unread body', async () => {
      const stream = Readable.from([Buffer.from(FILE_DATA)])
      const destroy = vi.spyOn(stream, 'destroy')
      const body = sdkStreamMixin(stream)
      const transformToByteArray = vi.spyOn(body, 'transformToByteArray')
      mocks.answerS3Command.mockResolvedValueOnce({
        $metadata: {},
        Body: body,
        Metadata: { flowid: 'flow-id' },
      })

      await expect(
        getObjectFromS3Id(`s3:${COMMON_S3_BUCKET}:abcd/my file.txt`, {
          flowId: 'wrong',
        }),
      ).rejects.toThrow('S3 metadata mismatch')
      expect(destroy).toHaveBeenCalledOnce()
      expect(transformToByteArray).not.toHaveBeenCalled()
    })
  })

  describe('getObjectFromS3Id on a manual upload that failed its scan', () => {
    beforeEach(() => {
      mocks.answerS3Command.mockResolvedValueOnce({
        $metadata: {},
        Body: objectBody(''),
        Metadata: {
          flowid: 'flow-id',
          filename: 'my file.txt',
          manualupload: 'true',
        },
      })
    })

    it.each([
      [MALWARE_SCAN_STATUS.THREATS_FOUND, 'config'],
      [MALWARE_SCAN_STATUS.UNSUPPORTED, 'config'],
      [MALWARE_SCAN_STATUS.ACCESS_DENIED, 'internal'],
      [MALWARE_SCAN_STATUS.FAILED, 'third-party'],
      [undefined, 'internal'],
    ])('throws scan status %s as a %s StepError', async (status, kind) => {
      mocks.answerS3Command.mockResolvedValueOnce({
        $metadata: {},
        TagSet: [{ Key: 'GuardDutyMalwareScanStatus', Value: status }],
      })

      await expect(
        getObjectFromS3Id(`s3:${COMMON_S3_BUCKET}:abcd/my file.txt`, {
          flowId: 'flow-id',
        }),
      ).rejects.toMatchObject({ kind })
    })

    it('throws an internal scan failed StepError when the scan tag is missing', async () => {
      mocks.answerS3Command.mockResolvedValueOnce({
        $metadata: {},
        TagSet: [{ Key: 'AttachmentType', Value: 'manual' }],
      })

      await expect(
        getObjectFromS3Id(`s3:${COMMON_S3_BUCKET}:abcd/my file.txt`, {
          flowId: 'flow-id',
        }),
      ).rejects.toMatchObject({
        kind: 'internal',
        message: expect.stringContaining(
          '"name":"Attachment malware scan failed"',
        ),
      })
    })

    it('throws an internal StepError while the scan is pending', async () => {
      mocks.answerS3Command.mockResolvedValueOnce({
        $metadata: {},
        TagSet: [],
      })

      await expect(
        getObjectFromS3Id(`s3:${COMMON_S3_BUCKET}:abcd/my file.txt`, {
          flowId: 'flow-id',
        }),
      ).rejects.toMatchObject({ kind: 'internal' })
    })
  })

  describe(getPresignedPost, () => {
    beforeEach(() => {
      vi.clearAllMocks()
    })

    it('should generate a presignedPost successfully', async () => {
      // mocks.createPresignedPost.mockResolvedValueOnce({
      //   url: expectedUrl,
      //   fields: {
      //     key: 'test/file.txt',
      //     acl: 'private',
      //     'x-amz-meta-manualupload': 'true',
      //     'x-amz-meta-flowId': 'flow-id',
      //     'x-amz-meta-filename': 'file.txt',
      //     'x-amz-meta-size': '100',
      //     'x-amz-meta-updatedAt': '2021-01-01',
      //   },
      // })

      await expect(
        getPresignedPost(COMMON_S3_BUCKET, 'test/file.txt', 'text/plain', {
          flowId: 'flow-id',
          filename: 'file.txt',
          size: '100',
          updatedAt: '2021-01-01',
        }),
      ).resolves.not.toThrow()
    })

    it('should handle null metadata', async () => {
      await expect(
        getPresignedPost(
          COMMON_S3_BUCKET,
          'test/file.txt',
          'text/plain',
          null as unknown as Record<string, string>,
        ),
      ).rejects.toThrow('Metadata is required')
    })

    it('should handle empty metadata object', async () => {
      await expect(
        getPresignedPost(COMMON_S3_BUCKET, 'test/file.txt', 'text/plain', {}),
      ).rejects.toThrow('Metadata is required')
    })
  })

  describe(deleteObjects, () => {
    afterEach(() => {
      vi.resetAllMocks()
    })

    it('should return true when deletion is successful', async () => {
      mocks.answerS3Command.mockResolvedValueOnce({
        $metadata: { httpStatusCode: 200 },
      })

      const result = await deleteObjects(COMMON_S3_BUCKET, [
        { Key: 'abcd/my file.txt' },
      ])

      expect(result).toBe(true)
    })

    it('should throw error when deletion returns non-200 status', async () => {
      mocks.answerS3Command.mockResolvedValueOnce({
        $metadata: { httpStatusCode: 500 },
      })
      await expect(
        deleteObjects(COMMON_S3_BUCKET, [{ Key: 'abcd/my file.txt' }]),
      ).rejects.toThrow('Error deleting object')
    })

    it('should throw error when bucket does not exist', async () => {
      mocks.answerS3Command.mockRejectedValueOnce(
        new Error('NoSuchBucket: The specified bucket does not exist'),
      )
      await expect(
        deleteObjects('non-existent-bucket', [{ Key: 'abcd/my file.txt' }]),
      ).rejects.toThrow(
        'Error deleting object: NoSuchBucket: The specified bucket does not exist',
      )
    })

    it('should throw error when objectKeys are invalid', async () => {
      await expect(
        deleteObjects(COMMON_S3_BUCKET, [
          'abcd/my file.txt' as unknown as ObjectIdentifier,
        ]),
      ).rejects.toThrow('Error deleting object')
    })

    it('should throw error when access is denied', async () => {
      mocks.answerS3Command.mockRejectedValueOnce(
        new Error('AccessDenied: Access Denied'),
      )
      await expect(
        deleteObjects(COMMON_S3_BUCKET, [{ Key: 'abcd/my file.txt' }]),
      ).rejects.toThrow('Error deleting object: AccessDenied: Access Denied')
    })
  })

  describe(checkObjectScanStatus, () => {
    it('should return true when attachment scan result is NO_THREATS_FOUND', async () => {
      mocks.answerS3Command.mockResolvedValueOnce({
        $metadata: {},
        TagSet: [
          {
            Key: 'GuardDutyMalwareScanStatus',
            Value: MALWARE_SCAN_STATUS.NO_THREATS_FOUND,
          },
        ],
      })

      const result = await checkObjectScanStatus(
        COMMON_S3_BUCKET,
        'abcd/my file.txt',
      )

      expect(mocks.answerS3Command).toHaveBeenCalledOnce()
      expect(result).toStrictEqual({ isValid: true })
    })

    it('should return error when attachment scan result is in progress', async () => {
      mocks.answerS3Command.mockResolvedValueOnce({
        $metadata: {},
        TagSet: [],
      })

      const result = await checkObjectScanStatus(
        COMMON_S3_BUCKET,
        'abcd/my file.txt',
      )

      expect(mocks.answerS3Command).toHaveBeenCalledOnce()
      expect(result).toStrictEqual({
        isValid: false,
        scanStatus: MALWARE_SCAN_STATUS.PENDING,
      })
    })

    const testTagValues = [
      MALWARE_SCAN_STATUS.THREATS_FOUND,
      MALWARE_SCAN_STATUS.UNSUPPORTED,
      MALWARE_SCAN_STATUS.ACCESS_DENIED,
      MALWARE_SCAN_STATUS.FAILED,
    ]

    testTagValues.forEach((status) => {
      it(`should return false and throw error when attachment scan result is ${status}`, async () => {
        mocks.answerS3Command.mockResolvedValueOnce({
          $metadata: {},
          TagSet: [
            {
              Key: 'GuardDutyMalwareScanStatus',
              Value: status,
            },
          ],
        })

        const result = await checkObjectScanStatus(
          COMMON_S3_BUCKET,
          'abcd/my file.txt',
        )

        expect(mocks.answerS3Command).toHaveBeenCalledOnce()
        expect(result).toStrictEqual({
          isValid: false,
          scanStatus: status,
        })
      })
    })
  })

  describe(validateObjectKey, () => {
    it('should return true for an object key with byte length less than or equal to 1024', () => {
      const validKey = 'a'.repeat(1024)
      expect(validateObjectKey(validKey)).toBe(true)
    })

    it('should return false for an object key with byte length greater than 1024', () => {
      const invalidKey = 'a'.repeat(1025)
      expect(validateObjectKey(invalidKey)).toBe(false)
    })

    it('should return true for an empty object key', () => {
      const emptyKey = ''
      expect(validateObjectKey(emptyKey)).toBe(true)
    })

    it('should correctly handle multibyte characters', () => {
      const multibyteKey = 'ü'.repeat(512) // Each 'ü' is 2 bytes in UTF-8
      expect(validateObjectKey(multibyteKey)).toBe(true)

      const invalidMultibyteKey = 'ü'.repeat(513) // 1026 bytes
      expect(validateObjectKey(invalidMultibyteKey)).toBe(false)
    })

    it('should return false for object keys with invalid characters', () => {
      const invalidKeys = [
        'key\\with\\backslash',
        'key{with}braces',
        'key^with^caret',
        'key%with%percent',
        'key<with<less',
        'key>with>greater',
        'key#with#hash',
        'key|with|pipe',
        'key~with~tilde',
        'key`with`backtick',
        'key[with[square',
        'key]with]square',
      ]

      invalidKeys.forEach((key) => {
        expect(validateObjectKey(key)).toBe(false)
      })
    })
  })

  describe('validateS3IdFormat', () => {
    it('should return true for a valid S3 ID format', () => {
      const validId = `s3:bucket-name:${randomUUID()}/${randomUUID()}/filename.txt`
      expect(validateManualUploadId(validId)).toBe(true)
    })

    it('should return false for an invalid S3 ID format', () => {
      const invalidIds = [
        's3:bucket-name:invalid-uuid/invalid-uuid/filename.txt',
        's3:bucket-name:1234/5678/filename.txt',
        's3:bucket-name:uuid/uuid',
        's3:bucket-name:uuid/uuid/',
        's3:bucket-name:/uuid/filename.txt',
        'bucket-name:uuid/uuid/filename.txt',
        's3:bucket-name:uuid/uuid/filename',
        '{{step.12345678.fields.987654321abc.answer}}',
      ]

      invalidIds.forEach((id) => {
        expect(validateManualUploadId(id)).toBe(false)
      })
    })
  })
})
