import type { IActionJobData, StepErrorKind } from '@plumber/types'
import { UnrecoverableError, WorkerPro } from '@taskforcesh/bullmq-pro'
import type { JobPro } from '@taskforcesh/bullmq-pro'
import type { Span } from 'dd-trace'

import HttpError from '@/errors/http'
import RetriableError, { DEFAULT_DELAY_MS } from '@/errors/retriable-error'
import StepError, {
  getStepErrorKind,
  keepErrorKindViaCause,
} from '@/errors/step'
import type ExecutionStep from '@/models/execution-step'

import { MAXIMUM_JOB_ATTEMPTS } from '../default-job-configuration'
import { pauseGroup } from './extend-group-pause'

/**
 * For queue and group delays, we need to manually check for max attempts ourselves
 * because throwing RateLimitError is not a real error.
 * Also, it does not increase attemptsMade so we need to use attemptsStarted
 * to check if we've reached the max attempts.
 */
const checkIfAttemptsExhausted = (
  attemptsStarted: number,
  maxAttempts: number,
  executionError: RetriableError,
): void | never => {
  if (attemptsStarted >= maxAttempts) {
    throw new UnrecoverableError(JSON.stringify(executionError))
  }
}

const handleRetriableError = async (
  executionError: RetriableError,
  context: HandleFailedStepAndThrowParams['context'],
): Promise<never> => {
  const {
    delayType,
    delayInMs,
    maxAttempts: customMaxAttempts,
  } = executionError

  const { worker, job, isQueueDelayable } = context

  // Use the error's custom max attempts if it specified one
  const maxAttempts = customMaxAttempts ?? MAXIMUM_JOB_ATTEMPTS

  switch (delayType) {
    case 'queue': {
      checkIfAttemptsExhausted(job.attemptsStarted, maxAttempts, executionError)

      if (isQueueDelayable) {
        worker.rateLimit(delayInMs)
        // oxlint-disable-next-line unicorn/throw-new-error -- BullMQ exposes RateLimitError as a factory function, not a class
        throw WorkerPro.RateLimitError()
      }

      // This shouldn't happen (most likely, there is some re-used code in
      // actions).
      //
      // We pass this through to our worker's retry handler
      // (exponentialBackoffWithJitter), which will log it as an error and fire
      // off a small alert.
      throw executionError
    }

    case 'group': {
      const groupId = job.opts?.group?.id

      if (groupId) {
        // Pause before the exhaustion check, so the group's next job also waits after a final 429.
        // A failed pause propagates as a retriable internal failure.
        await pauseGroup({
          queueName: worker.name,
          groupId,
          delayInMs,
          applyPause: async (pauseMs) => {
            await worker.rateLimitGroup(job, pauseMs)
          },
        })
        checkIfAttemptsExhausted(
          job.attemptsStarted,
          maxAttempts,
          executionError,
        )
        // oxlint-disable-next-line unicorn/throw-new-error -- BullMQ exposes RateLimitError as a factory function, not a class
        throw WorkerPro.RateLimitError()
      }

      checkIfAttemptsExhausted(job.attemptsStarted, maxAttempts, executionError)

      // Like above, this _also_ shouldn't happen and we will pass it to our
      // retry handler for logging.
      throw executionError
    }

    case 'step': {
      // Check if max attempts reached for custom error codes
      checkIfAttemptsExhausted(job.attemptsStarted, maxAttempts, executionError)
      // OK to pass this through to our worker's retry handler
      throw executionError
    }
  }
}

/** A group pause has no BullMQ backoff, so it doubles here instead. */
const getGroupRateLimitDelayInMs = (
  retryAfterDelayInMs: number | 'default',
  attemptsStarted: number,
): number =>
  retryAfterDelayInMs === 'default'
    ? DEFAULT_DELAY_MS * 2 ** Math.max(attemptsStarted - 1, 0)
    : retryAfterDelayInMs

const handleHttpError = async (
  executionError: HttpError,
  errorDetails: HandleFailedStepAndThrowParams['errorDetails'],
  kind: StepErrorKind,
  context: HandleFailedStepAndThrowParams['context'],
): Promise<never> => {
  const retryInfo = executionError.getRetryInfo()

  // Without strictNullChecks, only `=== true` narrows `retryInfo` for the branch below.
  if (retryInfo.retriable === true) {
    const { job } = context

    const shouldDelayGroup =
      context.delayGroupOnRateLimit === true &&
      executionError.response.status === 429 &&
      job.opts?.group?.id !== undefined

    if (shouldDelayGroup) {
      return await handleRetriableError(
        new RetriableError({
          error: errorDetails ?? undefined,
          delayInMs: getGroupRateLimitDelayInMs(
            retryInfo.delayInMs,
            job.attemptsStarted,
          ),
          delayType: 'group',
          kind,
        }),
        context,
      )
    }

    const stepRetryError = new RetriableError({
      error: errorDetails ?? undefined,
      delayInMs: retryInfo.delayInMs,
      delayType: 'step',
      kind,
    })

    // Group pauses skip `attemptsMade`, so only `attemptsStarted` caps the total requests.
    if (context.delayGroupOnRateLimit === true) {
      return await handleRetriableError(stepRetryError, context)
    }

    throw stepRetryError
  }

  if (retryInfo.reason === 'retry-after-too-long') {
    throw new UnrecoverableError(
      `Retry-After (${retryInfo.retryAfterMs}ms) is too long!`,
    )
  }

  throw new UnrecoverableError(JSON.stringify(errorDetails))
}

interface HandleFailedStepAndThrowParams {
  errorDetails: ExecutionStep['errorDetails']

  // This is thrown from app.run, which _in theory_ can be anything.
  executionError: unknown

  context: {
    isQueueDelayable: boolean
    // Set from IAppQueue.delayGroupOnRateLimit.
    delayGroupOnRateLimit?: boolean
    // dd-trace returns null when no span is active.
    span: Span | null
    worker: WorkerPro<IActionJobData>
    job: JobPro<IActionJobData>
  }
}

export const handleFailedStepAndThrow = async (
  params: HandleFailedStepAndThrowParams,
): Promise<never> => {
  let { executionError } = params
  const { errorDetails, context } = params
  const { span, job } = context

  // Edge case as some actions throw StepError now, but others don't.
  if (executionError instanceof StepError) {
    executionError = executionError.cause
  }

  // Inspect the error / failure reason, and determine if we can retry the step.
  try {
    // Retrying cannot fix the user's configuration, but a transient HTTP
    // failure behind it may clear, so `handleHttpError` decides for those.
    // A RetriableError's kind only labels its final failure.
    const isConfigStepError =
      params.executionError instanceof StepError &&
      params.executionError.kind === 'config'

    const hasHttpCause = executionError instanceof HttpError

    if (isConfigStepError && !hasHttpCause) {
      throw new UnrecoverableError(JSON.stringify(errorDetails))
    }

    if (executionError instanceof RetriableError) {
      return await handleRetriableError(executionError, context)
    }

    if (executionError instanceof HttpError) {
      return await handleHttpError(
        executionError,
        errorDetails,
        getStepErrorKind(params.executionError),
        context,
      )
    }

    // All other errors cannot be retried.
    throw new UnrecoverableError(JSON.stringify(errorDetails))
  } catch (finalError) {
    // Update span and execution status as necessary.
    // Use the error's custom max attempts if it specified one.
    const effectiveMaxAttempts =
      (executionError instanceof RetriableError
        ? executionError.maxAttempts
        : undefined) ?? MAXIMUM_JOB_ATTEMPTS

    const isRetriable =
      !(finalError instanceof UnrecoverableError) &&
      // -1 is needed because BullMQ only increments attemptsMade _after_ the
      // job processor finishes, but we're currently still inside the job
      // processor.
      job.attemptsMade < effectiveMaxAttempts - 1

    span?.addTags({
      willRetry: isRetriable ? 'true' : 'false',
    })

    // If we threw a different error here, attach the original as the cause to keep its kind.
    const isCreatedHere =
      finalError instanceof UnrecoverableError ||
      (finalError instanceof RetriableError && finalError !== executionError)

    if (isCreatedHere) {
      keepErrorKindViaCause(finalError, params.executionError)
    }

    throw finalError
  }
}
