import { UnrecoverableError } from '@taskforcesh/bullmq-pro'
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

import logger from '@/helpers/logger'
import triggerQueue from '@/queues/trigger'
import { worker as triggerWorker } from '@/workers/trigger'

import { backupWorker, flushQueue, restoreWorker } from './test-helpers'
import type { WorkerState } from './test-helpers'

const mocks = vi.hoisted(() => ({
  processTrigger: vi.fn(async () => ({})),
  flowQueryResult: vi.fn(() => ({
    getTriggerStep: vi.fn(async () => ({})),
  })),
  enqueueActionJob:
    vi.fn<(typeof import('@/queues/action'))['enqueueActionJob']>(),
  getNextStep: vi.fn(),
}))

vi.mock(import('@/models/step'), () => ({
  default: {
    query: vi.fn(() => ({
      findById: vi.fn(() => ({
        throwIfNotFound: vi.fn(() => ({
          getNextStep: mocks.getNextStep,
        })),
      })),
    })),
  },
}))

vi.mock(import('@/queues/action'), () => ({
  enqueueActionJob: mocks.enqueueActionJob,
}))

vi.mock(import('@/services/trigger'), () => ({
  processTrigger: mocks.processTrigger,
}))

let logInfo: MockInstance<typeof logger.info>
let logError: MockInstance<typeof logger.error>

describe('Trigger worker', () => {
  let originalWorkerState: WorkerState | null = null

  beforeAll(async () => {
    originalWorkerState = await backupWorker(triggerWorker)
    await triggerWorker.waitUntilReady()
  })

  beforeEach(() => {
    vi.clearAllMocks()
    logInfo = vi.spyOn(logger, 'info')
    logError = vi.spyOn(logger, 'error')
    mocks.processTrigger.mockReset()
    mocks.processTrigger.mockResolvedValue({})
    mocks.enqueueActionJob.mockReset()
    mocks.getNextStep.mockReset()
  })

  afterEach(async () => {
    await flushQueue(triggerQueue, triggerWorker)

    // Tests tend to clobber workers (e.g adding listeners), so restore original
    // state after each test
    await restoreWorker(triggerWorker, originalWorkerState!)

    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  // Close worker and queue so they don't linger in the shared test process
  // and steal jobs from later itest files on the same Redis queue.
  afterAll(async () => {
    await triggerWorker.close()
    await triggerQueue.close()
  })

  describe('Event listeners', () => {
    it('logs jobs as started on completion', async () => {
      mocks.processTrigger.mockResolvedValue({
        executionId: 'test-execution-id',
        executionStep: {
          // Mock to true so that we return immediately.
          isFailed: true,
        },
      })

      const jobProcessed = new Promise<void>((resolve) => {
        triggerWorker.on('completed', async (_) => {
          resolve()
        })
      })

      const job = await triggerQueue.add('test-job', {
        flowId: 'test-flow-id',
      })

      await jobProcessed

      expect(logInfo).toHaveBeenCalledWith(
        `JOB ID: ${job.id} - FLOW ID: test-flow-id has started!`,
      )
    })

    it('logs an error on job failure', async () => {
      mocks.processTrigger.mockImplementation(() => {
        throw new Error('some error')
      })

      const jobProcessed = new Promise<void>((resolve) => {
        triggerWorker.on('failed', async (_) => {
          resolve()
        })
      })

      const job = await triggerQueue.add('test-job', {
        flowId: 'test-flow-id',
      })

      await jobProcessed

      expect(logError).toHaveBeenCalledWith(
        `JOB ID: ${job.id} - FLOW ID: test-flow-id has failed to start with some error`,
      )
    })

    it('logs an error if an event callback itself throws an error', async () => {
      triggerWorker.on('completed', () => {
        throw new Error('callback error')
      })

      mocks.processTrigger.mockResolvedValue({
        executionId: 'test-execution-id',
        executionStep: {
          // Mock to true so that we return immediately.
          isFailed: true,
        },
      })

      const jobProcessed = new Promise<void>((resolve) => {
        triggerWorker.on('error', async (_) => {
          resolve()
        })
      })

      await triggerQueue.add('test-job', {
        flowId: 'test-flow-id',
      })
      await jobProcessed

      expect(logError).toHaveBeenCalledWith(
        'Worker errored with callback error',
        expect.any(Object),
      )
    })
  })

  describe('Job enqueing', () => {
    it('enqueues the next step to the correct app queue', async () => {
      mocks.processTrigger.mockResolvedValue({
        executionId: 'test-execution-id',
        executionStep: { isFailed: false, stepId: 'curr-step-id' },
      })
      mocks.getNextStep.mockResolvedValueOnce({
        id: 'next-step-id',
        appKey: 'next-step-app',
      })

      const jobProcessed = new Promise<void>((resolve) => {
        triggerWorker.on('completed', async (_) => {
          resolve()
        })
      })

      await triggerQueue.add('test-job', {
        flowId: 'test-flow-id',
      })
      await jobProcessed

      expect(mocks.enqueueActionJob).toHaveBeenCalledWith(
        expect.objectContaining({
          appKey: 'next-step-app',
        }),
      )
    })

    it('throws an unrecoverable error if job enqueue failed', async () => {
      mocks.processTrigger.mockResolvedValueOnce({
        executionId: 'test-execution-id',
        executionStep: { isFailed: false, stepId: 'curr-step-id' },
      })
      mocks.getNextStep.mockResolvedValueOnce({
        id: 'next-step-id',
        appKey: 'next-step-app',
      })
      mocks.enqueueActionJob.mockRejectedValueOnce(new Error('test-error'))

      const jobProcessed = new Promise<void>((resolve) => {
        triggerWorker.on('failed', async (_job, err) => {
          if (
            err instanceof UnrecoverableError &&
            err.message === 'test-error'
          ) {
            resolve()
          }
        })
      })

      await triggerQueue.add('test-job', {
        flowId: 'test-flow-id',
      })
      await jobProcessed
    })
  })
})
