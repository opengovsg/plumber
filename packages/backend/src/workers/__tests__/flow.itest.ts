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
import Flow from '@/models/flow'
import User from '@/models/user'
import flowQueue from '@/queues/flow'
import { worker as flowWorker } from '@/workers/flow'

import { backupWorker, flushQueue, restoreWorker } from './test-helpers'
import type { WorkerState } from './test-helpers'

const insertFlow = async ({
  active,
  triggerKey,
}: {
  active: boolean
  triggerKey: string
}) => {
  const user = await User.query()
    .findOne({ email: 'tester@open.gov.sg' })
    .throwIfNotFound()

  const flow = await Flow.query().insertGraphAndFetch({
    userId: user.id,
    name: 'flow worker flow',
    steps: [
      {
        appKey: 'scheduler',
        key: triggerKey,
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

  // A published pipe rejects graph inserts, so publish it afterwards.
  if (active) {
    await flow.$query().patch({ active })
  }

  return flow
}

// The worker skips an inactive flow before polling its trigger, so the job completes without enqueuing anything.
const insertInactiveFlow = async () =>
  await insertFlow({ active: false, triggerKey: 'everyHour' })

let logInfo: MockInstance<typeof logger.info>
let logError: MockInstance<typeof logger.error>

describe('Flow worker', () => {
  let originalWorkerState: WorkerState | null = null

  beforeAll(async () => {
    originalWorkerState = await backupWorker(flowWorker)
    await flowWorker.waitUntilReady()
  })

  beforeEach(() => {
    logInfo = vi.spyOn(logger, 'info')
    logError = vi.spyOn(logger, 'error')
  })

  afterEach(async () => {
    await flushQueue(flowQueue, flowWorker)

    // Tests tend to clobber workers (e.g adding listeners), so restore
    // original state after each test
    await restoreWorker(flowWorker, originalWorkerState!)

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
      const flow = await insertInactiveFlow()

      const jobProcessed = new Promise<void>((resolve) => {
        flowWorker.on('completed', async (_) => {
          resolve()
        })
      })

      const job = await flowQueue.add(
        'test-job',
        {
          flowId: flow.id,
        },
        {
          jobId: 'test-job-id',
        },
      )

      await jobProcessed

      expect(logInfo).toHaveBeenCalledWith(
        `JOB ID: ${job.id} - FLOW ID: ${flow.id} has started!`,
      )
    })

    it('logs an error on job failure', async () => {
      // processFlow throws for a trigger key that no app defines.
      const flow = await insertFlow({
        active: true,
        triggerKey: 'missingTrigger',
      })

      const jobProcessed = new Promise<void>((resolve) => {
        flowWorker.on('failed', async (_) => {
          resolve()
        })
      })

      const job = await flowQueue.add(
        'test-job',
        {
          flowId: flow.id,
        },
        {
          jobId: 'test-job-id',
        },
      )

      await jobProcessed

      expect(logError).toHaveBeenCalledWith(
        `JOB ID: ${job.id} - FLOW ID: ${flow.id} has failed to start with Trigger command not found for step: ${flow.steps[0].id}`,
      )
    })

    it('logs an error if an event callback itself throws an error', async () => {
      const flow = await insertInactiveFlow()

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
          flowId: flow.id,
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
