import { randomUUID } from 'node:crypto'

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
import Flow from '@/models/flow'
import type Step from '@/models/step'
import User from '@/models/user'
import { appActionQueues, mainActionQueue } from '@/queues/action'
import triggerQueue from '@/queues/trigger'
import { worker as triggerWorker } from '@/workers/trigger'

import { backupWorker, flushQueue, restoreWorker } from './test-helpers'
import type { WorkerState } from './test-helpers'

let logInfo: MockInstance<typeof logger.info>
let logError: MockInstance<typeof logger.error>

// Tiles has its own action queue, so the test can tell it apart from the main queue.
const insertFlowWithTilesAction = async (config: Flow['config'] = {}) => {
  const user = await User.query()
    .findOne({ email: 'tester@open.gov.sg' })
    .throwIfNotFound()

  return await Flow.query().insertGraphAndFetch({
    userId: user.id,
    name: 'trigger worker flow',
    config,
    steps: [
      {
        appKey: 'webhook',
        key: 'catchRawWebhook',
        type: 'trigger',
        position: 1,
        status: 'completed',
      },
      {
        appKey: 'tiles',
        key: 'createTileRow',
        type: 'action',
        position: 2,
        status: 'completed',
      },
    ],
  })
}

const addTriggerJob = async (
  [triggerStep]: Step[],
  options: { failed?: boolean } = {},
) =>
  await triggerQueue.add('test-job', {
    flowId: triggerStep.flowId,
    stepId: triggerStep.id,
    triggerItem: {
      raw: { hello: 'world' },
      meta: { internalId: randomUUID() },
    },
    ...(options.failed === true && { error: { error: 'trigger failed' } }),
  })

describe('Trigger worker', () => {
  let originalWorkerState: WorkerState | null = null

  beforeAll(async () => {
    originalWorkerState = await backupWorker(triggerWorker)
    await triggerWorker.waitUntilReady()
  })

  beforeEach(() => {
    logInfo = vi.spyOn(logger, 'info')
    logError = vi.spyOn(logger, 'error')
  })

  afterEach(async () => {
    await flushQueue(triggerQueue, triggerWorker)

    // Tests tend to clobber workers (e.g adding listeners), so restore original
    // state after each test
    await restoreWorker(triggerWorker, originalWorkerState!)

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
      const flow = await insertFlowWithTilesAction()

      const jobProcessed = new Promise<void>((resolve) => {
        triggerWorker.on('completed', () => {
          resolve()
        })
      })

      // A failed trigger step makes the worker return without enqueuing an action.
      const job = await addTriggerJob(flow.steps, { failed: true })

      await jobProcessed

      expect(logInfo).toHaveBeenCalledWith(
        `JOB ID: ${job.id} - FLOW ID: ${flow.id} has started!`,
      )
    })

    it('logs an error on job failure', async () => {
      const flow = await insertFlowWithTilesAction({ isForceClogged: true })

      const jobProcessed = new Promise<void>((resolve) => {
        triggerWorker.on('failed', () => {
          resolve()
        })
      })

      const job = await addTriggerJob(flow.steps)

      await jobProcessed

      expect(logError).toHaveBeenCalledWith(
        `JOB ID: ${job.id} - FLOW ID: ${flow.id} has failed to start with Pipe ${flow.id} has been force clogged`,
      )
    })

    it('logs an error if an event callback itself throws an error', async () => {
      const flow = await insertFlowWithTilesAction()

      triggerWorker.on('completed', () => {
        throw new Error('callback error')
      })

      const jobProcessed = new Promise<void>((resolve) => {
        triggerWorker.on('error', () => {
          resolve()
        })
      })

      await addTriggerJob(flow.steps, { failed: true })
      await jobProcessed

      expect(logError).toHaveBeenCalledWith(
        'Worker errored with callback error',
        expect.any(Object),
      )
    })
  })

  describe('Job enqueing', () => {
    it('enqueues the next step to the correct app queue', async () => {
      const flow = await insertFlowWithTilesAction()
      const [, actionStep] = flow.steps

      const jobProcessed = new Promise<void>((resolve) => {
        triggerWorker.on('completed', () => {
          resolve()
        })
      })

      await addTriggerJob(flow.steps)
      await jobProcessed

      const tilesJobs = await appActionQueues.tiles.getJobs()
      const mainJobs = await mainActionQueue.getJobs()

      expect(mainJobs).toHaveLength(0)
      expect(tilesJobs.map((job) => job.data)).toStrictEqual([
        {
          flowId: flow.id,
          executionId: expect.any(String),
          stepId: actionStep.id,
        },
      ])
    })

    it('throws an unrecoverable error if job enqueue failed', async () => {
      const flow = await insertFlowWithTilesAction()

      // oxlint-disable-next-line landmines-testing/no-test-doubles -- simulates Redis rejecting the enqueue
      vi.spyOn(appActionQueues.tiles, 'add').mockRejectedValueOnce(
        new Error('test-error'),
      )

      const jobProcessed = new Promise<void>((resolve) => {
        triggerWorker.on('failed', (_job, err) => {
          if (
            err instanceof UnrecoverableError &&
            err.message === 'test-error'
          ) {
            resolve()
          }
        })
      })

      await addTriggerJob(flow.steps)
      await jobProcessed
    })
  })
})
