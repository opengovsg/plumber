import type {
  IActionJobData,
  IApp,
  IJSONObject,
  StepErrorKind,
} from '@plumber/types'
import { UnrecoverableError, WorkerPro } from '@taskforcesh/bullmq-pro'
import type { JobPro } from '@taskforcesh/bullmq-pro'
import type { Span } from 'dd-trace'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import RetriableError from '@/errors/retriable-error'
import StepError, { getStepErrorKind } from '@/errors/step'
import { MAXIMUM_JOB_ATTEMPTS } from '@/helpers/default-job-configuration'
import type Step from '@/models/step'
import { makeHttpError } from '@/test/make-http-error'

import { doesActionProcessFiles, handleFailedStepAndThrow } from '../actions'

const mocks = vi.hoisted(() => ({
  workerRateLimit: vi.fn<WorkerPro['rateLimit']>(),
  workerRateLimitGroup: vi.fn<WorkerPro['rateLimitGroup']>(),
  setExecutionStatus:
    vi.fn<(typeof import('@/models/execution'))['default']['setStatus']>(),
  addSpanTags: vi.fn<Span['addTags']>(),
}))

const MOCK_CONTEXT = {
  isQueueDelayable: false,
  span: {
    addTags: mocks.addSpanTags,
  } as unknown as Span,
  worker: {
    rateLimit: mocks.workerRateLimit,
    rateLimitGroup: mocks.workerRateLimitGroup,
  } as unknown as WorkerPro<IActionJobData>,
  job: {
    attemptsMade: 1,
  } as unknown as JobPro<IActionJobData>,
} satisfies Parameters<typeof handleFailedStepAndThrow>[0]['context']

// oxlint-disable-next-line unicorn/throw-new-error -- BullMQ exposes RateLimitError as a factory function, not a class
const BULLMQ_RATE_LIMIT_ERROR = WorkerPro.RateLimitError()

vi.mock('@/apps', () => ({
  default: {
    'test-app': {
      key: 'test-app',
      actions: [
        { key: 'action1', doesFileProcessing: (_s: Step) => true },
        { key: 'action2', doesFileProcessing: (_s: Step) => false },
      ],
    } as IApp,
    'legacy-app': {
      key: 'legacy-app',
      actions: [{ key: 'action1' }],
    } as IApp,
  },
}))

vi.mock('@/models/execution', () => ({
  default: {
    setStatus: mocks.setExecutionStatus,
  },
}))

describe('action helper functions', () => {
  afterEach(() => {
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  describe(doesActionProcessFiles, () => {
    it('returns true for actions that process files', () => {
      const result = doesActionProcessFiles({
        appKey: 'test-app',
        key: 'action1',
      } as Step)

      expect(result).toStrictEqual(true)
    })

    it('returns false for actions that do not process files', () => {
      const result = doesActionProcessFiles({
        appKey: 'test-app',
        key: 'action2',
      } as Step)

      expect(result).toStrictEqual(false)
    })

    it('assumes that action does not process files if flag is not specified', () => {
      const result = doesActionProcessFiles({
        appKey: 'legacy-app',
        key: 'action1',
      } as Step)

      expect(result).toStrictEqual(false)
    })

    it('returns false for actions that do not exist', () => {
      const result = doesActionProcessFiles({
        appKey: 'test-app',
        key: 'herp',
      } as Step)

      expect(result).toStrictEqual(false)
    })

    it('returns false for apps that do not exist', () => {
      const result = doesActionProcessFiles({
        appKey: 'topkek',
        key: 'action1',
      } as Step)

      expect(result).toStrictEqual(false)
    })
  })

  describe(handleFailedStepAndThrow, () => {
    const EMPTY_HTTP_ERROR = makeHttpError()

    beforeEach(() => {
      vi.useFakeTimers()
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    describe('HTTPError handling', () => {
      it.each([
        { retryAfter: '31 Oct 2023 00:01:00 GMT', expectedResult: 60_000 },
        { retryAfter: '15', expectedResult: 15_000 },
      ])(
        'retries if valid Retry-After ($retryAfter) is in headers',
        ({ retryAfter, expectedResult }) => {
          vi.setSystemTime(new Date('31 Oct 2023 00:00:00 GMT'))

          const error = makeHttpError({
            headers: {
              'retry-after': retryAfter,
            },
          })

          let thrown: unknown

          try {
            handleFailedStepAndThrow({
              errorDetails: {},
              executionError: error,
              context: MOCK_CONTEXT,
            })
          } catch (error_) {
            thrown = error_
          }

          expect(thrown).toBeInstanceOf(RetriableError)
          expect((thrown as RetriableError).delayInMs).toStrictEqual(
            expectedResult,
          )
        },
      )

      it.each([
        { retryAfter: '31 Nov 2023 00:01:00 GMT' },
        { retryAfter: '2000000' },
      ])(
        'does not retry Retry-After ($retryAfter) if wait is too long',
        ({ retryAfter }) => {
          vi.setSystemTime(new Date('31 Oct 2023 00:00:00 GMT'))

          const error = makeHttpError({
            headers: {
              'retry-after': retryAfter,
            },
          })

          let thrown: unknown

          try {
            handleFailedStepAndThrow({
              errorDetails: {},
              executionError: error,
              context: MOCK_CONTEXT,
            })
          } catch (error_) {
            thrown = error_
          }

          expect(thrown).toBeInstanceOf(UnrecoverableError)
          expect(
            (thrown as UnrecoverableError).message.endsWith('is too long!'),
          ).toStrictEqual(true)
        },
      )

      it.each([
        { retryAfter: '' },
        { retryAfter: 'not a date string derp' },
        { retryAfter: '-200' },
      ])(
        'does not retry Retry-After if value ("$retryAfter") is invalid',
        ({ retryAfter }) => {
          vi.setSystemTime(new Date('31 Oct 2023 00:00:00 GMT'))

          const error = makeHttpError({
            headers: {
              'retry-after': retryAfter,
            },
          })

          expect(() =>
            handleFailedStepAndThrow({
              errorDetails: {},
              executionError: error,
              context: MOCK_CONTEXT,
            }),
          ).toThrow(UnrecoverableError)
        },
      )

      it.each([504, 429])('retries some http status codes (%d)', (code) => {
        const error = makeHttpError({
          status: code,
        })

        expect(() =>
          handleFailedStepAndThrow({
            errorDetails: {},
            executionError: error,
            context: MOCK_CONTEXT,
          }),
        ).toThrow(RetriableError)
      })

      it.each(['read ECONNRESET', 'connect ETIMEDOUT 1.2.3.4:123'])(
        'retries errors with retriable messages (%s)',
        (message) => {
          const error = makeHttpError({ message })
          expect(() =>
            handleFailedStepAndThrow({
              errorDetails: { details: error.details },
              executionError: error,
              context: MOCK_CONTEXT,
            }),
          ).toThrow(RetriableError)
        },
      )
    })

    describe('RetriableError handling', () => {
      it('delays the queue if delayType is queue and the queue is delayable', () => {
        let thrown: unknown

        try {
          handleFailedStepAndThrow({
            errorDetails: {},
            executionError: new RetriableError({
              error: 'test error',
              delayInMs: 100,
              delayType: 'queue',
              kind: 'internal',
            }),
            context: {
              ...MOCK_CONTEXT,
              isQueueDelayable: true,
            },
          })
        } catch (error) {
          thrown = error
        }

        expect(thrown).toBeInstanceOf(Error)
        expect((thrown as Error).name).toStrictEqual(
          BULLMQ_RATE_LIMIT_ERROR.name,
        )
        expect((thrown as Error).message).toStrictEqual(
          BULLMQ_RATE_LIMIT_ERROR.message,
        )

        expect(mocks.workerRateLimit).toHaveBeenCalledWith(100)
        expect(mocks.workerRateLimitGroup).not.toHaveBeenCalled()
      })

      it('does not delay the queue if delayType is queue but queue is not delayable', () => {
        expect(() =>
          handleFailedStepAndThrow({
            errorDetails: {},
            executionError: new RetriableError({
              error: 'test error',
              delayInMs: 100,
              delayType: 'queue',
              kind: 'internal',
            }),
            context: MOCK_CONTEXT,
          }),
        ).toThrow(RetriableError)

        expect(mocks.workerRateLimit).not.toHaveBeenCalled()
        expect(mocks.workerRateLimitGroup).not.toHaveBeenCalled()
      })

      it("delays the job's group if delayType is group", () => {
        const job = {
          opts: {
            group: {
              id: 'test-group',
            },
          },
        } as unknown as JobPro<IActionJobData>

        let thrown: unknown

        try {
          handleFailedStepAndThrow({
            errorDetails: {},
            executionError: new RetriableError({
              error: 'test error',
              delayInMs: 100,
              delayType: 'group',
              kind: 'internal',
            }),
            context: {
              ...MOCK_CONTEXT,
              job,
            },
          })
        } catch (error) {
          thrown = error
        }

        expect(thrown).toBeInstanceOf(Error)
        expect((thrown as Error).name).toStrictEqual(
          BULLMQ_RATE_LIMIT_ERROR.name,
        )
        expect((thrown as Error).message).toStrictEqual(
          BULLMQ_RATE_LIMIT_ERROR.message,
        )

        expect(mocks.workerRateLimitGroup).toHaveBeenCalledWith(job, 100)
        expect(mocks.workerRateLimit).not.toHaveBeenCalled()
      })

      it('does not delay the group if delayType is group but job does not have a group', () => {
        expect(() =>
          handleFailedStepAndThrow({
            errorDetails: {},
            executionError: new RetriableError({
              error: 'test error',
              delayInMs: 100,
              delayType: 'group',
              kind: 'internal',
            }),
            context: MOCK_CONTEXT,
          }),
        ).toThrow(RetriableError)

        expect(mocks.workerRateLimit).not.toHaveBeenCalled()
        expect(mocks.workerRateLimitGroup).not.toHaveBeenCalled()
      })

      it('throws the original RetriableError if delayType is step', () => {
        const error = new RetriableError({
          error: 'test error',
          delayInMs: 100,
          delayType: 'group',
          kind: 'internal',
        })

        expect(() =>
          handleFailedStepAndThrow({
            errorDetails: {},
            executionError: error,
            context: {
              ...MOCK_CONTEXT,
            },
          }),
        ).toThrow(error)
      })

      it.each<StepErrorKind>(['config', 'third-party', 'internal'])(
        'retries a RetriableError with kind %s',
        (kind) => {
          const error = new RetriableError({
            error: 'test error',
            delayInMs: 100,
            delayType: 'step',
            kind,
          })

          expect(() =>
            handleFailedStepAndThrow({
              errorDetails: {},
              executionError: error,
              context: MOCK_CONTEXT,
            }),
          ).toThrow(error)
          expect(mocks.addSpanTags).toHaveBeenCalledWith({ willRetry: 'true' })
        },
      )

      it.each<RetriableError['delayType']>(['step', 'group', 'queue'])(
        'hides the RetriableError as the cause once %s retries run out',
        (delayType) => {
          const error = new RetriableError({
            error: 'test error',
            delayInMs: 100,
            delayType,
            kind: 'third-party',
          })

          let thrown: unknown

          try {
            handleFailedStepAndThrow({
              errorDetails: {},
              executionError: error,
              context: {
                ...MOCK_CONTEXT,
                job: {
                  attemptsMade: MAXIMUM_JOB_ATTEMPTS - 1,
                  attemptsStarted: MAXIMUM_JOB_ATTEMPTS,
                } as unknown as JobPro<IActionJobData>,
              },
            })
          } catch (error_) {
            thrown = error_
          }

          expect(thrown).toBeInstanceOf(UnrecoverableError)
          expect((thrown as Error).cause).toBe(error)
          expect(Object.keys(thrown as Error)).not.toContain('cause')
          expect(getStepErrorKind((thrown as Error).cause)).toBe('third-party')
        },
      )
    })

    describe('attempt accounting with re-queues', () => {
      const stepError = () =>
        new RetriableError({
          error: 'test error',
          delayInMs: 100,
          delayType: 'step',
          kind: 'internal',
        })

      // One real attempt left under the cap, plus 10 no-attempt re-queues.
      const attemptsStarted = MAXIMUM_JOB_ATTEMPTS - 1 + 10

      it('ignores re-queues that used no attempt', () => {
        const error = stepError()
        expect(() =>
          handleFailedStepAndThrow({
            errorDetails: {},
            executionError: error,
            context: {
              ...MOCK_CONTEXT,
              job: {
                attemptsMade: 1,
                attemptsStarted,
                data: { requeuesWithoutAttempt: 10 },
              } as unknown as JobPro<IActionJobData>,
            },
          }),
        ).toThrow(error)
      })

      it('fails permanently when started attempts reach the cap', () => {
        expect(() =>
          handleFailedStepAndThrow({
            errorDetails: {},
            executionError: stepError(),
            context: {
              ...MOCK_CONTEXT,
              job: {
                attemptsMade: 1,
                attemptsStarted,
                data: {},
              } as unknown as JobPro<IActionJobData>,
            },
          }),
        ).toThrow(UnrecoverableError)
      })
    })

    describe('other error type handling', () => {
      it.each([
        {
          stepError: new StepError({
            name: 'http-step-error',
            solution: 'test solution',
            kind: 'internal',
            cause: makeHttpError({
              headers: {
                'retry-after': '15',
              },
            }),
          }),
          isRetried: true,
        },
        {
          stepError: new StepError({
            name: 'non-http-step-error',
            solution: 'test solution',
            kind: 'internal',
          }),
          isRetried: false,
        },
      ])(
        'unpacks the original error if it gets a StepError',
        ({ stepError, isRetried }) => {
          const expectedErrorType = isRetried
            ? RetriableError
            : UnrecoverableError

          expect(() =>
            handleFailedStepAndThrow({
              errorDetails: {},
              executionError: stepError,
              context: MOCK_CONTEXT,
            }),
          ).toThrow(expectedErrorType)
        },
      )

      it.each([
        new StepError({ name: 'n', solution: 's', kind: 'config' }),
        new StepError({ name: 'n', solution: 's', kind: 'third-party' }),
        new StepError({
          name: 'n',
          solution: 's',
          kind: 'internal',
          cause: EMPTY_HTTP_ERROR,
        }),
      ])(
        'attaches the StepError as a non-enumerable cause of the UnrecoverableError',
        (stepError) => {
          let thrown: unknown

          try {
            handleFailedStepAndThrow({
              errorDetails: {},
              executionError: stepError,
              context: MOCK_CONTEXT,
            })
          } catch (error) {
            thrown = error
          }

          expect(thrown).toBeInstanceOf(UnrecoverableError)
          expect((thrown as Error).cause).toBe(stepError)
          expect(Object.keys(thrown as Error)).not.toContain('cause')
        },
      )

      it('attaches the StepError as a non-enumerable cause of a new RetriableError', () => {
        const stepError = new StepError({
          name: 'n',
          solution: 's',
          kind: 'third-party',
          cause: makeHttpError({ status: 504 }),
        })

        let thrown: unknown

        try {
          handleFailedStepAndThrow({
            errorDetails: {},
            executionError: stepError,
            context: MOCK_CONTEXT,
          })
        } catch (error) {
          thrown = error
        }

        expect(thrown).toBeInstanceOf(RetriableError)
        expect((thrown as Error).cause).toBe(stepError)
        expect(Object.keys(thrown as Error)).not.toContain('cause')
      })

      it.each<{ executionError: unknown; kind: StepErrorKind }>([
        {
          executionError: new StepError({
            name: 'n',
            solution: 's',
            kind: 'config',
            cause: makeHttpError({ status: 429 }),
          }),
          kind: 'config',
        },
        {
          executionError: new StepError({
            name: 'n',
            solution: 's',
            kind: 'third-party',
            cause: makeHttpError({ status: 504 }),
          }),
          kind: 'third-party',
        },
        { executionError: makeHttpError({ status: 504 }), kind: 'internal' },
      ])(
        'gives the RetriableError for a retriable HTTP error the kind $kind',
        ({ executionError, kind }) => {
          let thrown: unknown

          try {
            handleFailedStepAndThrow({
              errorDetails: {},
              executionError,
              context: MOCK_CONTEXT,
            })
          } catch (error) {
            thrown = error
          }

          expect(thrown).toBeInstanceOf(RetriableError)
          expect((thrown as RetriableError).kind).toBe(kind)
        },
      )

      it.each<{ errorDetails: IJSONObject; executionError: unknown }>([
        {
          errorDetails: {
            status: 500,
            details: { description: 'Internal Server Error' },
          },
          executionError: EMPTY_HTTP_ERROR,
        },
        {
          errorDetails: { error: 'connect ECONNREFUSED 1.2.3.4' },
          executionError: EMPTY_HTTP_ERROR,
        },
        {
          errorDetails: { error: 'no type for some reason' },
          executionError: EMPTY_HTTP_ERROR,
        },
        // Edge case: empty error details
        { errorDetails: {}, executionError: EMPTY_HTTP_ERROR },
        // Edge cases: non-error-type execution error
        {
          errorDetails: { error: 'loong was here' },
          executionError: 'some string',
        },
        {
          errorDetails: { error: 'loong was here' },
          executionError: 42,
        },
        {
          errorDetails: { error: 'loong was here' },
          executionError: null,
        },
        {
          errorDetails: { error: 'loong was here' },
          executionError: undefined,
        },
      ])(
        'does not retry other types of errors',
        ({ errorDetails, executionError }) => {
          expect(() =>
            handleFailedStepAndThrow({
              errorDetails,
              executionError,
              context: MOCK_CONTEXT,
            }),
          ).toThrow(UnrecoverableError)
        },
      )
    })

    describe('context updating', () => {
      it.each([
        {
          executionError: new RetriableError({
            error: 'test error',
            delayInMs: 100,
            delayType: 'step',
            kind: 'internal',
          }),
          expectedTagValue: 'true',
        },
        {
          executionError: new UnrecoverableError('topkek'),
          expectedTagValue: 'false',
        },
      ])(
        'adds the appropriate willRetry tag to the span',
        ({ executionError, expectedTagValue }) => {
          expect(() =>
            handleFailedStepAndThrow({
              errorDetails: {},
              executionError,
              context: MOCK_CONTEXT,
            }),
          ).toThrow()
          expect(mocks.addSpanTags).toHaveBeenCalledWith({
            willRetry: expectedTagValue,
          })
        },
      )
    })
  })
})
