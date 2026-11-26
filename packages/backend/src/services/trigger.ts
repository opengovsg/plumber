import { randomUUID } from 'node:crypto'

import type { IJSONObject, ITriggerItem } from '@plumber/types'
import { UnrecoverableError } from '@taskforcesh/bullmq-pro'
import { z } from 'zod'

import { getErrorDetailsKind } from '@/errors/step'
import { countExecutionEnd } from '@/helpers/execution-end'
import { retryOnTransientDbError } from '@/helpers/retry-on-transient-db-error'
import Execution from '@/models/execution'
import type ExecutionStep from '@/models/execution-step'
import Step from '@/models/step'

import { shouldTriggerProceed } from './helpers/should-trigger-proceed'

export interface ProcessTriggerOptions {
  flowId: string
  stepId: string
  triggerItem?: ITriggerItem
  error?: IJSONObject
  testRun?: boolean
}

const customWebhookResponseSchema = z.object({
  contentType: z.string(),
  body: z.string(),
})

export type CustomWebhookResponse = z.infer<typeof customWebhookResponseSchema>

interface ProcessTriggerResult {
  flowId: string
  stepId: string
  executionId: string | null
  executionStep: ExecutionStep | null
  shouldExecute: boolean
  customWebhookResponse?: CustomWebhookResponse
}

const getCustomWebhookResponse = (
  step: Step,
): CustomWebhookResponse | undefined => {
  const customWebhookResponse =
    step.config?.adminOverride?.customWebhookResponse

  if (step.appKey !== 'webhook' || !customWebhookResponse) {
    return undefined
  }

  const parsed = customWebhookResponseSchema.safeParse(customWebhookResponse)

  if (parsed.success) {
    return parsed.data
  }

  return undefined
}

// TODO(ian): change this function name, it's basically just storing trigger data
export const processTrigger = async (
  options: ProcessTriggerOptions,
): Promise<ProcessTriggerResult> => {
  const { flowId, stepId, triggerItem, error, testRun } = options

  const step = await retryOnTransientDbError(
    () =>
      Step.query().findById(stepId).withGraphFetched('flow').throwIfNotFound(),
    { context: { flowId, stepId } },
  )

  if (step.flow?.config?.isForceClogged) {
    throw new UnrecoverableError(`Pipe ${flowId} has been force clogged`)
  }

  // only need to check if can proceed if there is no error and not a test run
  // if error, skip and let the error throw
  if (!error && !testRun) {
    const result = await shouldTriggerProceed({
      ...options,
      stepAppKey: step.appKey,
    })

    if (!result?.shouldExecute) {
      return result
    }
  }

  // We store all metadata except internalId
  const { internalId: _, ...metadataToStore } = triggerItem?.meta ?? {}

  // non-FormSG triggers or test runs proceed without advisory lock.
  // Both inserts share one transaction so a partial failure rolls back before
  // any retry, avoiding orphan execution rows with no step.
  // we generate an execution id and execution step id here instead of relying on the db generation to prevent possibility of duplicate entry during retries
  const executionId = randomUUID()
  const executionStepId = randomUUID()

  const { execution, executionStep } = await retryOnTransientDbError(
    () =>
      Execution.transaction(async (trx) => {
        const execution = await Execution.query(trx)
          .insert({
            id: executionId,
            flowId,
            testRun,
            internalId: triggerItem?.meta.internalId,
            ...(error && { status: 'failure' }),
          })
          .onConflict('id')
          .ignore()

        const executionStep = await execution
          .$relatedQuery('executionSteps', trx)
          .insertAndFetch({
            id: executionStepId,
            stepId: step.id,
            status: error ? 'failure' : 'success',
            dataIn: step.parameters,
            dataOut: error ? null : triggerItem?.raw,
            errorDetails: error,
            appKey: step.appKey,
            metadata: metadataToStore ?? {},
            key: step.key,
          })
          .onConflict('id')
          .ignore()

        return { execution, executionStep }
      }),
    { context: { flowId, stepId } },
  )

  // Counted after the retries, so a commit whose reply was lost counts once.
  if (error) {
    countExecutionEnd({ testRun: Boolean(testRun) }, getErrorDetailsKind(error))
  }

  const customWebhookResponse = getCustomWebhookResponse(step)

  return {
    flowId,
    stepId,
    executionId: execution.id,
    executionStep,
    shouldExecute: true,
    customWebhookResponse,
  }
}
