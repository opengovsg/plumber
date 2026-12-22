import type { IActionJobData, IAppQueue } from '@plumber/types'
import { JobPro, UnrecoverableError } from '@taskforcesh/bullmq-pro'
import type { WorkerPro } from '@taskforcesh/bullmq-pro'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import StepError from '@/errors/step'
import { redisAppDataClient } from '@/helpers/redis-app-data'
import ExecutionStep from '@/models/execution-step'
import {
  buildIdleWorkerPro,
  lastWorkerProcessor,
  lastWorkerRejection,
} from '@/test/idle-worker-pro'
import { recordModelQueries } from '@/test/record-queries'
import type { QueryRecording } from '@/test/record-queries'

import { makeActionWorker } from '../helpers/make-action-worker'

const mocks = vi.hoisted(() => ({
  workerConstructor:
    vi.fn<(typeof import('@taskforcesh/bullmq-pro'))['WorkerPro']>(),
  processAction: vi.fn<(typeof import('@/services/action'))['processAction']>(),
  advanceAfterStep:
    vi.fn<
      (typeof import('@/workers/helpers/advance-after-step'))['advanceAfterStep']
    >(),
  recordLateScheduledStart:
    vi.fn<
      (typeof import('@/workers/helpers/record-late-scheduled-start'))['recordLateScheduledStart']
    >(),
}))

vi.mock('@taskforcesh/bullmq-pro', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('@taskforcesh/bullmq-pro')>()

  // IMPORTANT: a class implementation would get the mock's prototype and lose the worker's methods.
  // oxlint-disable-next-line eslint/prefer-arrow-callback -- the source calls the mock with `new`, which an arrow function rejects.
  mocks.workerConstructor.mockImplementation(function buildWorker(...args) {
    return buildIdleWorkerPro(original.WorkerPro, ...args)
  })

  return { ...original, WorkerPro: mocks.workerConstructor }
})

vi.mock('@/services/action', () => ({
  processAction: mocks.processAction,
}))

vi.mock('@/workers/helpers/advance-after-step', () => ({
  advanceAfterStep: mocks.advanceAfterStep,
}))

vi.mock('@/workers/helpers/record-late-scheduled-start', () => ({
  recordLateScheduledStart: mocks.recordLateScheduledStart,
}))

type GetGroupConfigForJob = NonNullable<IAppQueue['getGroupConfigForJob']>

const jobData: IActionJobData = {
  flowId: 'flow-1',
  executionId: 'execution-1',
  stepId: 'step-1',
}

const isStepLookup = (statement: string) =>
  statement.startsWith('select steps.* from steps')

describe(makeActionWorker, () => {
  const workers: WorkerPro<IActionJobData>[] = []

  const startWorker = (
    params: Parameters<typeof makeActionWorker>[0],
  ): WorkerPro<IActionJobData> => {
    const worker = makeActionWorker(params)
    workers.push(worker)

    return worker
  }

  afterEach(async () => {
    await Promise.all(workers.splice(0).map((worker) => worker.close()))
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  it('creates a worker for the specified queue name', () => {
    startWorker({
      appKey: 'test-app',
      queueName: '{test-app-queue}',
      queueConfig: { isQueueDelayable: false, workerType: 'action' },
    })
    expect(mocks.workerConstructor).toHaveBeenCalledWith(
      '{test-app-queue}',
      expect.anything(),
      // Must not have redis connection prefix
      expect.not.objectContaining({
        prefix: expect.any(String),
      }),
    )
  })

  it('supports specifying a redis connection prefix', () => {
    startWorker({
      appKey: 'test-app',
      queueName: 'some-queue',
      redisConnectionPrefix: '{test}',
      queueConfig: { isQueueDelayable: false, workerType: 'action' },
    })
    expect(mocks.workerConstructor).toHaveBeenCalledWith(
      'some-queue',
      expect.anything(),
      expect.objectContaining({
        prefix: '{test}',
      }),
    )
  })

  it.each<{ appQueueConfig: IAppQueue; expectedWorkerOptions: unknown }>([
    {
      appQueueConfig: {
        getGroupConfigForJob: vi.fn<GetGroupConfigForJob>(),
        isQueueDelayable: false,
        groupLimits: {
          type: 'concurrency',
          concurrency: 2,
        },
        workerType: 'action',
      },
      expectedWorkerOptions: expect.objectContaining({
        group: {
          concurrency: 2,
        },
      }),
    },
    {
      appQueueConfig: {
        getGroupConfigForJob: vi.fn<GetGroupConfigForJob>(),
        isQueueDelayable: true,
        groupLimits: {
          type: 'rate-limit',
          limit: {
            max: 2,
            duration: 100,
          },
        },
        workerType: 'action',
      },
      expectedWorkerOptions: expect.objectContaining({
        group: {
          limit: {
            max: 2,
            duration: 100,
          },
        },
      }),
    },
    {
      appQueueConfig: {
        getGroupConfigForJob: vi.fn<GetGroupConfigForJob>(),
        isQueueDelayable: true,
        groupLimits: {
          type: 'concurrency',
          concurrency: 2,
        },
        queueRateLimit: {
          max: 1,
          duration: 5000,
        },
        workerType: 'action',
      },
      expectedWorkerOptions: expect.objectContaining({
        group: {
          concurrency: 2,
        },
        limiter: {
          max: 1,
          duration: 5000,
        },
      }),
    },
    {
      appQueueConfig: {
        isQueueDelayable: false,
        queueRateLimit: {
          max: 1,
          duration: 5000,
        },
        workerType: 'action',
      },
      expectedWorkerOptions: expect.objectContaining({
        limiter: {
          max: 1,
          duration: 5000,
        },
      }),
    },
  ])(
    "sets up queue according to the app's queue config",
    ({ appQueueConfig, expectedWorkerOptions }) => {
      startWorker({
        appKey: 'test-app',
        queueName: '{test-app-queue}',
        queueConfig: appQueueConfig,
      })
      expect(mocks.workerConstructor).toHaveBeenCalledWith(
        '{test-app-queue}',
        expect.anything(),
        expectedWorkerOptions,
      )
    },
  )

  describe('processor', () => {
    let modelQueries: QueryRecording

    beforeEach(() => {
      modelQueries = recordModelQueries(({ statement, bindings }) =>
        isStepLookup(statement) && bindings.includes('step-1')
          ? { rows: [{ id: 'step-1', app_key: 'test-app', key: 'testAction' }] }
          : undefined,
      )
    })

    afterEach(() => {
      modelQueries.restore()
    })

    const groupLimitedQueueConfig: IAppQueue = {
      isQueueDelayable: false,
      workerType: 'action',
      getGroupConfigForJob: vi.fn<GetGroupConfigForJob>(),
      groupLimits: { type: 'concurrency', concurrency: 1 },
    }

    it.each<{
      name: string
      queueConfig: IAppQueue
      group: { id: string } | undefined
      rateLimited: boolean
    }>([
      {
        name: 'a queue without rate limits',
        queueConfig: { isQueueDelayable: false, workerType: 'action' },
        group: undefined,
        rateLimited: false,
      },
      {
        name: 'a grouped job on a group-limited queue',
        queueConfig: groupLimitedQueueConfig,
        group: { id: 'table-1-findSingleRow' },
        rateLimited: true,
      },
      {
        name: 'a grouped job whose group limits do not count as a rate limit',
        queueConfig: {
          ...groupLimitedQueueConfig,
          groupLimitsCountAsRateLimit: false,
        },
        group: { id: 'flow-1' },
        rateLimited: false,
      },
      {
        name: 'an ungrouped job on a group-limited queue',
        queueConfig: groupLimitedQueueConfig,
        group: undefined,
        rateLimited: false,
      },
      {
        name: 'an ungrouped job on a queue with a queue-wide rate limit',
        queueConfig: {
          isQueueDelayable: true,
          workerType: 'action',
          queueRateLimit: { max: 1, duration: 5000 },
        },
        group: undefined,
        rateLimited: true,
      },
    ])(
      'records late scheduled starts before running the step for $name (rateLimited: $rateLimited)',
      async ({ queueConfig, group, rateLimited }) => {
        mocks.processAction.mockResolvedValueOnce({
          ...jobData,
          executionStep: ExecutionStep.fromJson(
            {
              id: 'execution-step-1',
              executionId: jobData.executionId,
              stepId: jobData.stepId,
              status: 'success',
            },
            { skipValidation: true },
          ),
          computedParameters: {},
          nextStep: null,
          nextStepMetadata: {},
          executionError: null,
        })

        const worker = startWorker({
          appKey: 'test-app',
          queueName: '{test-app-queue}',
          queueConfig,
        })

        const job = new JobPro<IActionJobData>(
          worker,
          'action',
          jobData,
          group ? { group } : {},
          '1',
        )

        await lastWorkerProcessor(mocks.workerConstructor)(job)

        expect(mocks.recordLateScheduledStart).toHaveBeenCalledWith({
          job,
          queueName: '{test-app-queue}',
          rateLimited,
        })
        expect(mocks.recordLateScheduledStart).toHaveBeenCalledBefore(
          mocks.processAction,
        )
      },
    )

    it.each([
      {
        name: 'a 429 paused its group after it was due',
        dueFromPauseEndMs: -60_000,
        rateLimited: true,
      },
      {
        name: 'its group was paused only before it was due',
        dueFromPauseEndMs: 60_000,
        rateLimited: false,
      },
      {
        name: 'its group was never paused',
        dueFromPauseEndMs: null,
        rateLimited: false,
      },
    ])(
      'tags a late custom-api start as rate-limited only when $name',
      async ({ dueFromPauseEndMs, rateLimited }) => {
        const groupId = `flow-pause-${String(dueFromPauseEndMs)}`
        const pauseKey = `group-pause:{test-app-queue}:${groupId}`
        mocks.processAction.mockResolvedValueOnce({
          ...jobData,
          executionStep: ExecutionStep.fromJson(
            {
              id: 'execution-step-1',
              executionId: jobData.executionId,
              stepId: jobData.stepId,
              status: 'success',
            },
            { skipValidation: true },
          ),
          computedParameters: {},
          nextStep: null,
          nextStepMetadata: {},
          executionError: null,
        })

        const pauseEndedAt = Date.now()
        if (dueFromPauseEndMs !== null) {
          await redisAppDataClient.set(pauseKey, String(pauseEndedAt))
        }
        const scheduledAt = pauseEndedAt + (dueFromPauseEndMs ?? 0)

        const worker = startWorker({
          appKey: 'test-app',
          queueName: '{test-app-queue}',
          queueConfig: {
            ...groupLimitedQueueConfig,
            groupLimitsCountAsRateLimit: false,
            delayGroupOnRateLimit: true,
          },
        })
        const job = new JobPro<IActionJobData>(
          worker,
          'action',
          { ...jobData, scheduledAt },
          { group: { id: groupId } },
          '1',
        )

        try {
          await lastWorkerProcessor(mocks.workerConstructor)(job)

          expect(mocks.recordLateScheduledStart).toHaveBeenCalledWith({
            job,
            queueName: '{test-app-queue}',
            rateLimited,
          })
        } finally {
          await redisAppDataClient.del(pauseKey)
        }
      },
    )

    it('keeps a StepError as the hidden cause when processAction fails', async () => {
      const worker = startWorker({
        appKey: 'test-app',
        queueName: '{test-app-queue}',
        queueConfig: { isQueueDelayable: false, workerType: 'action' },
      })

      const stepError = new StepError({
        name: 'n',
        solution: 's',
        kind: 'config',
      })

      mocks.processAction.mockRejectedValueOnce(stepError)

      const thrown = await lastWorkerRejection(
        mocks.workerConstructor,
        new JobPro<IActionJobData>(worker, 'action', jobData, {}, '1'),
      )

      expect(thrown).toBeInstanceOf(UnrecoverableError)
      expect(thrown.cause).toBe(stepError)
    })
  })
})
