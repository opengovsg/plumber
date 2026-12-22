/**
 * Business rule:
 * - "On a 429, custom-api pauses only that pipe's group for Retry-After, or 3s
 *   doubled each attempt without it. Other pipes keep running. The failure
 *   stays kind config."
 */
import { UnrecoverableError } from '@taskforcesh/bullmq-pro'
import { http, HttpResponse } from 'msw'
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'

import { USE_CUSTOM_API_QUEUE_FLAG } from '@/config/flags'
import { getStepErrorKind } from '@/errors/step'
import { MAXIMUM_JOB_ATTEMPTS } from '@/helpers/default-job-configuration'
import { appActionQueues } from '@/queues/action'
import { resetLdFlags, setLdFlag } from '@/test/launch-darkly-flags'
import { server } from '@/test/msw/server'
import { appActionWorkers } from '@/workers/action'

import {
  createCustomApiRuns,
  CUSTOM_API_ORIGIN,
  enqueueCustomApiRun,
  getActionStatuses,
  makeSignal,
  pauseActionWorkers,
  resumeActionWorkers,
} from './action-worker-test-helpers'
import { backupWorker, flushQueue, restoreWorker } from './test-helpers'
import type { WorkerState } from './test-helpers'

const queue = appActionQueues['custom-api']
const worker = appActionWorkers['custom-api']

/** Records each request time and resolves `hits[n]` when request n arrives. */
const mockApi = (
  path: string,
  response: (requestIndex: number) => Response | Promise<Response>,
) => {
  const times: number[] = []

  const hits = Array.from({ length: MAXIMUM_JOB_ATTEMPTS }, () => makeSignal())

  server.use(
    http.get(`${CUSTOM_API_ORIGIN}${path}`, async () => {
      const requestIndex = times.length
      hits[requestIndex]?.resolve(undefined)
      times.push(Date.now())

      return await response(requestIndex)
    }),
  )

  return { times, hits: hits.map(({ promise }) => promise) }
}

const tooManyRequests = (headers: Record<string, string> = {}) =>
  new HttpResponse(null, { status: 429, headers })

// The pause starts just after the response, so wait for it to appear.
const waitForGroupPauseAbove = async (
  flowId: string,
  minMs: number,
): Promise<number> =>
  await vi.waitFor(async () => {
    const ttl = await queue.getGroupRateLimitTtl(flowId)
    expect(ttl).toBeGreaterThan(minMs)

    return ttl
  })

describe('custom-api 429 group pause', () => {
  let originalWorkerState: WorkerState

  beforeAll(async () => {
    resumeActionWorkers()
    originalWorkerState = await backupWorker(worker)
    await worker.waitUntilReady()
  })

  beforeEach(async () => {
    await setLdFlag(USE_CUSTOM_API_QUEUE_FLAG, true)
    // The final failure sends the pipe owner an error email.
    server.use(
      http.post('https://api.postman.gov.sg/v1/transactional/email/send', () =>
        HttpResponse.json({}),
      ),
    )
  })

  afterEach(async () => {
    await resetLdFlags()
    await flushQueue(queue, worker)
    await restoreWorker(worker, originalWorkerState)
  })

  afterAll(async () => {
    await pauseActionWorkers()
  })

  it("pauses only the rate-limited pipe's group for Retry-After while another pipe runs", async () => {
    const limitedApi = mockApi('/limited', () =>
      tooManyRequests({ 'retry-after': '120' }),
    )

    server.use(
      http.get(`${CUSTOM_API_ORIGIN}/ok`, () =>
        HttpResponse.json({ ok: true }),
      ),
    )
    const [limitedRun] = await createCustomApiRuns('/limited')
    const [okRun] = await createCustomApiRuns('/ok')

    await enqueueCustomApiRun(limitedRun)
    await limitedApi.hits[0]
    await waitForGroupPauseAbove(limitedRun.flowId, 0)

    const okJobCompleted = makeSignal()
    worker.on('completed', (job) => {
      if (job.data.executionId === okRun.executionId) {
        okJobCompleted.resolve(undefined)
      }
    })
    await enqueueCustomApiRun(okRun)
    await okJobCompleted.promise

    const pauseMs = await queue.getGroupRateLimitTtl(limitedRun.flowId)
    await expect(getActionStatuses(okRun)).resolves.toStrictEqual(['success'])
    expect(limitedApi.times).toHaveLength(1)
    expect(pauseMs).toBeGreaterThan(110_000)
    expect(pauseMs).toBeLessThanOrEqual(120_000)
  })

  it('keeps the longest pause when a later 429 in the pipe has a shorter Retry-After', async () => {
    const longPauseSet = makeSignal()
    const limitedApi = mockApi('/limited', async (requestIndex) => {
      if (requestIndex === 0) {
        await limitedApi.hits[1]

        return tooManyRequests({ 'retry-after': '120' })
      }

      await longPauseSet.promise

      return tooManyRequests({ 'retry-after': '1' })
    })
    const runs = await createCustomApiRuns('/limited', 2)

    await Promise.all(runs.map(async (run) => await enqueueCustomApiRun(run)))
    await waitForGroupPauseAbove(runs[0].flowId, 110_000)
    longPauseSet.resolve(undefined)
    await vi.waitFor(async () => {
      await expect(queue.getActiveCount()).resolves.toBe(0)
    })

    await expect(
      queue.getGroupRateLimitTtl(runs[0].flowId),
    ).resolves.toBeGreaterThan(100_000)
  })

  it(
    'pauses the group for 3s on the first attempt and 6s on the second without Retry-After',
    async () => {
      const limitedApi = mockApi('/limited', () => tooManyRequests())
      const [run] = await createCustomApiRuns('/limited')

      await enqueueCustomApiRun(run)
      await limitedApi.hits[0]
      const firstPauseMs = await waitForGroupPauseAbove(run.flowId, 0)
      await limitedApi.hits[1]
      const secondPauseMs = await waitForGroupPauseAbove(run.flowId, 3000)

      const [firstHit, secondHit] = limitedApi.times
      expect(firstPauseMs).toBeGreaterThan(2000)
      expect(firstPauseMs).toBeLessThanOrEqual(3000)
      expect(secondHit - firstHit).toBeGreaterThanOrEqual(3000)
      expect(secondPauseMs).toBeLessThanOrEqual(6000)
    },
    // oxlint-disable-next-line landmines-testing/no-flake-masking -- an idle worker re-checks a paused group only every 5s (BullMQ drainDelay)
    15_000,
  )

  it(
    'fails as kind config once attempts run out',
    async () => {
      // A short Retry-After keeps the attempts quick. Its fraction must still pause the group.
      const limitedApi = mockApi('/limited', (requestIndex) =>
        tooManyRequests({
          'retry-after':
            requestIndex === MAXIMUM_JOB_ATTEMPTS - 1 ? '120' : '1.0005',
        }),
      )

      const [run] = await createCustomApiRuns('/limited')
      const jobFailed = makeSignal<Error>()
      worker.on('failed', (_job, error) => {
        jobFailed.resolve(error)
      })

      await enqueueCustomApiRun(run)
      const error = await jobFailed.promise

      expect(error).toBeInstanceOf(UnrecoverableError)
      expect(getStepErrorKind(error.cause)).toBe('config')
      expect(limitedApi.times).toHaveLength(MAXIMUM_JOB_ATTEMPTS)
      // The final 429 still cools down the pipe's next job.
      await expect(
        queue.getGroupRateLimitTtl(run.flowId),
      ).resolves.toBeGreaterThan(110_000)
    },
    // oxlint-disable-next-line landmines-testing/no-flake-masking -- an idle worker re-checks a paused group only every 5s (BullMQ drainDelay)
    MAXIMUM_JOB_ATTEMPTS * 5000 + 5000,
  )

  it(
    'counts 429 pauses and other retries against one attempt budget',
    async () => {
      const limitedApi = mockApi('/limited', (requestIndex) =>
        requestIndex < MAXIMUM_JOB_ATTEMPTS - 1
          ? tooManyRequests({ 'retry-after': '1' })
          : new HttpResponse(null, { status: 504 }),
      )

      const [run] = await createCustomApiRuns('/limited')
      const jobFailed = makeSignal<Error>()
      worker.on('failed', (_job, error) => {
        jobFailed.resolve(error)
      })

      await enqueueCustomApiRun(run)
      const error = await jobFailed.promise

      expect(error).toBeInstanceOf(UnrecoverableError)
      expect(limitedApi.times).toHaveLength(MAXIMUM_JOB_ATTEMPTS)
    },
    // oxlint-disable-next-line landmines-testing/no-flake-masking -- an idle worker re-checks a paused group only every 5s (BullMQ drainDelay)
    MAXIMUM_JOB_ATTEMPTS * 5000 + 5000,
  )
})
