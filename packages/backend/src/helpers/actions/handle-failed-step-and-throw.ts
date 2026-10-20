import type { IActionJobData, StepErrorKind } from '@plumber/types'
import { UnrecoverableError, WorkerPro } from '@taskforcesh/bullmq-pro'
import type { JobPro } from '@taskforcesh/bullmq-pro'
import type { Span } from 'dd-trace'

import HttpError from '@/errors/http'
import RetriableError from '@/errors/retriable-error'
import StepError, {
  getStepErrorKind,
  keepErrorKindViaCause,
} from '@/errors/step'
import type ExecutionStep from '@/models/execution-step'

import { MAXIMUM_JOB_ATTEMPTS } from '../default-job-configuration'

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

// oxlint-disable-next-line func-style -- TypeScript only narrows after a never-returning call to a declared function
function handleRetriableError(
  executionError: RetriableError,
  context: HandleFailedStepAndThrowParams['context'],
): never {
  const {
    delayType,
    delayInMs,
    maxAttempts: customMaxAttempts,
  } = executionError

  const { worker, job, isQueueDelayable } = context

  // Use the error's custom max attempts if it specified one
  const maxAttempts = customMaxAttempts ?? MAXIMUM_JOB_ATTEMPTS
  // BullMQ counts a no-attempt re-queue in attemptsStarted, so remove those.
  const attemptsStarted =
    job.attemptsStarted - (job.data?.requeuesWithoutAttempt ?? 0)

  switch (delayType) {
    case 'queue': {
      checkIfAttemptsExhausted(attemptsStarted, maxAttempts, executionError)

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
      checkIfAttemptsExhausted(attemptsStarted, maxAttempts, executionError)
      const groupId = job.opts?.group?.id

      if (groupId) {
        worker.rateLimitGroup(job, delayInMs)
        // oxlint-disable-next-line unicorn/throw-new-error -- BullMQ exposes RateLimitError as a factory function, not a class
        throw WorkerPro.RateLimitError()
      }

      // Like above, this _also_ shouldn't happen and we will pass it to our
      // retry handler for logging.
      throw executionError
    }

    case 'step': {
      // Check if max attempts reached for custom error codes
      checkIfAttemptsExhausted(attemptsStarted, maxAttempts, executionError)
      // OK to pass this through to our worker's retry handler
      throw executionError
    }
  }
}

// oxlint-disable-next-line func-style -- TypeScript only narrows after a never-returning call to a declared function
function handleHttpError(
  executionError: HttpError,
  errorDetails: HandleFailedStepAndThrowParams['errorDetails'],
  kind: StepErrorKind,
): never {
  const retryInfo = executionError.getRetryInfo()

  // Without strictNullChecks, only `=== true` narrows `retryInfo` for the branch below.
  if (retryInfo.retriable === true) {
    throw new RetriableError({
      error: errorDetails ?? undefined,
      delayInMs: retryInfo.delayInMs,
      delayType: 'step',
      kind,
    })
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
    // dd-trace returns null when no span is active.
    span: Span | null
    worker: WorkerPro<IActionJobData>
    job: JobPro<IActionJobData>
  }
}

// oxlint-disable-next-line func-style -- TypeScript only narrows after a never-returning call to a declared function
export function handleFailedStepAndThrow(
  params: HandleFailedStepAndThrowParams,
): never {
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
      return handleRetriableError(executionError, context)
    }

    if (executionError instanceof HttpError) {
      return handleHttpError(
        executionError,
        errorDetails,
        getStepErrorKind(params.executionError),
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
