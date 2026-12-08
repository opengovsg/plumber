import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'

import type { ObjectIdentifier } from '@aws-sdk/client-s3'
import { GetObjectCommand } from '@aws-sdk/client-s3'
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

const mocks = vi.hoisted(() => ({
  s3Client: {
    send: vi.fn(),
  },
  createPresignedPost:
    vi.fn<
      (typeof import('@aws-sdk/s3-presigned-post'))['createPresignedPost']
    >(),
  PutObjectCommand: vi.fn().mockImplementation((input) => ({ input })),
  GetObjectTaggingCommand: vi.fn(),
}))

vi.mock(import('@aws-sdk/client-s3'), () => ({
  // Mocking constructor; cannot use arrow functions
  S3Client: class {
    send = mocks.s3Client.send
  },
  PutObjectCommand: mocks.PutObjectCommand,
  GetObjectCommand: vi.fn(),
  HeadObjectCommand: vi.fn(),
  DeleteObjectCommand: vi.fn(),
  DeleteObjectsCommand: vi.fn(),
  GetObjectTaggingCommand: mocks.GetObjectTaggingCommand,
}))

vi.mock(import('@aws-sdk/s3-presigned-post'), () => ({
  createPresignedPost: mocks.createPresignedPost,
}))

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
      expect(mocks.s3Client.send).toHaveBeenCalledOnce()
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
      mocks.s3Client.send.mockResolvedValueOnce({
        Body: {
          transformToByteArray: vi.fn<() => string>(() => 'file data bytes'),
        },
        Metadata: {
          flowid: 'flow-id',
          stepid: 'step-id',
          executionid: 'execution-id',
        },
      })
    })

    it('should fetch object from S3 successfully when no metadata is provided', async () => {
      await getObjectFromS3Id(`s3:${COMMON_S3_BUCKET}:abcd/my file.txt`)
      expect(mocks.s3Client.send).toHaveBeenCalledOnce()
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
        data: 'file data bytes',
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
        data: 'file data bytes',
      })
    })
  })

  describe(headObjectFromS3Id, () => {
    beforeEach(() => {
      mocks.s3Client.send.mockResolvedValueOnce({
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
      expect(mocks.s3Client.send).toHaveBeenCalledOnce()
    })

    it('pins the read to the checked ETag', async () => {
      const obj = await headObjectFromS3Id(
        `s3:${COMMON_S3_BUCKET}:abcd/my file.txt`,
      )

      mocks.s3Client.send.mockResolvedValueOnce({
        Body: Readable.from([Buffer.alloc(100, 1), Buffer.alloc(23, 2)]),
      })

      const data = await obj.read()
      expect(data.byteLength).toBe(123)
      expect(data[0]).toBe(1)
      expect(data[122]).toBe(2)
      expect(vi.mocked(GetObjectCommand)).toHaveBeenLastCalledWith({
        Bucket: COMMON_S3_BUCKET,
        Key: 'abcd/my file.txt',
        IfMatch: '"etag-1"',
      })
    })

    it('stops the download when the body exceeds the checked size', async () => {
      const obj = await headObjectFromS3Id(
        `s3:${COMMON_S3_BUCKET}:abcd/my file.txt`,
      )

      const body = Readable.from([Buffer.alloc(100), Buffer.alloc(100)])
      mocks.s3Client.send.mockResolvedValueOnce({ Body: body })

      await expect(obj.read()).rejects.toThrow(ObjectSizeExceededError)
      expect(body.destroyed).toBeTruthy()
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
      const body = { transformToByteArray: vi.fn(), destroy: vi.fn() }
      mocks.s3Client.send.mockResolvedValueOnce({
        Body: body,
        Metadata: { flowid: 'flow-id' },
      })

      await expect(
        getObjectFromS3Id(`s3:${COMMON_S3_BUCKET}:abcd/my file.txt`, {
          flowId: 'wrong',
        }),
      ).rejects.toThrow('S3 metadata mismatch')
      expect(body.destroy).toHaveBeenCalledOnce()
      expect(body.transformToByteArray).not.toHaveBeenCalled()
    })
  })

  describe('getObjectFromS3Id on a manual upload that failed its scan', () => {
    beforeEach(() => {
      mocks.s3Client.send.mockResolvedValueOnce({
        Body: { transformToByteArray: vi.fn() },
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
      mocks.s3Client.send.mockResolvedValueOnce({
        TagSet: [{ Key: 'GuardDutyMalwareScanStatus', Value: status }],
      })

      await expect(
        getObjectFromS3Id(`s3:${COMMON_S3_BUCKET}:abcd/my file.txt`, {
          flowId: 'flow-id',
        }),
      ).rejects.toMatchObject({ kind })
    })

    it('throws an internal scan failed StepError when the scan tag is missing', async () => {
      mocks.s3Client.send.mockResolvedValueOnce({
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
      mocks.s3Client.send.mockResolvedValueOnce({ TagSet: [] })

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
      mocks.s3Client.send.mockResolvedValueOnce({
        $metadata: { httpStatusCode: 200 },
      })

      const result = await deleteObjects(COMMON_S3_BUCKET, [
        { Key: 'abcd/my file.txt' },
      ])

      expect(result).toBeTruthy()
    })

    it('should throw error when deletion returns non-200 status', async () => {
      mocks.s3Client.send.mockResolvedValueOnce({
        $metadata: { httpStatusCode: 500 },
      })
      await expect(
        deleteObjects(COMMON_S3_BUCKET, [{ Key: 'abcd/my file.txt' }]),
      ).rejects.toThrow('Error deleting object')
    })

    it('should throw error when bucket does not exist', async () => {
      mocks.s3Client.send.mockRejectedValueOnce(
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
      mocks.s3Client.send.mockRejectedValueOnce(
        new Error('AccessDenied: Access Denied'),
      )
      await expect(
        deleteObjects(COMMON_S3_BUCKET, [{ Key: 'abcd/my file.txt' }]),
      ).rejects.toThrow('Error deleting object: AccessDenied: Access Denied')
    })
  })

  describe(checkObjectScanStatus, () => {
    it('should return true when attachment scan result is NO_THREATS_FOUND', async () => {
      mocks.s3Client.send.mockResolvedValueOnce({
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

      expect(mocks.s3Client.send).toHaveBeenCalledOnce()
      expect(result).toStrictEqual({ isValid: true })
    })

    it('should return error when attachment scan result is in progress', async () => {
      mocks.s3Client.send.mockResolvedValueOnce({
        TagSet: [],
      })

      const result = await checkObjectScanStatus(
        COMMON_S3_BUCKET,
        'abcd/my file.txt',
      )

      expect(mocks.s3Client.send).toHaveBeenCalledOnce()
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
        mocks.s3Client.send.mockResolvedValueOnce({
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

        expect(mocks.s3Client.send).toHaveBeenCalledOnce()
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
      expect(validateObjectKey(validKey)).toBeTruthy()
    })

    it('should return false for an object key with byte length greater than 1024', () => {
      const invalidKey = 'a'.repeat(1025)
      expect(validateObjectKey(invalidKey)).toBe(false)
    })

    it('should return true for an empty object key', () => {
      const emptyKey = ''
      expect(validateObjectKey(emptyKey)).toBeTruthy()
    })

    it('should correctly handle multibyte characters', () => {
      const multibyteKey = 'ü'.repeat(512) // Each 'ü' is 2 bytes in UTF-8
      expect(validateObjectKey(multibyteKey)).toBeTruthy()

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
      expect(validateManualUploadId(validId)).toBeTruthy()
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
