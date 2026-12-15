import type { IActionJobData } from '@plumber/types'
import type { WorkerPro } from '@taskforcesh/bullmq-pro'
import { http, HttpResponse } from 'msw'

import { DEFAULT_JOB_OPTIONS } from '@/helpers/default-job-configuration'
import Execution from '@/models/execution'
import ExecutionStep from '@/models/execution-step'
import Flow from '@/models/flow'
import User from '@/models/user'
import { enqueueActionJob } from '@/queues/action'
import { server } from '@/test/msw/server'
import {
  appActionBatchWorkers,
  appActionWorkers,
  mainActionWorker,
} from '@/workers/action'

// MSW intercepts the request before the socket connects, so this host never resolves.
export const CUSTOM_API_ORIGIN = 'https://custom-api-itest.example.com'

export interface CustomApiRun {
  flowId: string
  executionId: string
  stepId: string
}

/**
 * Builds a webhook -> custom-api pipe whose action calls
 * `${CUSTOM_API_ORIGIN}${path}`, with one execution per run.
 */
export const createCustomApiRuns = async (
  path: string,
  runCount = 1,
): Promise<CustomApiRun[]> => {
  const user = await User.query()
    .findOne({ email: 'tester@open.gov.sg' })
    .throwIfNotFound()

  const flow = await Flow.query().insertGraphAndFetch({
    userId: user.id,
    name: 'custom-api-queue-itest',
    steps: [
      {
        appKey: 'webhook',
        key: 'catchRawWebhook',
        type: 'trigger',
        position: 1,
        status: 'completed',
      },
      {
        appKey: 'custom-api',
        key: 'httpRequest',
        type: 'action',
        position: 2,
        status: 'completed',
        parameters: {
          method: 'GET',
          url: `${CUSTOM_API_ORIGIN}${path}`,
          customHeaders: [],
          data: '',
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

/** `appKey: null` routes the step like any app without its own queue. */
export const enqueueCustomApiRun = async (
  run: CustomApiRun,
  appKey: 'custom-api' | null = 'custom-api',
) =>
  await enqueueActionJob({
    appKey,
    actionKey: 'httpRequest',
    jobName: `${run.executionId}-${run.stepId}`,
    jobData: run,
    jobOptions: DEFAULT_JOB_OPTIONS,
  })

export const getActionStatuses = async (run: CustomApiRun) => {
  const steps = await ExecutionStep.query()
    .where({ execution_id: run.executionId, step_id: run.stepId })
    .orderBy('created_at', 'asc')

  return steps.map((step) => step.status)
}

// The backend's TypeScript lib predates Promise.withResolvers.
export const makeSignal = <T = undefined>() => {
  let resolve: (value: T) => void = () => undefined
  const promise = new Promise<T>((onResolve) => {
    resolve = onResolve
  })

  return { promise, resolve }
}

const allActionWorkers = () => [
  mainActionWorker,
  ...Object.values(appActionWorkers),
  ...Object.values(appActionBatchWorkers),
]

/**
 * Files sharing this module graph reuse these workers, so pause them instead of closing them.
 *
 * IMPORTANT: a running worker takes jobs that later files expect to stay queued.
 */
export const pauseActionWorkers = async (): Promise<void> => {
  await Promise.all(allActionWorkers().map(async (w) => await w.pause()))
}

export const resumeActionWorkers = (): void => {
  for (const w of allActionWorkers()) {
    w.resume()
  }
}

/**
 * Holds one pipe's requests open until another pipe's job starts. Returns the
 * most of the first pipe's jobs that ran at once.
 */
export const measurePerPipeConcurrency = async ({
  worker,
  appKey,
  flowConcurrency,
}: {
  worker: WorkerPro<IActionJobData>
  appKey: 'custom-api' | null
  flowConcurrency: number
}): Promise<number> => {
  const limitReached = makeSignal()
  const otherPipeStarted = makeSignal()
  const release = makeSignal()
  let inFlight = 0
  let maxInFlight = 0

  server.use(
    http.get(`${CUSTOM_API_ORIGIN}/slow`, async () => {
      inFlight += 1
      maxInFlight = Math.max(maxInFlight, inFlight)
      if (inFlight === flowConcurrency) {
        limitReached.resolve(undefined)
      }
      await release.promise
      inFlight -= 1
      return HttpResponse.json({ ok: true })
    }),
    http.get(`${CUSTOM_API_ORIGIN}/other`, () => {
      otherPipeStarted.resolve(undefined)
      return HttpResponse.json({ ok: true })
    }),
  )
  const slowRuns = await createCustomApiRuns('/slow', flowConcurrency + 2)
  const [otherRun] = await createCustomApiRuns('/other')

  let completedCount = 0
  const allCompleted = makeSignal()
  worker.on('completed', () => {
    completedCount += 1
    if (completedCount === slowRuns.length + 1) {
      allCompleted.resolve(undefined)
    }
  })

  await Promise.all(
    slowRuns.map(async (run) => await enqueueCustomApiRun(run, appKey)),
  )
  await enqueueCustomApiRun(otherRun, appKey)
  await Promise.all([limitReached.promise, otherPipeStarted.promise])
  release.resolve(undefined)
  await allCompleted.promise

  return maxInFlight
}
