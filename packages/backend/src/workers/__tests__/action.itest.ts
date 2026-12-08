import type { IActionJobData } from '@plumber/types'
import { UnrecoverableError } from '@taskforcesh/bullmq-pro'
import type { JobPro } from '@taskforcesh/bullmq-pro'
import { http, HttpResponse } from 'msw'
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  type MockInstance,
  vi,
} from 'vitest'

import RetriableError from '@/errors/retriable-error'
import { DEFAULT_JOB_OPTIONS } from '@/helpers/default-job-configuration'
import logger from '@/helpers/logger'
import Execution from '@/models/execution'
import ExecutionStep from '@/models/execution-step'
import Flow from '@/models/flow'
import type Step from '@/models/step'
import User from '@/models/user'
import {
  actionQueuesByName,
  enqueueActionJob,
  mainActionQueue,
} from '@/queues/action'
import type { processAction } from '@/services/action'
import { server } from '@/test/msw/server'
import { spyOnSpanTags } from '@/test/spy-on-span-tags'
import { appActionWorkers, mainActionWorker } from '@/workers/action'

import { backupWorker, flushQueue, restoreWorker } from './test-helpers'
import type { WorkerState } from './test-helpers'

// Running the action is the network boundary, so the worker gets a typed processAction result instead.
const mocks = vi.hoisted(() => ({
  processAction: vi.fn<(typeof import('@/services/action'))['processAction']>(),
}))

vi.mock(import('@/services/action'), () => ({
  processAction: mocks.processAction,
}))

type ProcessActionResult = Awaited<ReturnType<typeof processAction>>

let actionStep: Step
let execution: Execution
let jobData: IActionJobData

const processActionResult = ({
  executionError = null,
}: {
  executionError?: Error | null
} = {}): ProcessActionResult => ({
  flowId: actionStep.flowId,
  stepId: actionStep.id,
  executionId: execution.id,
  executionStep: ExecutionStep.fromJson(
    {
      executionId: execution.id,
      stepId: actionStep.id,
      status: executionError ? 'failure' : 'success',
      dataOut: executionError ? null : {},
      errorDetails: executionError ? { error: executionError.message } : null,
    },
    { skipValidation: true },
  ),
  computedParameters: {},
  nextStep: null,
  nextStepMetadata: {},
  executionError,
})

let logInfo: MockInstance<typeof logger.info>
let logError: MockInstance<typeof logger.error>
let addSpanTags: ReturnType<typeof spyOnSpanTags>

describe('Action worker', () => {
  let originalWorkerState: WorkerState | null = null

  beforeAll(async () => {
    originalWorkerState = await backupWorker(mainActionWorker)
    await mainActionWorker.waitUntilReady()
  })

  beforeEach(async () => {
    vi.clearAllMocks()
    logInfo = vi.spyOn(logger, 'info')
    logError = vi.spyOn(logger, 'error')
    addSpanTags = spyOnSpanTags()
    mocks.processAction.mockReset()

    // Permanent failures send the pipe owner an error email.
    server.use(
      http.post('https://api.postman.gov.sg/v1/transactional/email/send', () =>
        HttpResponse.json({}),
      ),
    )

    const user = await User.query()
      .findOne({ email: 'tester@open.gov.sg' })
      .throwIfNotFound()

    const flow = await Flow.query().insertGraphAndFetch({
      userId: user.id,
      name: 'action worker flow',
      steps: [
        {
          appKey: 'webhook',
          key: 'catchRawWebhook',
          type: 'trigger',
          position: 1,
          status: 'completed',
        },
        {
          appKey: 'formatter',
          key: 'dateTime',
          type: 'action',
          position: 2,
          status: 'completed',
        },
      ],
    })

    ;[, actionStep] = flow.steps

    execution = await Execution.query().insertAndFetch({
      flowId: flow.id,
      testRun: false,
    })

    jobData = {
      flowId: flow.id,
      executionId: execution.id,
      stepId: actionStep.id,
    }
  })

  afterEach(async () => {
    await flushQueue(mainActionQueue, mainActionWorker)

    // Tests tend to clobber workers (e.g adding listeners), so restore
    // original state after each test
    await restoreWorker(mainActionWorker, originalWorkerState!)

    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  // Close workers and queues so they don't linger in the shared test process
  // and steal jobs from later itest files on the same Redis queue.
  afterAll(async () => {
    await Promise.all(
      [mainActionWorker, ...Object.values(appActionWorkers)].map((w) =>
        w.close(),
      ),
    )
    await Promise.all(Object.values(actionQueuesByName).map((q) => q.close()))
  })

  describe('Automatic retries with default job options', () => {
    it('sanity check: default job options has positive retries', () => {
      expect(DEFAULT_JOB_OPTIONS.attempts).toBeGreaterThan(0)
    })

    it('does not retry successful executions', async () => {
      mocks.processAction.mockResolvedValueOnce(processActionResult())

      const jobProcessed = new Promise<IActionJobData>((resolve) => {
        mainActionWorker.on('completed', (job) => {
          resolve(job.data)
        })
      })

      await enqueueActionJob({
        appKey: null,
        actionKey: null,
        jobName: 'test-job',
        jobData,
        jobOptions: DEFAULT_JOB_OPTIONS,
      })

      const completedJobData = await jobProcessed

      expect(mocks.processAction).toHaveBeenCalledOnce()
      // Only our custom backoff strategy stamps retryTimestamp.
      expect(completedJobData.retryTimestamp).toBeUndefined()
    })

    it('retries retriable executions using our custom backoff strategy', async () => {
      // Override max attempts to reduce test running time.
      const maxAttempts = 3

      mocks.processAction.mockResolvedValue(
        processActionResult({
          executionError: new RetriableError({
            error: 'test retriable error',
            delayInMs: 10,
            delayType: 'step',
            kind: 'internal',
          }),
        }),
      )

      const jobProcessed = new Promise<IActionJobData>((resolve) => {
        mainActionWorker.on('failed', (job) => {
          if (job?.attemptsMade === maxAttempts) {
            resolve(job.data)
          }
        })
      })

      await enqueueActionJob({
        appKey: null,
        actionKey: null,
        jobName: 'test-job',
        jobData,
        jobOptions: {
          ...DEFAULT_JOB_OPTIONS,
          attempts: maxAttempts,
        },
      })

      const failedJobData = await jobProcessed

      expect(mocks.processAction).toHaveBeenCalledTimes(maxAttempts)
      // Only our custom backoff strategy stamps retryTimestamp.
      expect(failedJobData.retryTimestamp).toBeTypeOf('number')
    }, 20_000)

    it('does not retry non-executable executions', async () => {
      mocks.processAction.mockResolvedValueOnce(
        processActionResult({
          executionError: new Error('not retriable error'),
        }),
      )

      const jobProcessed = new Promise<IActionJobData>((resolve) => {
        mainActionWorker.on('failed', (job, err) => {
          if (job && err instanceof UnrecoverableError) {
            resolve(job.data)
          }
        })
      })

      await enqueueActionJob({
        appKey: null,
        actionKey: null,
        jobName: 'test-job',
        jobData,
        jobOptions: DEFAULT_JOB_OPTIONS,
      })

      const failedJobData = await jobProcessed

      // Should not be retried.
      expect(mocks.processAction).toHaveBeenCalledOnce()
      expect(failedJobData.retryTimestamp).toBeUndefined()
    })
  })

  describe('Event listeners', () => {
    it('logs job starts and completions', async () => {
      mocks.processAction.mockResolvedValueOnce(processActionResult())

      const jobProcessed = new Promise<void>((resolve) => {
        mainActionWorker.on('completed', async (_) => {
          resolve()
        })
      })

      const job = await mainActionQueue.add(
        'test-job',
        jobData,
        DEFAULT_JOB_OPTIONS,
      )

      await jobProcessed

      expect(logInfo).toHaveBeenCalledWith(
        `[action] JOB ID: ${job.id} - FLOW ID: ${jobData.flowId} has started!`,
        expect.anything(),
      )
      expect(logInfo).toHaveBeenCalledWith(
        `[action] JOB ID: ${job.id} - FLOW ID: ${jobData.flowId} has completed!`,
        expect.anything(),
      )
    })

    it('logs an error on job failure', async () => {
      // A failed prerequisite (e.g. a missing step) makes the worker give up at once.
      mocks.processAction.mockRejectedValueOnce(new Error('some error'))

      const jobProcessed = new Promise<void>((resolve) => {
        mainActionWorker.on('failed', async (_) => {
          resolve()
        })
      })

      const job = await mainActionQueue.add(
        'test-job',
        jobData,
        DEFAULT_JOB_OPTIONS,
      )

      await jobProcessed

      // The log waits on the appKey lookup, so it lands after the `failed` event.
      await vi.waitFor(() =>
        expect(logError).toHaveBeenCalledWith(
          `[action] JOB ID: ${job.id} - FLOW ID: ${jobData.flowId} has failed to start with some error`,
          expect.anything(),
        ),
      )
    })

    it('logs an error if an event callback itself throws an error', async () => {
      mainActionWorker.on('completed', () => {
        throw new Error('callback error')
      })

      mocks.processAction.mockResolvedValueOnce(processActionResult())

      const jobProcessed = new Promise<void>((resolve) => {
        mainActionWorker.on('error', async (_) => {
          resolve()
        })
      })

      await enqueueActionJob({
        appKey: null,
        actionKey: null,
        jobName: 'test-job',
        jobData,
        jobOptions: DEFAULT_JOB_OPTIONS,
      })
      await jobProcessed

      expect(logError).toHaveBeenCalledWith(
        '[action] Worker errored with callback error',
        expect.any(Object),
      )
    })
  })

  describe('Job timing metrics', () => {
    const MOCK_TIME_IN_QUEUE_MS = 300
    let startTime: number

    beforeEach(() => {
      startTime = Date.now()
      vi.useFakeTimers()
      vi.setSystemTime(startTime)
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    it('correctly records job enqueue time, delay and time in job queue for non-delayed jobs', async () => {
      mocks.processAction.mockResolvedValueOnce(processActionResult())

      const jobProcessed = new Promise<void>((resolve) => {
        mainActionWorker.on('completed', async (_) => {
          resolve()
        })
      })

      mainActionWorker.on('active', async (_) => {
        // Advance clock by mocked queue waiting time
        vi.setSystemTime(startTime + MOCK_TIME_IN_QUEUE_MS)
      })

      await enqueueActionJob({
        appKey: null,
        actionKey: null,
        jobName: 'test-job',
        jobData,
        jobOptions: DEFAULT_JOB_OPTIONS,
      })
      await jobProcessed

      expect(addSpanTags).toHaveBeenCalledWith(
        expect.objectContaining({
          jobEnqueueTime: startTime,
          jobDelay: 0,
          timeInJobQueue: MOCK_TIME_IN_QUEUE_MS,
        }),
      )
    })

    it.each([
      {
        delay: 500,
      },
      {
        delay: 0,
      },
    ])(
      'correctly records job enqueue time, delay and time in job queue for delayed jobs',
      async ({ delay }) => {
        mocks.processAction.mockResolvedValueOnce(processActionResult())

        const jobProcessed = new Promise<void>((resolve) => {
          mainActionWorker.on('completed', async (_) => {
            resolve()
          })
        })

        mainActionWorker.on('active', async (_) => {
          // Advance clock by mocked queue waiting time and configured delay
          vi.setSystemTime(startTime + MOCK_TIME_IN_QUEUE_MS + delay)
        })

        await enqueueActionJob({
          appKey: null,
          actionKey: null,
          jobName: 'test-job',
          jobData,
          jobOptions: {
            ...DEFAULT_JOB_OPTIONS,
            delay,
          },
        })
        await vi.advanceTimersByTimeAsync(delay)
        await jobProcessed

        expect(addSpanTags).toHaveBeenCalledWith(
          expect.objectContaining({
            jobEnqueueTime: startTime,
            jobDelay: delay,
            timeInJobQueue: MOCK_TIME_IN_QUEUE_MS,
          }),
        )
      },
    )

    it('measures time in job queue from a manual retry stamp instead of the stale original job creation time', async () => {
      const DAYS_STALE_MS = 3 * 24 * 60 * 60 * 1000
      const RETRY_WAIT_MS = 250

      // Job originally created 3 days before it's manually retried.
      vi.setSystemTime(startTime - DAYS_STALE_MS)

      mocks.processAction.mockResolvedValueOnce(
        processActionResult({
          executionError: new Error('not retriable error'),
        }),
      )

      // WorkerPro's 'failed' event is typed with base bullmq's Job (not
      // JobPro) since WorkerPro doesn't override it, but the job instance is
      // actually a JobPro at runtime - we need JobPro's updateData/retry below.
      let failedJob!: JobPro<IActionJobData>

      const jobFailed = new Promise<void>((resolve) => {
        mainActionWorker.on('failed', async (job) => {
          failedJob = job as unknown as JobPro<IActionJobData>
          resolve()
        })
      })

      await enqueueActionJob({
        appKey: null,
        actionKey: null,
        jobName: 'test-job',
        jobData,
        jobOptions: DEFAULT_JOB_OPTIONS,
      })
      await jobFailed

      // The job then sits failed for days until a human manually retries it -
      // mirrors retry-execution-step.ts's stamp-then-retry sequence.
      vi.setSystemTime(startTime)
      await failedJob.updateData({
        ...failedJob.data,
        retryTimestamp: Date.now(),
      })

      mocks.processAction.mockResolvedValueOnce(processActionResult())

      const jobProcessed = new Promise<void>((resolve) => {
        mainActionWorker.on('completed', async (_) => {
          resolve()
        })
      })

      mainActionWorker.on('active', async (_) => {
        // Advance clock by the mocked wait between the manual retry stamp and
        // the worker actually picking the job back up.
        vi.setSystemTime(startTime + RETRY_WAIT_MS)
      })

      await failedJob.retry()
      await jobProcessed

      expect(addSpanTags).toHaveBeenCalledWith(
        expect.objectContaining({
          jobEnqueueTime: startTime,
          jobDelay: 0,
          timeInJobQueue: RETRY_WAIT_MS,
        }),
      )
    })
  })
})
