import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'

import { MAIN_ACTION_FLOW_CONCURRENCY } from '@/config/workers'
import { mainActionQueue } from '@/queues/action'
import { mainActionWorker } from '@/workers/action'

import {
  measurePerPipeConcurrency,
  PER_PIPE_CONCURRENCY_TEST_TIMEOUT_MS,
  pauseActionWorkers,
  resumeActionWorkers,
} from './action-worker-test-helpers'
import { backupWorker, flushQueue, restoreWorker } from './test-helpers'
import type { WorkerState } from './test-helpers'

describe('main action queue', () => {
  let originalWorkerState: WorkerState

  beforeAll(async () => {
    resumeActionWorkers()
    originalWorkerState = await backupWorker(mainActionWorker)
    await mainActionWorker.waitUntilReady()
  })

  afterEach(async () => {
    await flushQueue(mainActionQueue, mainActionWorker)
    await restoreWorker(mainActionWorker, originalWorkerState)
  })

  afterAll(async () => {
    await pauseActionWorkers()
  })

  it(
    "runs at most 3 of one pipe's jobs at once while another pipe's job starts",
    async () => {
      await expect(
        measurePerPipeConcurrency({
          worker: mainActionWorker,
          flowConcurrency: MAIN_ACTION_FLOW_CONCURRENCY,
        }),
      ).resolves.toBe(MAIN_ACTION_FLOW_CONCURRENCY)
    },
    PER_PIPE_CONCURRENCY_TEST_TIMEOUT_MS,
  )
})
