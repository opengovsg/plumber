/**
 * Business rules:
 * - "`config` never retries, unless its cause is an `HttpError` that `handleHttpError` retries."
 */
import type { IActionJobData, StepErrorKind } from '@plumber/types'
import { UnrecoverableError } from '@taskforcesh/bullmq-pro'
import type { JobPro } from '@taskforcesh/bullmq-pro'
import type { Span } from 'dd-trace'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type HttpError from '@/errors/http'
import RetriableError from '@/errors/retriable-error'
import StepError, { getStepErrorKind } from '@/errors/step'
import { makeHttpError } from '@/test/make-http-error'

import { handleFailedStepAndThrow } from '../actions'
import { MAXIMUM_JOB_ATTEMPTS } from '../default-job-configuration'

const addSpanTags = vi.fn<Span['addTags']>()

const TWELVE_HOURS_IN_SECONDS = 12 * 60 * 60

const makeConfigStepError = (cause: HttpError): StepError =>
  new StepError({ name: 'n', solution: 's', kind: 'config', cause })

const runWith = async (
  executionError: unknown,
  attemptsMade = 0,
): Promise<unknown> => {
  try {
    await handleFailedStepAndThrow({
      errorDetails: {},
      executionError,
      context: {
        isQueueDelayable: false,
        span: { addTags: addSpanTags } as unknown as Span,
        worker: {} as never,
        job: { attemptsMade } as unknown as JobPro<IActionJobData>,
      },
    })
  } catch (error) {
    return error
  }

  return expect.unreachable()
}

const RETRIABLE_CASES: [string, HttpError][] = [
  [
    'Retry-After of 15s',
    makeHttpError({ status: 422, headers: { 'retry-after': '15' } }),
  ],
  [
    'Retry-After of exactly 12h',
    makeHttpError({
      status: 422,
      headers: { 'retry-after': `${TWELVE_HOURS_IN_SECONDS}` },
    }),
  ],
  ['status 504', makeHttpError({ status: 504 })],
  ['status 429', makeHttpError({ status: 429 })],
  ['ETIMEDOUT', makeHttpError({ message: 'connect ETIMEDOUT 10.0.0.1:443' })],
  ['ECONNRESET', makeHttpError({ message: 'read ECONNRESET' })],
]

const UNRETRIABLE_CASES: [string, HttpError][] = [
  ['status 400', makeHttpError({ status: 400 })],
  ['status 503', makeHttpError({ status: 503 })],
  [
    'Retry-After over 12h, even on a 429',
    makeHttpError({
      status: 429,
      headers: { 'retry-after': `${TWELVE_HOURS_IN_SECONDS + 1}` },
    }),
  ],
  ['ECONNREFUSED', makeHttpError({ message: 'connect ECONNREFUSED' })],
]

describe('HttpError retry', () => {
  it.each(RETRIABLE_CASES)('retries on %s', (_, error) => {
    expect(error.getRetryInfo().retriable).toBe(true)
  })

  it.each(UNRETRIABLE_CASES)('does not retry on %s', (_, error) => {
    expect(error.getRetryInfo().retriable).toBe(false)
  })
})

describe('handleFailedStepAndThrow retry rules', () => {
  beforeEach(() => {
    addSpanTags.mockClear()
  })

  describe('agrees with HttpError retry', () => {
    it.each([...RETRIABLE_CASES, ...UNRETRIABLE_CASES])(
      'for a raw HttpError and every StepError kind on %s',
      async (_, httpError) => {
        const expected = httpError.getRetryInfo().retriable
          ? RetriableError
          : UnrecoverableError

        const errors = [
          httpError,
          ...(['config', 'third-party', 'internal'] as const).map(
            (kind) =>
              new StepError({
                name: 'n',
                solution: 's',
                kind,
                cause: httpError,
              }),
          ),
        ]

        for (const error of errors) {
          await expect(runWith(error)).resolves.toBeInstanceOf(expected)
        }
      },
    )
  })

  it('never retries a config StepError caused by an unretriable HTTP 400', async () => {
    const error = makeConfigStepError(makeHttpError({ status: 400 }))

    await expect(runWith(error)).resolves.toBeInstanceOf(UnrecoverableError)
    expect(addSpanTags).toHaveBeenCalledWith({ willRetry: 'false' })
  })

  it('never retries a config StepError without a cause', async () => {
    const error = new StepError({ name: 'n', solution: 's', kind: 'config' })

    await expect(runWith(error)).resolves.toBeInstanceOf(UnrecoverableError)
    expect(addSpanTags).toHaveBeenCalledWith({ willRetry: 'false' })
  })

  it('retries a config StepError caused by a retriable HTTP 429 while attempts remain', async () => {
    const error = makeConfigStepError(makeHttpError({ status: 429 }))

    await expect(runWith(error)).resolves.toBeInstanceOf(RetriableError)
    expect(addSpanTags).toHaveBeenCalledWith({ willRetry: 'true' })
  })

  it('keeps the config kind as a hidden cause on the final attempt', async () => {
    const error = makeConfigStepError(makeHttpError({ status: 429 }))

    const thrown = (await runWith(error, MAXIMUM_JOB_ATTEMPTS - 1)) as Error

    expect(addSpanTags).toHaveBeenCalledWith({ willRetry: 'false' })
    expect(thrown.cause).toBe(error)
    expect(getStepErrorKind(thrown.cause)).toBe('config')
  })

  it('keeps the config kind when the Retry-After is too long', async () => {
    const error = makeConfigStepError(
      makeHttpError({
        status: 429,
        headers: { 'retry-after': `${TWELVE_HOURS_IN_SECONDS + 1}` },
      }),
    )

    const thrown = (await runWith(error)) as Error

    expect(thrown).toBeInstanceOf(UnrecoverableError)
    expect(thrown.message).toBe(
      `Retry-After (${(TWELVE_HOURS_IN_SECONDS + 1) * 1000}ms) is too long!`,
    )
    expect(addSpanTags).toHaveBeenCalledWith({ willRetry: 'false' })
    expect(getStepErrorKind(thrown.cause)).toBe('config')
  })

  it.each<StepErrorKind>(['third-party', 'internal'])(
    'still retries a %s StepError caused by a retriable HTTP error',
    async (kind) => {
      const error = new StepError({
        name: 'n',
        solution: 's',
        kind,
        cause: makeHttpError({ status: 504 }),
      })

      await expect(runWith(error)).resolves.toBeInstanceOf(RetriableError)
      expect(addSpanTags).toHaveBeenCalledWith({ willRetry: 'true' })
    },
  )
})
