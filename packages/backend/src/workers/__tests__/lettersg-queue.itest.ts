import { setTimeout } from 'node:timers/promises'

import type { IActionJobData } from '@plumber/types'
import type { WorkerPro } from '@taskforcesh/bullmq-pro'
import { http, HttpResponse } from 'msw'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'

import { USE_LETTERSG_QUEUE_FLAG } from '@/config/flags'
import {
  LETTERSG_FLOW_CONCURRENCY,
  LETTERSG_WORKER_CONCURRENCY,
} from '@/config/workers'
import { DEFAULT_JOB_OPTIONS } from '@/helpers/default-job-configuration'
import Connection from '@/models/connection'
import Execution from '@/models/execution'
import ExecutionStep from '@/models/execution-step'
import Flow from '@/models/flow'
import User from '@/models/user'
import {
  appActionQueues,
  enqueueActionJob,
  mainActionQueue,
} from '@/queues/action'
import { resetLdFlags, setLdFlag } from '@/test/launch-darkly-flags'
import { server } from '@/test/msw/server'
import {
  appActionBatchWorkers,
  appActionWorkers,
  mainActionWorker,
} from '@/workers/action'

import { backupWorker, flushQueue, restoreWorker } from './test-helpers'
import type { WorkerState } from './test-helpers'

const lettersgQueue = appActionQueues.lettersg
const lettersgWorker = appActionWorkers.lettersg

const allActionWorkers = () => [
  mainActionWorker,
  ...Object.values(appActionWorkers),
  ...Object.values(appActionBatchWorkers),
]

const CAP_SETTLE_MS = 500

// The backend's TypeScript lib predates Promise.withResolvers.
const makeSignal = () => {
  let resolve: () => void = () => undefined
  const promise = new Promise<void>((onResolve) => {
    resolve = onResolve
  })

  return { promise, resolve: () => resolve() }
}

const LETTERS_URL = 'https://staging.letters.gov.sg/api/v1/letters'

const letterResponse = () =>
  HttpResponse.json({
    publicId: 'letter-1',
    letterLink: 'https://letters.gov.sg/letter-1',
    issuedLetter: '<p>Alice</p>',
    createdAt: 'Tue Dec 15 2026',
  })

/** Builds one webhook -> createLetter pipe with `runCount` executions. */
const createLetterRuns = async (runCount = 1) => {
  const user = await User.query()
    .findOne({ email: 'tester@open.gov.sg' })
    .throwIfNotFound()

  const connection = await Connection.query().insertAndFetch({
    key: 'lettersg',
    userId: user.id,
    verified: true,
    formattedData: { apiKey: 'test_itest-key' },
  })

  const flow = await Flow.query().insertGraphAndFetch({
    userId: user.id,
    name: 'lettersg-queue-itest',
    steps: [
      {
        appKey: 'webhook',
        key: 'catchRawWebhook',
        type: 'trigger',
        position: 1,
        status: 'completed',
      },
      {
        appKey: 'lettersg',
        key: 'createLetter',
        type: 'action',
        position: 2,
        status: 'completed',
        connectionId: connection.id,
        parameters: {
          templateId: '1',
          shouldGeneratePdf: false,
          letterParams: [{ field: 'name', value: 'Alice' }],
        },
      },
    ],
  })

  const [trigger, action] = flow.steps

  return Promise.all(
    Array.from({ length: runCount }, async () => {
      const execution = await Execution.query().insertAndFetch({
        flowId: flow.id,
        testRun: false,
      })

      await ExecutionStep.query().insert({
        executionId: execution.id,
        stepId: trigger.id,
        status: 'success',
        dataOut: {},
      })

      return { flowId: flow.id, executionId: execution.id, stepId: action.id }
    }),
  )
}

const enqueueLetterRun = async (
  run: Awaited<ReturnType<typeof createLetterRuns>>[number],
) =>
  await enqueueActionJob({
    appKey: 'lettersg',
    actionKey: 'createLetter',
    jobName: `${run.executionId}-${run.stepId}`,
    jobData: run,
    jobOptions: DEFAULT_JOB_OPTIONS,
  })

/** Resolves with the name of the queue whose worker completed the run. */
const runLetterJob = async (): Promise<string> => {
  const [run] = await createLetterRuns()

  const completedOn = new Promise<string>((resolve) => {
    const listen = (worker: WorkerPro<IActionJobData>) => {
      worker.on('completed', (job) => {
        if (job.data.executionId === run.executionId) {
          resolve(worker.name)
        }
      })
    }

    listen(mainActionWorker)
    listen(lettersgWorker)
  })

  await enqueueLetterRun(run)
  const queueName = await completedOn

  const steps = await ExecutionStep.query().where({
    execution_id: run.executionId,
    step_id: run.stepId,
  })

  expect(steps.map((step) => step.status)).toStrictEqual(['success'])

  return queueName
}

describe('lettersg queue', () => {
  let originalLettersgState: WorkerState
  let originalMainState: WorkerState

  beforeAll(async () => {
    for (const worker of allActionWorkers()) {
      worker.resume()
    }

    originalLettersgState = await backupWorker(lettersgWorker)
    originalMainState = await backupWorker(mainActionWorker)
    await lettersgWorker.waitUntilReady()
    await mainActionWorker.waitUntilReady()
  })

  afterEach(async () => {
    await resetLdFlags()
    await flushQueue(lettersgQueue, lettersgWorker)
    await flushQueue(mainActionQueue, mainActionWorker)
    await restoreWorker(lettersgWorker, originalLettersgState)
    await restoreWorker(mainActionWorker, originalMainState)
  })

  // Files sharing this module graph would lose jobs they expect to stay queued to running workers.
  afterAll(async () => {
    await Promise.all(
      allActionWorkers().map(async (w) => {
        await w.pause()
      }),
    )
  })

  it.each([
    { flag: true, queueName: lettersgQueue.name },
    { flag: false, queueName: mainActionQueue.name },
  ])(
    'runs a letter on $queueName when the flag is $flag',
    async ({ flag, queueName }) => {
      await setLdFlag(USE_LETTERSG_QUEUE_FLAG, flag)
      server.use(http.post(LETTERS_URL, letterResponse))

      await expect(runLetterJob()).resolves.toBe(queueName)
    },
  )

  it("runs at most LETTERSG_FLOW_CONCURRENCY of one pipe's letters at once", async () => {
    await setLdFlag(USE_LETTERSG_QUEUE_FLAG, true)
    const limitReached = makeSignal()
    const release = makeSignal()
    let inFlight = 0
    let maxInFlight = 0
    server.use(
      http.post(LETTERS_URL, async () => {
        inFlight += 1
        maxInFlight = Math.max(maxInFlight, inFlight)
        if (inFlight === LETTERSG_FLOW_CONCURRENCY) {
          limitReached.resolve()
        }
        await release.promise
        inFlight -= 1
        return letterResponse()
      }),
    )
    const runs = await createLetterRuns(LETTERSG_WORKER_CONCURRENCY)
    const allCompleted = makeSignal()
    let completedCount = 0
    lettersgWorker.on('completed', () => {
      completedCount += 1
      if (completedCount === runs.length) {
        allCompleted.resolve()
      }
    })

    await Promise.all(runs.map(async (run) => await enqueueLetterRun(run)))
    await limitReached.promise
    // Gives the worker's spare slots time to take a 4th job if the cap failed.
    await setTimeout(CAP_SETTLE_MS)
    release.resolve()
    await allCompleted.promise

    expect(maxInFlight).toBe(LETTERSG_FLOW_CONCURRENCY)
  }, 20_000)
})
