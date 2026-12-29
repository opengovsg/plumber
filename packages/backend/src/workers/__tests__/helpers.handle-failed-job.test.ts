import type { IActionJobData, StepErrorKind } from '@plumber/types'
import { UnrecoverableError } from '@taskforcesh/bullmq-pro'
import type { JobPro } from '@taskforcesh/bullmq-pro'
import type { QueryResultRow } from 'pg'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

import RetriableError from '@/errors/retriable-error'
import StepError, { keepErrorKindViaCause } from '@/errors/step'
import { MAXIMUM_JOB_ATTEMPTS } from '@/helpers/default-job-configuration'
import { recordModelQueries } from '@/test/record-queries'
import type { QueryRecording } from '@/test/record-queries'

import { handleFailedJob } from '../helpers/handle-failed-job'

const mocks = vi.hoisted(() => ({
  loggerInfo: vi.fn<(typeof import('@/helpers/logger'))['default']['info']>(),
  loggerError: vi.fn<(typeof import('@/helpers/logger'))['default']['error']>(),
  loggerWarn: vi.fn<(typeof import('@/helpers/logger'))['default']['warn']>(),
  setStatus:
    vi.fn<(typeof import('@/models/execution'))['default']['setStatus']>(),
}))

vi.mock('@/helpers/logger', () => ({
  default: {
    info: mocks.loggerInfo,
    error: mocks.loggerError,
    warn: mocks.loggerWarn,
  },
}))

vi.mock('@/models/execution', () => ({
  default: { setStatus: mocks.setStatus },
}))

vi.mock('@/helpers/generate-error-email', () => ({
  isErrorEmailAlreadySent:
    vi.fn<
      (typeof import('@/helpers/generate-error-email'))['isErrorEmailAlreadySent']
    >(),
  sendErrorEmail:
    vi.fn<
      (typeof import('@/helpers/generate-error-email'))['sendErrorEmail']
    >(),
}))

const JOB = {
  id: 'job-1',
  data: { flowId: 'flow-1', executionId: 'execution-1', stepId: 'step-1' },
  attemptsMade: 1,
  attemptsStarted: 1,
} as unknown as JobPro<IActionJobData>

const makeFailedJobError = (cause?: unknown): UnrecoverableError => {
  const err = new UnrecoverableError('step failed')
  keepErrorKindViaCause(err, cause)

  return err
}

// The typed error calls only expose winston's last overload, (infoObject: object).
const errorLogCall = z
  .tuple([z.string(), z.record(z.string(), z.unknown())])
  .rest(z.unknown())

const getFailureLogs = () =>
  mocks.loggerError.mock.calls.flatMap((call) => {
    const parsed = errorLogCall.safeParse(call)

    return parsed.success && parsed.data[1].event === 'action-job-failed'
      ? [parsed.data]
      : []
  })

const isStepLookup = (statement: string) =>
  statement.startsWith('select steps.* from steps')

describe('handleFailedJob failure log', () => {
  let modelQueries: QueryRecording
  // The job's step row. Undefined makes the step lookup fail.
  let stepRow: QueryResultRow | undefined

  // The flow lookup is out of scope, so it fails like any unanswered query.
  beforeEach(() => {
    vi.clearAllMocks()
    stepRow = { id: 'step-1', app_key: 'postman' }
    modelQueries = recordModelQueries(({ statement, bindings }) =>
      isStepLookup(statement) && stepRow && bindings.includes('step-1')
        ? { rows: [stepRow] }
        : undefined,
    )
  })

  afterEach(() => {
    modelQueries.restore()
    vi.useRealTimers()
  })

  it('marks the execution failed again after a transient database error', async () => {
    vi.useFakeTimers()
    mocks.setStatus
      .mockRejectedValueOnce(
        Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }),
      )
      .mockResolvedValueOnce(undefined)

    const handling = handleFailedJob(JOB, makeFailedJobError(), 'queue')
    await vi.runAllTimersAsync()
    await handling

    expect(mocks.setStatus).toHaveBeenCalledTimes(2)
    expect(mocks.setStatus).toHaveBeenLastCalledWith('execution-1', 'failure')
  })

  it.each<StepErrorKind>(['config', 'third-party', 'internal'])(
    'logs the %s kind of the StepError cause',
    async (kind) => {
      const stepError = new StepError({ name: 'n', solution: 's', kind })

      await handleFailedJob(JOB, makeFailedJobError(stepError), 'queue')

      expect(getFailureLogs()).toStrictEqual([
        [
          expect.any(String),
          expect.objectContaining({
            event: 'action-job-failed',
            job: JOB.data,
            willRetry: false,
            kind,
            appKey: 'postman',
          }),
        ],
      ])
    },
  )

  it('logs the kind of an unwrapped StepError', async () => {
    const stepError = new StepError({
      name: 'n',
      solution: 's',
      kind: 'config',
    })

    const lastAttemptJob = { ...JOB, attemptsMade: MAXIMUM_JOB_ATTEMPTS }

    await handleFailedJob(
      lastAttemptJob as unknown as JobPro<IActionJobData>,
      stepError,
      'queue',
    )

    expect(getFailureLogs()[0][1]).toMatchObject({ kind: 'config' })
  })

  it.each([
    { label: 'a non-StepError cause', cause: new Error('boom') },
    { label: 'no cause', cause: undefined },
  ])('logs internal for $label', async ({ cause }) => {
    await handleFailedJob(JOB, makeFailedJobError(cause), 'queue')

    expect(getFailureLogs()[0][1]).toMatchObject({ kind: 'internal' })
  })

  it.each<StepErrorKind>(['config', 'third-party', 'internal'])(
    'logs the %s kind of a RetriableError cause',
    async (kind) => {
      const retriableError = new RetriableError({
        error: 'e',
        delayInMs: 'default',
        delayType: 'queue',
        kind,
      })

      await handleFailedJob(JOB, makeFailedJobError(retriableError), 'queue')

      expect(getFailureLogs()[0][1]).toMatchObject({ kind })
    },
  )

  it('logs the kind of a RetriableError that ran out of attempts', async () => {
    const retriableError = new RetriableError({
      error: 'e',
      delayInMs: 'default',
      delayType: 'step',
      kind: 'third-party',
    })

    const lastAttemptJob = { ...JOB, attemptsMade: MAXIMUM_JOB_ATTEMPTS }

    await handleFailedJob(
      lastAttemptJob as unknown as JobPro<IActionJobData>,
      retriableError,
      'queue',
    )

    expect(getFailureLogs()[0][1]).toMatchObject({
      willRetry: false,
      kind: 'third-party',
    })
  })

  it('logs without appKey when the step lookup fails', async () => {
    stepRow = undefined

    await handleFailedJob(JOB, makeFailedJobError(), 'queue')

    expect(getFailureLogs()[0][1]).toMatchObject({
      willRetry: false,
      kind: 'internal',
      appKey: undefined,
    })
    expect(mocks.setStatus).toHaveBeenCalledWith('execution-1', 'failure')
  })

  it('logs a job that will retry without looking up its appKey', async () => {
    const retriedJob = { ...JOB, attemptsMade: MAXIMUM_JOB_ATTEMPTS - 2 }

    await handleFailedJob(
      retriedJob as unknown as JobPro<IActionJobData>,
      new Error('transient'),
      'queue',
    )

    expect(getFailureLogs()).toStrictEqual([
      [
        expect.any(String),
        expect.objectContaining({
          willRetry: true,
          kind: 'internal',
          appKey: undefined,
        }),
      ],
    ])
    expect(
      modelQueries.queries.filter(({ statement }) => isStepLookup(statement)),
    ).toStrictEqual([])
    expect(mocks.setStatus).not.toHaveBeenCalled()
  })
})
