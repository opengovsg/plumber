import { http, HttpResponse } from 'msw'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'

import { USE_CUSTOM_API_QUEUE_FLAG } from '@/config/flags'
import { CUSTOM_API_FLOW_CONCURRENCY } from '@/config/workers'
import RetriableError from '@/errors/retriable-error'
import { DEFAULT_JOB_OPTIONS } from '@/helpers/default-job-configuration'
import {
  appActionQueues,
  enqueueActionJob,
  mainActionQueue,
} from '@/queues/action'
import { resetLdFlags, setLdFlag } from '@/test/launch-darkly-flags'
import { server } from '@/test/msw/server'
import { appActionWorkers, mainActionWorker } from '@/workers/action'

import {
  createCustomApiRuns,
  CUSTOM_API_ORIGIN,
  enqueueCustomApiRun,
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
    await resetLdFlags()
    await flushQueue(queue, worker)
    await flushQueue(mainActionQueue, mainActionWorker)
    await restoreWorker(worker, originalWorkerState)
    await restoreWorker(mainActionWorker, originalMainWorkerState)
  })

  afterAll(async () => {
    await pauseActionWorkers()
  })

  it.each([
    { flag: true, queueName: queue.name },
    { flag: false, queueName: mainActionQueue.name },
  ])(
    'runs a custom-api job on $queueName when the flag is $flag',
    async ({ flag, queueName }) => {
      await setLdFlag(USE_CUSTOM_API_QUEUE_FLAG, flag)
      server.use(
        http.get(`${CUSTOM_API_ORIGIN}/ok`, () =>
          HttpResponse.json({ ok: true }),
        ),
      )
      const [run] = await createCustomApiRuns('/ok')
      const jobCompleted = makeSignal<string>()

      const onCompleted = (job: { queueName: string; data: typeof run }) => {
        if (job.data.executionId === run.executionId) {
          jobCompleted.resolve(job.queueName)
        }
      }

      worker.on('completed', onCompleted)
      mainActionWorker.on('completed', onCompleted)

      try {
        await enqueueActionJob({
          appKey: 'custom-api',
          actionKey: 'httpRequest',
          jobName: `${run.executionId}-${run.stepId}`,
          jobData: run,
          jobOptions: DEFAULT_JOB_OPTIONS,
        })

        await expect(jobCompleted.promise).resolves.toBe(queueName)
        await expect(getActionStatuses(run)).resolves.toStrictEqual(['success'])
      } finally {
        worker.off('completed', onCompleted)
        mainActionWorker.off('completed', onCompleted)
      }
    },
  )

  it(
    "runs at most 3 of one pipe's jobs at once while another pipe's job starts",
    async () => {
      await setLdFlag(USE_CUSTOM_API_QUEUE_FLAG, true)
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

  it('delays only the job, not its group, on a 504', async () => {
    await setLdFlag(USE_CUSTOM_API_QUEUE_FLAG, true)
    server.use(
      http.get(
        `${CUSTOM_API_ORIGIN}/gateway-timeout`,
        () => new HttpResponse(null, { status: 504 }),
      ),
    )
    const [run] = await createCustomApiRuns('/gateway-timeout')
    const jobFailed = makeSignal<Error>()
    worker.on('failed', (_job, error) => {
      jobFailed.resolve(error)
    })

    const job = await enqueueCustomApiRun(run)
    const error = await jobFailed.promise

    expect(error).toBeInstanceOf(RetriableError)
    expect(error).toMatchObject({ delayType: 'step' })
    expect(await job.getState()).toBe('delayed')
    expect(await queue.getGroupRateLimitTtl(run.flowId)).toBe(-2)
  })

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
