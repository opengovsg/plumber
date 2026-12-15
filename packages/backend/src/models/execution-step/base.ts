import type { IExecutionStepMetadata, IJSONObject } from '@plumber/types'

import Base from '../base'

// IMPORTANT: Holds columns only. Analytics reads through it without loading the app config.
class BaseExecutionStep extends Base {
  id!: string
  executionId!: string
  stepId!: string
  dataIn!: IJSONObject
  dataOut!: IJSONObject | null
  errorDetails?: IJSONObject | null
  status!: 'success' | 'failure'
  appKey?: string | null
  jobId?: string | null
  metadata!: IExecutionStepMetadata
  key?: string | null

  static tableName = 'execution_steps'

  static jsonSchema = {
    type: 'object',

    properties: {
      id: { type: 'string', format: 'uuid' },
      executionId: { type: 'string', format: 'uuid' },
      stepId: { type: 'string' },
      dataIn: { type: ['object', 'null'] },
      dataOut: { type: ['object', 'null'] },
      status: { type: 'string', enum: ['success', 'failure'] },
      errorDetails: { type: ['object', 'null'] },
      appKey: { type: ['string', 'null'] },
      jobId: { type: ['string', 'null'] },
      key: { type: ['string', 'null'] },
      metadata: {
        type: 'object',
        properties: {
          isMock: {
            type: 'boolean',
          },
          // this is purely used to tell frontend that there is a past test submission
          lastTestSubmissionDate: {
            type: 'string',
          },
          formFieldIds: {
            type: 'array',
            items: { type: 'string' },
          },
          iteration: {
            type: 'number',
          },
          iterationStatus: {
            type: 'object',
          },
          isLastIteration: {
            type: 'boolean',
          },
          isLastStep: {
            type: 'boolean',
          },
        },
      },
    },
  }
}

export default BaseExecutionStep
