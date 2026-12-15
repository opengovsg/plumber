import { http, HttpResponse } from 'msw'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'

import { CUSTOM_API_FLOW_CONCURRENCY } from '@/config/workers'
import { DEFAULT_JOB_OPTIONS } from '@/helpers/default-job-configuration'
import { appActionQueues, mainActionQueue } from '@/queues/action'
import { server } from '@/test/msw/server'
import { appActionWorkers, mainActionWorker } from '@/workers/action'

import {
  createCustomApiRuns,
  CUSTOM_API_ORIGIN,
  getActionStatuses,
  makeSignal,
  measurePerPipeConcurrency,
  PER_PIPE_CONCURRENCY_TEST_TIMEOUT_MS,
  pauseActionWorkers,
  resumeActionWorkers,
} from './action-worker-test-helpers'
import { backupWorker, flushQueue, restoreWorker } from './test-helpers'
import type { WorkerState } from './test-helpers'

const queue = appActionQueues['custom-api']
const worker = appActionWorkers['custom-api']

describe('custom-api queue', () => {
  let originalWorkerState: WorkerState
  let originalMainWorkerState: WorkerState

  beforeAll(async () => {
    resumeActionWorkers()
    originalWorkerState = await backupWorker(worker)
    originalMainWorkerState = await backupWorker(mainActionWorker)
    await worker.waitUntilReady()
    await mainActionWorker.waitUntilReady()
  })

  afterEach(async () => {
    await flushQueue(queue, worker)
    await flushQueue(mainActionQueue, mainActionWorker)
    await restoreWorker(worker, originalWorkerState)
    await restoreWorker(mainActionWorker, originalMainWorkerState)
  })

  afterAll(async () => {
    await pauseActionWorkers()
  })

  it(
    "runs at most 3 of one pipe's jobs at once while another pipe's job starts",
    async () => {
      await expect(
        measurePerPipeConcurrency({
          worker,
          appKey: 'custom-api',
          flowConcurrency: CUSTOM_API_FLOW_CONCURRENCY,
        }),
      ).resolves.toBe(CUSTOM_API_FLOW_CONCURRENCY)
    },
    PER_PIPE_CONCURRENCY_TEST_TIMEOUT_MS,
  )

  it('still runs an ungrouped custom-api job left in the main queue before deploy', async () => {
    server.use(
      http.get(`${CUSTOM_API_ORIGIN}/ok`, () =>
        HttpResponse.json({ ok: true }),
      ),
    )
    const [run] = await createCustomApiRuns('/ok')
    const jobCompleted = makeSignal()
    mainActionWorker.on('completed', (job) => {
      if (job.data.executionId === run.executionId) {
        jobCompleted.resolve(undefined)
      }
    })

    await mainActionQueue.add(
      `${run.executionId}-${run.stepId}`,
      run,
      DEFAULT_JOB_OPTIONS,
    )
    await jobCompleted.promise

    await expect(getActionStatuses(run)).resolves.toStrictEqual(['success'])
  })
})
