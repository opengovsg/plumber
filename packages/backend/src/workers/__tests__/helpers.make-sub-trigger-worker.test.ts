import type { IActionJobData } from '@plumber/types'
import { JobPro, UnrecoverableError } from '@taskforcesh/bullmq-pro'
import type { WorkerPro } from '@taskforcesh/bullmq-pro'
import type { QueryResultRow } from 'pg'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Avoid cyclic imports when loading the formsg app
import apps from '@/apps'
import StepError, { getStepErrorKind } from '@/errors/step'
import { UNPUBLISHED_PIPE_RUN_EVENT } from '@/services/action'
import {
  buildIdleWorkerPro,
  lastWorkerProcessor,
  lastWorkerRejection,
} from '@/test/idle-worker-pro'
import { recordModelQueries } from '@/test/record-queries'
import type { QueryRecording } from '@/test/record-queries'
import { spyOnLogger } from '@/test/spy-on-logger'

import { makeSubTriggerWorker } from '../helpers/make-sub-trigger-worker'

const mocks = vi.hoisted(() => ({
  workerConstructor:
    vi.fn<(typeof import('@taskforcesh/bullmq-pro'))['WorkerPro']>(),
  globalVariable:
    vi.fn<(typeof import('@/helpers/global-variable'))['default']>(),
  recordLateScheduledStart:
    vi.fn<
      (typeof import('@/workers/helpers/record-late-scheduled-start'))['recordLateScheduledStart']
    >(),
}))

vi.mock('@taskforcesh/bullmq-pro', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('@taskforcesh/bullmq-pro')>()

  // IMPORTANT: a class implementation would get the mock's prototype and lose the worker's methods.
  // oxlint-disable-next-line eslint/prefer-arrow-callback -- the source calls the mock with `new`, which an arrow function rejects.
  mocks.workerConstructor.mockImplementation(function buildWorker(...args) {
    return buildIdleWorkerPro(original.WorkerPro, ...args)
  })

  return { ...original, WorkerPro: mocks.workerConstructor }
})

// Wraps the real $ builder, so a test can stop the run when the worker builds $.
vi.mock('@/helpers/global-variable', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/helpers/global-variable')>()

  return { default: mocks.globalVariable.mockImplementation(actual.default) }
})

vi.mock('../helpers/record-late-scheduled-start', () => ({
  recordLateScheduledStart: mocks.recordLateScheduledStart,
}))

const FLOW_ID = 'flow-id'
const STEP_ID = 'step-id'
const EXECUTION_ID = 'execution-id'

const FLOW_ROW = {
  id: FLOW_ID,
  name: 'MRF pipe',
  active: true,
  config: {},
  user_id: 'user-id',
}

const STEP_ROW = {
  id: STEP_ID,
  flow_id: FLOW_ID,
  type: 'action',
  app_key: 'formsg',
  key: 'mrfSubmission',
  position: 2,
  parameters: {},
  config: {},
}

const subTriggerAction = apps.formsg.actions?.find(
  ({ key }) => key === STEP_ROW.key,
)

const spyOnSubTriggerRun = () => {
  if (!subTriggerAction) {
    throw new Error('The formsg app has no mrfSubmission action')
  }

  return vi.spyOn(subTriggerAction, 'run')
}

describe(makeSubTriggerWorker, () => {
  let worker: WorkerPro<IActionJobData>
  let job: JobPro<IActionJobData>
  let modelQueries: QueryRecording
  let flowRow: QueryResultRow

  beforeEach(() => {
    flowRow = FLOW_ROW
    modelQueries = recordModelQueries(({ statement, bindings }) => {
      if (statement.startsWith('select flows.* from flows')) {
        return { rows: bindings.includes(FLOW_ID) ? [flowRow] : [] }
      }

      if (statement.startsWith('select users.* from users')) {
        return {
          rows: bindings.includes('user-id')
            ? [{ id: 'user-id', email: 'u@e.com' }]
            : [],
        }
      }

      if (statement.startsWith('select executions.* from executions')) {
        return {
          rows: bindings.includes(EXECUTION_ID)
            ? [{ id: EXECUTION_ID, flow_id: FLOW_ID, test_run: false }]
            : [],
        }
      }

      if (!statement.startsWith('select steps.* from steps')) {
        return
      }

      if (statement.includes(' steps.id = ')) {
        return { rows: bindings.includes(STEP_ID) ? [STEP_ROW] : [] }
      }

      // The sub-trigger is the pipe's last step, so no step follows it.
      if (bindings.includes(STEP_ROW.position + 1)) {
        return { rows: [] }
      }

      return { rows: bindings.includes(FLOW_ID) ? [STEP_ROW] : [] }
    })

    worker = makeSubTriggerWorker({
      appKey: 'formsg',
      queueName: '{formsg-queue}',
    })

    job = new JobPro<IActionJobData>(
      worker,
      'sub-trigger',
      { flowId: FLOW_ID, executionId: EXECUTION_ID, stepId: STEP_ID },
      {},
      'job-id',
    )
  })

  afterEach(async () => {
    modelQueries.restore()
    await worker.close()
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  it('records late scheduled starts before running the sub-trigger', async () => {
    mocks.globalVariable.mockRejectedValueOnce(new Error('stop here'))

    await expect(
      lastWorkerProcessor(mocks.workerConstructor)(job),
    ).rejects.toThrow('stop here')

    expect(mocks.recordLateScheduledStart).toHaveBeenCalledWith({
      job,
      queueName: '{formsg-queue}',
      rateLimited: false,
    })
    expect(mocks.recordLateScheduledStart).toHaveBeenCalledBefore(
      mocks.globalVariable,
    )
  })

  it('keeps a StepError as the hidden cause when the action fails', async () => {
    const stepError = new StepError({
      name: 'n',
      solution: 's',
      kind: 'third-party',
    })

    spyOnSubTriggerRun().mockRejectedValueOnce(stepError)

    const thrown = await lastWorkerRejection(mocks.workerConstructor, job)

    expect(thrown).toBeInstanceOf(UnrecoverableError)
    expect(thrown.cause).toBe(stepError)
    expect(getStepErrorKind(thrown.cause)).toBe('third-party')
    expect(Object.keys(thrown)).not.toContain('cause')
  })

  it('attaches no cause when the action throws a non-StepError', async () => {
    spyOnSubTriggerRun().mockRejectedValueOnce(new Error('boom'))

    const thrown = await lastWorkerRejection(mocks.workerConstructor, job)

    expect(thrown).toBeInstanceOf(UnrecoverableError)
    expect(thrown.cause).toBeUndefined()
    expect(getStepErrorKind(thrown.cause)).toBe('internal')
  })

  it('runs the action and logs a warning when the pipe is unpublished', async () => {
    flowRow = { ...FLOW_ROW, active: false }
    const logger = spyOnLogger()

    const run = spyOnSubTriggerRun().mockRejectedValueOnce(
      new Error('stop here'),
    )

    await lastWorkerRejection(mocks.workerConstructor, job)

    expect(run).toHaveBeenCalledOnce()
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({
        event: UNPUBLISHED_PIPE_RUN_EVENT,
        flowId: FLOW_ID,
      }),
    )
  })
})
