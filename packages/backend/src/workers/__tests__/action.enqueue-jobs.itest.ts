import type { IActionJobData } from '@plumber/types'
import { UnrecoverableError } from '@taskforcesh/bullmq-pro'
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

import { DEFAULT_JOB_OPTIONS } from '@/helpers/default-job-configuration'
import Execution from '@/models/execution'
import ExecutionStep from '@/models/execution-step'
import Flow from '@/models/flow'
import type Step from '@/models/step'
import User from '@/models/user'
import {
  actionQueuesByName,
  appActionQueues,
  enqueueActionJob,
  mainActionQueue,
} from '@/queues/action'
import type { processAction } from '@/services/action'
import { appActionWorkers, mainActionWorker } from '@/workers/action'

import { backupWorker, flushQueue, restoreWorker } from './test-helpers'
import type { WorkerState } from './test-helpers'

// Running the action is the network boundary, so the worker gets a typed processAction result instead.
const mocks = vi.hoisted(() => ({
  processAction: vi.fn<(typeof import('@/services/action'))['processAction']>(),
}))

vi.mock(import('@/services/action'), () => ({
  processAction: mocks.processAction,
}))

type ProcessActionResult = Awaited<ReturnType<typeof processAction>>

let actionStep: Step
let tilesStep: Step
let execution: Execution
let jobData: IActionJobData

const processActionResult = (): ProcessActionResult => ({
  flowId: actionStep.flowId,
  stepId: actionStep.id,
  executionId: execution.id,
  executionStep: ExecutionStep.fromJson(
    {
      executionId: execution.id,
      stepId: actionStep.id,
      status: 'success',
      dataOut: {},
    },
    { skipValidation: true },
  ),
  computedParameters: {},
  nextStep: tilesStep,
  nextStepMetadata: {},
  executionError: null,
})

describe('Action worker job enqueueing', () => {
  let originalWorkerState: WorkerState | null = null

  beforeAll(async () => {
    originalWorkerState = await backupWorker(mainActionWorker)
    // Keeps the enqueued tiles job in its queue so the test can read it.
    await appActionWorkers.tiles.pause()
    await mainActionWorker.waitUntilReady()
  })

  beforeEach(async () => {
    mocks.processAction.mockReset()

    const user = await User.query()
      .findOne({ email: 'tester@open.gov.sg' })
      .throwIfNotFound()

    // Tiles has its own action queue, so the test can tell it apart from the main queue.
    const flow = await Flow.query().insertGraphAndFetch({
      userId: user.id,
      name: 'action enqueue flow',
      steps: [
        {
          appKey: 'webhook',
          key: 'catchRawWebhook',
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
        {
          appKey: 'tiles',
          key: 'createTileRow',
          type: 'action',
          position: 3,
          status: 'completed',
        },
      ],
    })

    ;[, actionStep, tilesStep] = flow.steps

    execution = await Execution.query().insertAndFetch({
      flowId: flow.id,
      testRun: false,
    })

    jobData = {
      flowId: flow.id,
      executionId: execution.id,
      stepId: actionStep.id,
    }
  })

  afterEach(async () => {
    await flushQueue(mainActionQueue, mainActionWorker)
    await appActionQueues.tiles.obliterate()

    // Tests tend to clobber workers (e.g adding listeners), so restore
    // original state after each test
    await restoreWorker(mainActionWorker, originalWorkerState!)

    vi.restoreAllMocks()
  })

  // Close workers and queues so they don't linger in the shared test process
  // and steal jobs from later itest files on the same Redis queue.
  afterAll(async () => {
    await Promise.all(
      [mainActionWorker, ...Object.values(appActionWorkers)].map((w) =>
        w.close(),
      ),
    )
    await Promise.all(Object.values(actionQueuesByName).map((q) => q.close()))
  })

  it('enqueues the next step to the correct app queue', async () => {
    mocks.processAction.mockResolvedValueOnce(processActionResult())

    const jobProcessed = new Promise<void>((resolve) => {
      mainActionWorker.once('completed', () => {
        resolve()
      })
    })

    await enqueueActionJob({
      appKey: null,
      actionKey: null,
      jobName: 'test-job',
      jobData,
      jobOptions: DEFAULT_JOB_OPTIONS,
    })
    await jobProcessed

    const tilesJobs = await appActionQueues.tiles.getJobs()

    expect(tilesJobs.map((job) => job.data)).toStrictEqual([
      {
        flowId: jobData.flowId,
        executionId: execution.id,
        stepId: tilesStep.id,
        metadata: {},
      },
    ])
  })

  it('throws an unrecoverable error if job enqueue failed', async () => {
    mocks.processAction.mockResolvedValueOnce(processActionResult())

    // oxlint-disable-next-line landmines-testing/no-test-doubles -- simulates Redis rejecting the enqueue
    const addTilesJob = vi
      .spyOn(appActionQueues.tiles, 'add')
      .mockRejectedValueOnce(new Error('test-error'))

    const jobProcessed = new Promise<void>((resolve) => {
      mainActionWorker.once('failed', (_job, err) => {
        if (err instanceof UnrecoverableError && err.message === 'test-error') {
          resolve()
        }
      })
    })

    await enqueueActionJob({
      appKey: null,
      actionKey: null,
      jobName: 'test-job',
      jobData,
      jobOptions: DEFAULT_JOB_OPTIONS,
    })
    await jobProcessed

    expect(addTilesJob).toHaveBeenCalledWith(
      `${execution.id}-${tilesStep.id}`,
      expect.objectContaining({ stepId: tilesStep.id }),
      expect.any(Object),
    )
  })
})
