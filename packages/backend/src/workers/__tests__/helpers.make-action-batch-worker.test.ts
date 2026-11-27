/* oxlint-disable max-classes-per-file -- this test mocks two classes: WorkerPro and UnrecoverableError */
import type { IActionBatchQueue } from '@plumber/types'
import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { M365_BATCH_SIZE } from '@/config/workers'
import StepError from '@/errors/step'

import { makeActionBatchWorker } from '../helpers/make-action-batch-worker'

const mocks = vi.hoisted(() => {
  const workerOn = vi.fn()

  return {
    // BullMQ worker mocks
    workerConstructor: vi.fn(
      class WorkerPro {
        on = workerOn
        close = vi.fn()
      },
    ),
    workerOn,

    // Misc mocks
    processOn: vi.fn(),
    prepareActionExecution:
      vi.fn<(typeof import('@/services/action'))['prepareActionExecution']>(),
    handleFailedJob:
      vi.fn<
        (typeof import('@/workers/helpers/handle-failed-job'))['handleFailedJob']
      >(),
    recordLateScheduledStart:
      vi.fn<
        (typeof import('@/workers/helpers/record-late-scheduled-start'))['recordLateScheduledStart']
      >(),
  }
})

vi.mock(import('@/workers/helpers/record-late-scheduled-start'), () => ({
  recordLateScheduledStart: mocks.recordLateScheduledStart,
}))

vi.mock(import('@/queues/action'), () => ({
  makeActionJobId: vi.fn<(queueName: string, bullMqJobId: string) => string>(),
}))

vi.mock(import('@taskforcesh/bullmq-pro'), () => ({
  WorkerPro: mocks.workerConstructor,
  UnrecoverableError: class UnrecoverableError extends Error {},
}))

vi.mock(import('node:process'), async () => {
  const process = await vi.importActual<typeof import('process')>('process')

  return {
    default: {
      ...process,
      on: mocks.processOn,
    },
  }
})

vi.mock(import('@/config/redis'), async (importActual) => ({
  ...(await importActual<typeof import('@/config/redis')>()),
  createRedisClient: vi.fn(() => 'mock redis client'),
}))

vi.mock(import('@/helpers/tracer'), () => ({
  default: {
    wrap: vi.fn<(typeof import('@/helpers/tracer'))['default']['wrap']>(
      (_name: string, processor: unknown) => processor,
    ),
    scope: () => ({ active: () => ({ addTags: vi.fn() }) }),
  },
}))

vi.mock(import('@/services/action'), async (importActual) => ({
  ...(await importActual<typeof import('@/services/action')>()),
  prepareActionExecution: mocks.prepareActionExecution,
}))

vi.mock(import('@/workers/helpers/handle-failed-job'), () => ({
  handleFailedJob: mocks.handleFailedJob,
}))

vi.mock(import('@/apps'), () => ({
  default: {},
}))

vi.mock(import('@/helpers/generate-error-email'), () => ({
  isErrorEmailAlreadySent: vi.fn<(flowId: string) => Promise<boolean>>(),
  sendErrorEmail:
    vi.fn<
      (typeof import('@/helpers/generate-error-email'))['sendErrorEmail']
    >(),
}))

const batchConfig: IActionBatchQueue = {
  getGroupConfigForJob: vi.fn(),
  queueRateLimit: {
    max: 1,
    duration: 5000,
  },
}

const workerParams = {
  appKey: 'm365-excel',
  queueName: '{app-actions-m365-excel-batch}',
  batchConfig,
}

describe(makeActionBatchWorker, () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('creates a batch worker for the specified queue name', () => {
    makeActionBatchWorker(workerParams)

    expect(mocks.workerConstructor).toHaveBeenCalledWith(
      workerParams.queueName,
      expect.anything(),
      expect.anything(),
    )
  })

  it('configures batch processing with group affinity', () => {
    makeActionBatchWorker(workerParams)

    expect(mocks.workerConstructor).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({
        batch: expect.objectContaining({
          size: M365_BATCH_SIZE,
          groupAffinity: true,
        }),
      }),
    )
  })

  it('sets group.concurrency equal to batch.size (throughput cap)', () => {
    makeActionBatchWorker(workerParams)

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const workerOptions = (mocks.workerConstructor.mock.calls[0] as any[])[2]
    expect(workerOptions.group.concurrency).toBe(M365_BATCH_SIZE)
    expect(workerOptions.group.concurrency).toBe(workerOptions.batch.size)
  })

  it('applies the batch config queue rate limit as the worker limiter', () => {
    makeActionBatchWorker(workerParams)

    expect(mocks.workerConstructor).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({
        limiter: {
          max: 1,
          duration: 5000,
        },
      }),
    )
  })

  it('registers worker event handlers', () => {
    makeActionBatchWorker(workerParams)

    // registerWorkerEventHandlers attaches listeners via worker.on
    expect(mocks.workerOn).toHaveBeenCalled()
  })

  it('attaches a StepError as the cause of an isolated job failure', async () => {
    const stepError = new StepError({
      name: 'n',
      solution: 's',
      kind: 'config',
    })

    mocks.prepareActionExecution.mockRejectedValue(stepError)

    const batchJob = {
      id: 'job-1',
      data: { flowId: 'flow-1', executionId: 'execution-1', stepId: 'step-1' },
      opts: {},
      setAsFailed: vi.fn(),
    }

    makeActionBatchWorker(workerParams)

    const processor = (
      mocks.workerConstructor.mock.calls.at(-1) as unknown as [
        string,
        (job: unknown) => Promise<void>,
      ]
    )[1]

    await processor({ getBatch: () => [batchJob] })

    const [failedJob, failedJobError] = mocks.handleFailedJob.mock.calls[0]
    expect(failedJob).toBe(batchJob)
    expect(failedJobError.cause).toBe(stepError)
    expect(Object.keys(failedJobError)).not.toContain('cause')
  })

  describe('processor', () => {
    afterEach(() => {
      vi.clearAllMocks()
    })

    it.each<{ name: string; config: IActionBatchQueue }>([
      { name: 'with a queue-wide rate limit', config: batchConfig },
      {
        name: 'without a queue-wide rate limit',
        config: { getGroupConfigForJob: vi.fn() },
      },
    ])(
      'records late scheduled starts for every member before preparing the batch $name',
      async ({ config }) => {
        const members = [
          { id: '1', group: { id: 'file-1' } },
          { id: '2', group: undefined },
        ].map(({ id, group }) => ({
          id,
          data: {
            flowId: 'flow-1',
            executionId: `execution-${id}`,
            stepId: 'step-1',
          },
          opts: group ? { group } : {},
          setAsFailed: vi.fn(),
        }))

        mocks.prepareActionExecution.mockRejectedValue(new Error('no step'))
        makeActionBatchWorker({ ...workerParams, batchConfig: config })

        const calls = fromPartial<[string, (job: unknown) => Promise<void>][]>(
          mocks.workerConstructor.mock.calls,
        )

        await calls.at(-1)![1]({ getBatch: () => members })

        for (const member of members) {
          expect(mocks.recordLateScheduledStart).toHaveBeenCalledWith({
            job: member,
            queueName: '{app-actions-m365-excel-batch}',
            rateLimited:
              config.queueRateLimit !== undefined ||
              member.opts.group !== undefined,
          })
        }

        expect(mocks.recordLateScheduledStart).toHaveBeenCalledBefore(
          mocks.prepareActionExecution,
        )
      },
    )
  })
})
