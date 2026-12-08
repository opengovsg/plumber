import { randomUUID } from 'node:crypto'

import { beforeEach, describe, expect, it, vi } from 'vitest'

import { ForbiddenError } from '@/errors/graphql-errors'
import deleteUploadedFile from '@/graphql/mutations/delete-uploaded-file'
import type Flow from '@/models/flow'
import Step from '@/models/step'
import type Context from '@/types/express/context'

import {
  generateMockCollaborator,
  generateMockFlow,
  generateMockStep,
  generateMockUser,
} from './flow.mock'
import { generateMockContext } from './tiles/table.mock'

const mockFlowId = '8c2a70d1-e78b-431e-9069-a4d8f97883f6'
const mockBucket = 'test-bucket'
const mockObjectName = 'some-file.jpg'
const mockObjectKey = `${mockFlowId}s/${mockObjectName}`
const mockS3Id = `s3:${mockBucket}:${mockFlowId}/${randomUUID()}/${mockObjectName}`

const mocks = vi.hoisted(() => ({
  s3Client: {
    send: vi.fn<() => { $metadata: { httpStatusCode: number } }>(() => ({
      $metadata: {
        httpStatusCode: 200,
      },
    })),
  },
  parseS3Id: vi.fn<
    () => { bucket: string; objectKey: string; objectName: string }
  >(() => ({
    bucket: mockBucket,
    objectKey: mockObjectKey,
    objectName: mockObjectName,
  })),
  PutObjectCommand: vi.fn().mockImplementation((input) => ({ input })),
}))

vi.mock(import('@aws-sdk/client-s3'), () => ({
  S3Client: class {
    send = mocks.s3Client.send
  },
  PutObjectCommand: mocks.PutObjectCommand,
  GetObjectCommand: vi.fn(),
  DeleteObjectsCommand: vi.fn(),
}))

const createMockS3Id = (mockFileName: string) =>
  `s3:${mockBucket}:${mockFlowId}/${randomUUID()}/${mockFileName}.txt`

const createMockStep = async (
  context: Context,
  flowId: string,
  position: number,
  params: Record<string, any>,
  config: Record<string, any> = {},
) =>
  generateMockStep(
    context,
    'sendTransactionalEmail',
    'postman',
    'action',
    flowId,
    position,
    params,
    config,
  )

describe('deleteFromS3', () => {
  let context: Context
  let mockFlow: Flow
  beforeEach(async () => {
    vi.clearAllMocks()
    context = await generateMockContext()
    mockFlow = await generateMockFlow(context, mockFlowId)
  })

  it('should successfully delete an object when user owns the flow', async () => {
    await expect(
      deleteUploadedFile(
        {},
        { id: mockS3Id, flowUpdatedAt: String(mockFlow.updatedAt.getTime()) },
        context,
      ),
    ).resolves.toBe(true)
  })

  it('should successfully delete an object when user is an editor of the flow', async () => {
    const editor = await generateMockUser('editor')
    await generateMockCollaborator(
      mockFlow.id,
      editor.id,
      context.currentUser.id,
      'editor',
    )
    context.currentUser = editor

    await expect(
      deleteUploadedFile(
        {},
        { id: mockS3Id, flowUpdatedAt: String(mockFlow.updatedAt.getTime()) },
        context,
      ),
    ).resolves.toBe(true)
  })

  it('should delete object from all other steps within a flow', async () => {
    const fileToDelete = createMockS3Id('test_1')
    await createMockStep(context, mockFlowId, 2, {
      body: 'Test body',
      attachments: [fileToDelete],
    })
    await createMockStep(context, mockFlowId, 2, {
      body: 'Test body',
      attachments: [fileToDelete, createMockS3Id('test_2')],
    })

    await deleteUploadedFile(
      {},
      { id: fileToDelete, flowUpdatedAt: String(mockFlow.updatedAt.getTime()) },
      context,
    )
    const postDeleteSteps = await Step.query().where({ flow_id: mockFlowId })

    postDeleteSteps.forEach((step) => {
      expect(step.parameters.attachments).not.toContain(fileToDelete)
    })
  })

  it('should throw an error if user does not have access to the flow', async () => {
    const nonCollaborator = await generateMockUser('nonCollaborator')
    context.currentUser = nonCollaborator

    await expect(
      deleteUploadedFile(
        {},
        { id: mockS3Id, flowUpdatedAt: String(mockFlow.updatedAt.getTime()) },
        context,
      ),
    ).rejects.toThrow(ForbiddenError)
  })

  it('should throw an error if the user is not an editor or owner of the flow', async () => {
    const viewer = await generateMockUser('viewer')
    await generateMockCollaborator(
      mockFlow.id,
      viewer.id,
      context.currentUser.id,
      'viewer',
    )
    context.currentUser = viewer

    await expect(
      deleteUploadedFile(
        {},
        { id: mockS3Id, flowUpdatedAt: String(mockFlow.updatedAt.getTime()) },
        context,
      ),
    ).rejects.toThrow(ForbiddenError)
  })
})
