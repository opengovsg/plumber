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
import flowQueue from '@/queues/flow'
import { worker as flowWorker } from '@/workers/flow'

import { backupWorker, flushQueue, restoreWorker } from './test-helpers'
import type { WorkerState } from './test-helpers'

const mocks = vi.hoisted(() => ({
  processFlow: vi.fn(async () => ({
    data: [],
    error: null,
  })),
  flowQueryResult: vi.fn(() => ({
    active: true,
    getTriggerStep: vi.fn(async () => ({})),
  })),
}))

vi.mock(import('@/queues/trigger'), () => ({
  default: {
    add: vi.fn<(typeof import('@/queues/trigger'))['default']['add']>(),
  },
}))

vi.mock(import('@/models/flow'), () => ({
  default: {
    query: vi.fn(() => ({
      findById: vi.fn(() => ({
        throwIfNotFound: mocks.flowQueryResult,
      })),
    })),
  },
}))

vi.mock(import('@/services/flow'), () => ({
  processFlow: mocks.processFlow,
}))

let logInfo: MockInstance<typeof logger.info>
let logError: MockInstance<typeof logger.error>

describe('Flow worker', () => {
  let originalWorkerState: WorkerState | null = null

  beforeAll(async () => {
    originalWorkerState = await backupWorker(flowWorker)
    await flowWorker.waitUntilReady()
  })

  beforeEach(() => {
    vi.clearAllMocks()
    logInfo = vi.spyOn(logger, 'info')
    logError = vi.spyOn(logger, 'error')
    mocks.processFlow.mockReset()
    mocks.processFlow.mockResolvedValue({
      data: [],
      error: null,
    })
  })

  afterEach(async () => {
    await flushQueue(flowQueue, flowWorker)

    // Tests tend to clobber workers (e.g adding listeners), so restore
    // original state after each test
    await restoreWorker(flowWorker, originalWorkerState!)

    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  // Close worker and queue so they don't linger in the shared test process
  // and steal jobs from later itest files on the same Redis queue.
  afterAll(async () => {
    await flowWorker.close()
    await flowQueue.close()
  })

  describe('Event listeners', () => {
    it('logs jobs as started on completion', async () => {
      const jobProcessed = new Promise<void>((resolve) => {
        flowWorker.on('completed', async (_) => {
          resolve()
        })
      })

      const job = await flowQueue.add(
        'test-job',
        {
          flowId: 'test-flow-id',
        },
        {
          jobId: 'test-job-id',
        },
      )

      await jobProcessed

      expect(logInfo).toHaveBeenCalledWith(
        `JOB ID: ${job.id} - FLOW ID: test-flow-id has started!`,
      )
    })

    it('logs an error on job failure', async () => {
      mocks.processFlow.mockImplementation(() => {
        throw new Error('some error')
      })

      const jobProcessed = new Promise<void>((resolve) => {
        flowWorker.on('failed', async (_) => {
          resolve()
        })
      })

      const job = await flowQueue.add(
        'test-job',
        {
          flowId: 'test-flow-id',
        },
        {
          jobId: 'test-job-id',
        },
      )

      await jobProcessed

      expect(logError).toHaveBeenCalledWith(
        `JOB ID: ${job.id} - FLOW ID: test-flow-id has failed to start with some error`,
      )
    })

    it('logs an error if an event callback itself throws an error', async () => {
      flowWorker.on('completed', () => {
        throw new Error('callback error')
      })

      const jobProcessed = new Promise<void>((resolve) => {
        flowWorker.on('error', async (_) => {
          resolve()
        })
      })

      await flowQueue.add(
        'test-job',
        {
          flowId: 'test-flow-id',
        },
        {
          jobId: 'test-job-id',
        },
      )
      await jobProcessed

      expect(logError).toHaveBeenCalledWith(
        'Worker errored with callback error',
        expect.any(Object),
      )
    })
  })
})
