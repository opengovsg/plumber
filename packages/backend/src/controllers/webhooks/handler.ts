import { randomUUID } from 'node:crypto'

import type { IRequest, ITriggerItem, SubtriggerData } from '@plumber/types'
import type { Response } from 'express'
import { isEmpty, memoize } from 'lodash'
import { RateLimiterRedis, RateLimiterRes } from 'rate-limiter-flexible'
import { z } from 'zod'

import { createRedisClient, REDIS_DB_INDEX } from '@/config/redis'
import { checkWebhookBodyShape } from '@/helpers/check-webhook-body-shape'
import { DEFAULT_JOB_OPTIONS } from '@/helpers/default-job-configuration'
import globalVariable from '@/helpers/global-variable'
import logger from '@/helpers/logger'
import { retryOnTransientDbError } from '@/helpers/retry-on-transient-db-error'
import tracer from '@/helpers/tracer'
import Flow from '@/models/flow'
import { enqueueActionJob } from '@/queues/action'
import { processSubTrigger } from '@/services/sub-trigger'
import { processTrigger } from '@/services/trigger'
import type { CustomWebhookResponse } from '@/services/trigger'

const DEFAULT_MAX_QPS = 10

const redisRateLimitClient = createRedisClient(REDIS_DB_INDEX.RATE_LIMIT)

// Memoize to prevent high QPS flows with different limits from creating a hot
// path.
const getRateLimiter = memoize(
  (maxQps: number): RateLimiterRedis =>
    new RateLimiterRedis({
      points: maxQps,
      duration: 1,

      keyPrefix: 'webhook-rate',
      storeClient: redisRateLimitClient,
    }),
)

const sendWebhookResponse = async (
  response: Response,
  customWebhookResponse?: CustomWebhookResponse,
) => {
  if (customWebhookResponse) {
    response.setHeader('Content-Type', customWebhookResponse.contentType)

    return response.status(200).send(customWebhookResponse.body)
  }

  return response.sendStatus(200)
}

export default async (request: IRequest, response: Response) => {
  const span = tracer.scope().active()
  span?.setOperationName('webhooks.handler')

  let flowId: string

  try {
    flowId = z.string().uuid().parse(request.params.flowId)
  } catch {
    logger.info(`Invalid webhook flow id ${request.params.flowId}, not uuid`)

    return response.sendStatus(404)
  }

  // Storing the body as dataOut clones and serialises it, which costs O(array length) and recurses per level.
  const bodyShape = checkWebhookBodyShape(request.body)

  if (bodyShape !== 'ok') {
    logger.warn('Rejected webhook body with an unsupported shape', {
      event: 'webhook-body-shape-rejected',
      flowId,
      bodyShape,
    })

    return response.sendStatus(400)
  }

  const flow = await retryOnTransientDbError(
    () => Flow.query().findById(flowId).withGraphJoined('user'),
    { context: { flowId } },
  )

  if (!flow) {
    logger.info(`Flow not found for webhook id ${flowId}`)

    return response.sendStatus(404)
  }

  if (flow.config?.isForceClogged) {
    return response.sendStatus(423)
  }

  const { maxQps = DEFAULT_MAX_QPS, rejectIfOverMaxQps = true } =
    flow.config ?? {}

  const rateLimiter = getRateLimiter(maxQps)

  try {
    await rateLimiter.consume(flowId)
  } catch (error) {
    if (error instanceof RateLimiterRes) {
      logger.warn(`Rate limited flow ${flowId}`, {
        event: 'webhook-rate-limited',
        flowId,
        // Lets the rate-limit Datadog workflow email the pipe owner.
        flowName: flow.name,
        ownerEmail: flow.user.email,
        maxQps,
        // IMPORTANT: unverified. Checking the signature here would add work to
        // every rejected request during a flood.
        fromFormSg: request.headers['x-formsg-signature'] !== undefined,
      })

      if (rejectIfOverMaxQps) {
        return response.sendStatus(429)
      }
    }
  }

  let internalId: string = randomUUID()
  const testRun = !flow.active

  const triggerStep = await retryOnTransientDbError(
    () => flow.getTriggerStep(),
    { context: { flowId } },
  )

  const triggerApp = await triggerStep?.getApp()

  if (!triggerApp) {
    logger.info(`Trigger app not set up for flow ${flowId}`)

    return response.sendStatus(404)
  }

  const isWebhookApp = ['formsg', 'webhook', 'gathersg'].includes(
    triggerApp.key,
  )

  if (!isWebhookApp) {
    logger.info(`Invalid trigger app for flow${flowId}`)

    return response.sendStatus(404)
  }

  const triggerCommand = await triggerStep?.getTriggerCommand()

  // If trigger event is not selected, this should also return 404
  if (triggerCommand?.type !== 'webhook') {
    logger.info(
      `Trigger command not found or is not webhook type for flow${flowId}`,
    )

    return response.sendStatus(404)
  }

  let isSubtrigger = false
  /**
   * This is the workflow data which is currently mrf workflow content only
   */
  let subtriggerData: SubtriggerData | undefined

  if (triggerApp.auth?.verifyWebhook) {
    const $ = await globalVariable({
      flow,
      connection: await retryOnTransientDbError(
        () => triggerStep.$relatedQuery('connection'),
        { context: { flowId, stepId: triggerStep.id } },
      ),
      app: triggerApp,
      step: triggerStep,
      request,
    })

    const verifyResult = await triggerApp.auth.verifyWebhook($)

    if (!verifyResult.verified || !verifyResult.internalId) {
      return response.sendStatus(401)
    }

    internalId = verifyResult.internalId
    isSubtrigger = verifyResult.isSubtrigger ?? false
    subtriggerData = verifyResult.subtriggerData
  }

  // in case trigger type is 'webhook'
  let payload = request.body

  // in case it's our built-in generic webhook trigger
  if (isWebhookApp) {
    payload = {
      ...(isEmpty(request.query) ? {} : { _query: request.query }),
      ...request.body,
    }
  }

  const triggerItem: ITriggerItem = {
    raw: payload,
    meta: {
      internalId,
    },
  }

  // Handle MRF sub-trigger (subsequent workflow step submissions)
  if (!testRun && isSubtrigger && subtriggerData !== undefined) {
    const subTriggerResult = await processSubTrigger({
      flowId,
      triggerItem,
      subtriggerData,
    })

    span?.addTags({
      flowId,
      executionId: subTriggerResult?.executionId,
      appKey: triggerApp.key,
      testRun,
      isSubTrigger: true,
    })

    // No existing execution found or MRF step not found - return 200 but skip processing
    if (!subTriggerResult) {
      return response.sendStatus(200)
    }

    const { executionId, nextStep } = subTriggerResult

    // Enqueue the next step after the MRF action step
    if (nextStep) {
      const jobName = `${executionId}-${nextStep.id}`

      const jobData = {
        flowId,
        executionId,
        stepId: nextStep.id,
      }

      await enqueueActionJob({
        appKey: nextStep.appKey,
        actionKey: nextStep.key,
        jobName,
        jobData,
        jobOptions: DEFAULT_JOB_OPTIONS,
      })
    }

    return response.sendStatus(200)
  }

  /**
   * NOTE: special case for when FormSG calls Plumber's webhook twice for payment forms.
   * Plumber will still return a 200 status code, so that FormSG does not auto-retry,
   * but Plumber not enqueue the job.
   */
  const { executionId, shouldExecute, customWebhookResponse } =
    await processTrigger({
      flowId,
      stepId: triggerStep.id,
      triggerItem,
      testRun,
    })

  span?.addTags({
    flowId,
    executionId,
    stepId: triggerStep.id,
    appKey: triggerApp.key,
    testRun,
  })

  if (testRun || !shouldExecute) {
    return sendWebhookResponse(response, customWebhookResponse)
  }

  if (!executionId) {
    logger.error('Webhook trigger did not create an execution', {
      flowId,
      stepId: triggerStep.id,
    })

    return response.sendStatus(500)
  }

  const nextStep = await retryOnTransientDbError(
    () => triggerStep.getNextStep(),
    { context: { flowId, stepId: triggerStep.id } },
  )

  if (!nextStep) {
    logger.error('Webhook trigger has no next step', {
      flowId,
      stepId: triggerStep.id,
      executionId,
    })

    return response.sendStatus(500)
  }

  const jobName = `${executionId}-${nextStep.id}`

  const jobData = {
    flowId,
    executionId,
    stepId: nextStep.id,
  }

  await enqueueActionJob({
    appKey: nextStep.appKey,
    actionKey: nextStep.key,
    jobName,
    jobData,
    jobOptions: DEFAULT_JOB_OPTIONS,
  })

  return sendWebhookResponse(response, customWebhookResponse)
}
