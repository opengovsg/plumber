import { ForbiddenError } from '@/errors/graphql-errors'
import {
  COMMON_S3_BUCKET,
  deleteObjects,
  parseS3Id,
  validateManualUploadId,
} from '@/helpers/s3'
import Step from '@/models/step'

import type { MutationResolvers } from '../__generated__/types.generated'

const deleteUploadedFile: NonNullable<
  MutationResolvers['deleteUploadedFile']
> = async (_parent, params, context) => {
  const { id, flowUpdatedAt } = params

  if (!validateManualUploadId(id)) {
    throw new Error('Invalid id')
  }

  const s3Id = parseS3Id(id)

  if (!s3Id) {
    throw new Error('Invalid id')
  }

  const { objectKey } = s3Id

  // check if user is an editor of the flow
  const flowId = objectKey.split('/')[0]

  const flow = await context.currentUser
    .withAccessibleFlows({ requiredRole: 'editor' })
    .findOne({ id: flowId })

  if (!flow) {
    throw new ForbiddenError(
      'You do not have sufficient permissions for this pipe',
    )
  }

  flow.assertNotUpdatedSince(flowUpdatedAt, context.currentUser.id)

  // only postman has attachments
  // Get all postman steps and update attachments in a single transaction
  await Step.transaction(async (trx) => {
    const steps = await Step.query(trx).where({
      flow_id: flowId,
      app_key: 'postman',
    })

    // Remove attachment from all steps that contain it
    await Promise.all(
      steps.map(
        async (step: {
          id: string
          parameters: { attachments?: string[] }
        }) => {
          const { id: stepId, parameters } = step
          const { attachments = [] } = parameters

          if (attachments.length > 0 && attachments.includes(id)) {
            await Step.query(trx)
              .patch({
                parameters: {
                  ...parameters,
                  attachments: attachments.filter((a) => a !== id),
                },
              })
              .where('steps.id', stepId)
          }
        },
      ),
    )
  })

  return await deleteObjects(COMMON_S3_BUCKET, [{ Key: objectKey }])
}

export default deleteUploadedFile
