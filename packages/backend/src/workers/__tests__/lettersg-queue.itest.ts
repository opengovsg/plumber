import type { IActionJobData } from '@plumber/types'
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

const SIGNAL_TIMEOUT_MS = 10_000
const OTHER_PIPE_API_KEY = 'test_other-pipe-key'

// A bounded wait lets the test release held requests, so cleanup never stalls on a failed test.
const waitOrThrow = async (promise: Promise<unknown>, message: string) => {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(message)), SIGNAL_TIMEOUT_MS)
  })
  try {
    await Promise.race([promise, timeout])
  } finally {
    clearTimeout(timer)
  }
}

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

/** Builds one webhook -> createLetter pipe with `runCount` executions. The API key identifies the pipe in MSW handlers. */
const createLetterRuns = async (runCount = 1, apiKey = 'test_itest-key') => {
  const user = await User.query()
    .findOne({ email: 'tester@open.gov.sg' })
    .throwIfNotFound()

  const connection = await Connection.query().insertAndFetch({
    key: 'lettersg',
    userId: user.id,
    verified: true,
    formattedData: { apiKey },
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

  let onMain: (job: { data: IActionJobData }) => void = () => undefined
  let onLettersg: (job: { data: IActionJobData }) => void = () => undefined
  const completedOn = new Promise<string>((resolve) => {
    const listenerFor =
      (queueName: string) => (job: { data: IActionJobData }) => {
        if (job.data.executionId === run.executionId) {
          resolve(queueName)
        }
      }
    onMain = listenerFor(mainActionWorker.name)
    onLettersg = listenerFor(lettersgWorker.name)
    mainActionWorker.on('completed', onMain)
    lettersgWorker.on('completed', onLettersg)
  })

  let queueName: string
  try {
    await enqueueLetterRun(run)
    await waitOrThrow(completedOn, 'The letter job never completed')
    queueName = await completedOn
  } finally {
    mainActionWorker.off('completed', onMain)
    lettersgWorker.off('completed', onLettersg)
  }

  const steps = await ExecutionStep.query().where({
    execution_id: run.executionId,
    step_id: run.stepId,
  })

  expect(steps.map((step) => step.status)).toStrictEqual(['success'])

  return queueName
}

// TODO: After rollout, remove the flag setup and the main-queue routing case.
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

  it(
    "runs at most LETTERSG_FLOW_CONCURRENCY of one pipe's letters while another pipe's letter starts",
    async () => {
      await setLdFlag(USE_LETTERSG_QUEUE_FLAG, true)
      const slowRuns = await createLetterRuns(LETTERSG_WORKER_CONCURRENCY)
      const [otherRun] = await createLetterRuns(1, OTHER_PIPE_API_KEY)
      const slowFlowId = slowRuns[0].flowId

      const limitReached = makeSignal()
      const otherPipeStarted = makeSignal()
      const release = makeSignal()
      const allCompleted = makeSignal()
      let slowInFlight = 0
      let completedCount = 0

      server.use(
        http.post(LETTERS_URL, async ({ request }) => {
          if (
            request.headers.get('authorization') ===
            `Bearer ${OTHER_PIPE_API_KEY}`
          ) {
            otherPipeStarted.resolve()
            return letterResponse()
          }
          slowInFlight += 1
          if (slowInFlight === LETTERSG_FLOW_CONCURRENCY) {
            limitReached.resolve()
          }
          await release.promise
          return letterResponse()
        }),
      )
      const onCompleted = () => {
        completedCount += 1
        if (completedCount === slowRuns.length + 1) {
          allCompleted.resolve()
        }
      }
      lettersgWorker.on('completed', onCompleted)

      try {
        await Promise.all(
          slowRuns.map(async (run) => await enqueueLetterRun(run)),
        )
        await enqueueLetterRun(otherRun)
        await waitOrThrow(
          Promise.all([limitReached.promise, otherPipeStarted.promise]),
          'The first pipe never filled its cap, or the other pipe never started',
        )

        // Requests are still held, so BullMQ's active list shows the cap and not MSW timing.
        const activeJobs = await lettersgQueue.getActive()
        const activeSlowJobCount = activeJobs.filter(
          (job) => job.data.flowId === slowFlowId,
        ).length

        release.resolve()
        await waitOrThrow(allCompleted.promise, 'Held letters never completed')

        expect(activeSlowJobCount).toBe(LETTERSG_FLOW_CONCURRENCY)
      } finally {
        release.resolve()
        lettersgWorker.off('completed', onCompleted)
      }
    },
    // Covers both signal waits plus fixture setup, so the test's own error fires before Vitest's.
    2 * SIGNAL_TIMEOUT_MS + 10_000,
  )
})
