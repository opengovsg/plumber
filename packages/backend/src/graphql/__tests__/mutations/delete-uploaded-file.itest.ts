import { randomUUID } from 'node:crypto'

import { NoSuchKey } from '@aws-sdk/client-s3'
import type { IJSONObject, IStepConfig } from '@plumber/types'
import { beforeEach, describe, expect, it } from 'vitest'

import { ForbiddenError } from '@/errors/graphql-errors'
import deleteUploadedFile from '@/graphql/mutations/delete-uploaded-file'
import { COMMON_S3_BUCKET, getObjectFromS3Id, putObject } from '@/helpers/s3'
import type Flow from '@/models/flow'
import Step from '@/models/step'
import { mockS3 } from '@/test/msw/s3'
import { server } from '@/test/msw/server'
import type Context from '@/types/express/context'

import {
  generateMockCollaborator,
  generateMockFlow,
  generateMockStep,
  generateMockUser,
} from './flow.mock'
import { generateMockContext } from './tiles/table.mock'

const mockFlowId = '8c2a70d1-e78b-431e-9069-a4d8f97883f6'
const mockObjectKey = `${mockFlowId}/${randomUUID()}/some-file.jpg`
const mockS3Id = `s3:${COMMON_S3_BUCKET}:${mockObjectKey}`

const createMockS3Id = (mockFileName: string) =>
  `s3:${COMMON_S3_BUCKET}:${mockFlowId}/${randomUUID()}/${mockFileName}.txt`

const createMockStep = async (
  context: Context,
  flowId: string,
  position: number,
  params: IJSONObject,
  config: IStepConfig = {},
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
    server.use(...mockS3().handlers)
    context = await generateMockContext()
    mockFlow = await generateMockFlow(context, mockFlowId)
  })

  it('should successfully delete an object when user owns the flow', async () => {
    await putObject({
      bucket: COMMON_S3_BUCKET,
      objectKey: mockObjectKey,
      body: 'file contents',
    })

    await expect(
      deleteUploadedFile(
        {},
        { id: mockS3Id, flowUpdatedAt: mockFlow.updatedAt },
        context,
      ),
    ).resolves.toBe(true)
    await expect(getObjectFromS3Id(mockS3Id)).rejects.toThrow(NoSuchKey)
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
        { id: mockS3Id, flowUpdatedAt: mockFlow.updatedAt },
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
      { id: fileToDelete, flowUpdatedAt: mockFlow.updatedAt },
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
        { id: mockS3Id, flowUpdatedAt: mockFlow.updatedAt },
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
        { id: mockS3Id, flowUpdatedAt: mockFlow.updatedAt },
        context,
      ),
    ).rejects.toThrow(ForbiddenError)
  })
})
