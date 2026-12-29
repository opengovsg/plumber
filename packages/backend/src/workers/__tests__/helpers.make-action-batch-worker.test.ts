import type { IActionBatchQueue, IActionJobData } from '@plumber/types'
import { JobPro, UnrecoverableError } from '@taskforcesh/bullmq-pro'
import type { WorkerPro } from '@taskforcesh/bullmq-pro'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { M365_BATCH_SIZE } from '@/config/workers'
import StepError from '@/errors/step'
import ExecutionStep from '@/models/execution-step'
import { buildIdleWorkerPro, lastWorkerProcessor } from '@/test/idle-worker-pro'

import { makeActionBatchWorker } from '../helpers/make-action-batch-worker'

const mocks = vi.hoisted(() => ({
  workerConstructor:
    vi.fn<(typeof import('@taskforcesh/bullmq-pro'))['WorkerPro']>(),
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

vi.mock('@/workers/helpers/record-late-scheduled-start', () => ({
  recordLateScheduledStart: mocks.recordLateScheduledStart,
}))

vi.mock('@/services/action', async (importActual) => ({
  ...(await importActual<typeof import('@/services/action')>()),
  prepareActionExecution: mocks.prepareActionExecution,
}))

vi.mock('@/workers/helpers/handle-failed-job', () => ({
  handleFailedJob: mocks.handleFailedJob,
}))

const batchConfig: IActionBatchQueue = {
  getGroupConfigForJob: vi.fn<IActionBatchQueue['getGroupConfigForJob']>(),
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

// Mirrors WorkerPro's own batch: a container job with empty data that holds the member jobs.
const buildBatchJob = (
  worker: WorkerPro<IActionJobData>,
  members: JobPro<IActionJobData>[],
): JobPro<IActionJobData> => {
  const batchJob = JobPro.fromJSON<IActionJobData>(worker, {
    id: members.map(({ id }) => id).join(','),
    name: 'batch',
    data: '',
    delay: '0',
    opts: '{}',
    progress: '0',
    priority: '0',
    timestamp: `${Date.now()}`,
    failedReason: '',
    returnvalue: '',
  })

  batchJob.setBatch(members)

  return batchJob
}

describe(makeActionBatchWorker, () => {
  const workers: WorkerPro<IActionJobData>[] = []

  const startWorker = (
    params: Parameters<typeof makeActionBatchWorker>[0] = workerParams,
  ): WorkerPro<IActionJobData> => {
    const worker = makeActionBatchWorker(params)
    workers.push(worker)

    return worker
  }

  afterEach(async () => {
    await Promise.all(workers.splice(0).map((worker) => worker.close()))
    vi.restoreAllMocks()
  })

  it('creates a batch worker for the specified queue name', () => {
    startWorker()

    expect(mocks.workerConstructor).toHaveBeenCalledWith(
      workerParams.queueName,
      expect.anything(),
      expect.anything(),
    )
  })

  it('configures batch processing with group affinity', () => {
    startWorker()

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
    startWorker()

    expect(mocks.workerConstructor).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({
        group: { concurrency: M365_BATCH_SIZE },
        batch: expect.objectContaining({ size: M365_BATCH_SIZE }),
      }),
    )
  })

  it('applies the batch config queue rate limit as the worker limiter', () => {
    startWorker()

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
    const worker = startWorker()

    expect(worker.eventNames()).toStrictEqual(
      expect.arrayContaining([
        'active',
        'completed',
        'failed',
        'ready',
        'closed',
        'error',
      ]),
    )
  })

  it('attaches a StepError as the cause of an isolated job failure', async () => {
    const stepError = new StepError({
      name: 'n',
      solution: 's',
      kind: 'config',
    })

    mocks.prepareActionExecution.mockRejectedValue(stepError)

    const worker = startWorker()

    const batchJob = new JobPro<IActionJobData>(
      worker,
      'action',
      { flowId: 'flow-1', executionId: 'execution-1', stepId: 'step-1' },
      {},
      'job-1',
    )

    await lastWorkerProcessor(mocks.workerConstructor)(
      buildBatchJob(worker, [batchJob]),
    )

    const [[failedJob, failedJobError]] = mocks.handleFailedJob.mock.calls
    expect(failedJob).toBe(batchJob)
    expect(failedJobError.cause).toBe(stepError)
    expect(Object.keys(failedJobError)).not.toContain('cause')
  })

  it('ends the execution of an isolated job when recording its failure fails', async () => {
    mocks.handleFailedJob.mockClear()
    mocks.prepareActionExecution.mockRejectedValue(new Error('no step'))
    vi.spyOn(ExecutionStep, 'patchIterationStatus').mockRejectedValue(
      new Error('Database error'),
    )

    const worker = startWorker()

    const batchJob = new JobPro<IActionJobData>(
      worker,
      'action',
      {
        flowId: 'flow-1',
        executionId: 'execution-1',
        stepId: 'step-1',
        metadata: { iteration: 1 },
      },
      {},
      'job-1',
    )

    await lastWorkerProcessor(mocks.workerConstructor)(
      buildBatchJob(worker, [batchJob]),
    )

    expect(mocks.handleFailedJob).toHaveBeenCalledExactlyOnceWith(
      batchJob,
      expect.any(UnrecoverableError),
      workerParams.queueName,
    )
  })

  describe('processor', () => {
    afterEach(() => {
      vi.clearAllMocks()
    })

    it.each<{ name: string; config: IActionBatchQueue }>([
      { name: 'with a queue-wide rate limit', config: batchConfig },
      {
        name: 'without a queue-wide rate limit',
        config: {
          getGroupConfigForJob:
            vi.fn<IActionBatchQueue['getGroupConfigForJob']>(),
        },
      },
    ])(
      'records late scheduled starts for every member before preparing the batch $name',
      async ({ config }) => {
        mocks.prepareActionExecution.mockRejectedValue(new Error('no step'))
        const worker = startWorker({ ...workerParams, batchConfig: config })

        const members = [
          { id: '1', group: { id: 'file-1' } },
          { id: '2', group: undefined },
        ].map(
          ({ id, group }) =>
            new JobPro<IActionJobData>(
              worker,
              'action',
              {
                flowId: 'flow-1',
                executionId: `execution-${id}`,
                stepId: 'step-1',
              },
              group ? { group } : {},
              id,
            ),
        )

        await lastWorkerProcessor(mocks.workerConstructor)(
          buildBatchJob(worker, members),
        )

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
