import { UnrecoverableError } from '@taskforcesh/bullmq-pro'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import StepError, { getStepErrorKind } from '@/errors/step'
import { UNPUBLISHED_PIPE_RUN_EVENT } from '@/services/action'
import { spyOnLogger } from '@/test/spy-on-logger'

import { makeSubTriggerWorker } from '../helpers/make-sub-trigger-worker'

const mocks = vi.hoisted(() => ({
  workerConstructor: vi.fn(
    class {
      on = vi.fn()
      close = vi.fn()
    },
  ),
  tracerWrap: vi.fn<(typeof import('@/helpers/tracer'))['default']['wrap']>(
    (_name: string, processor: unknown) => processor,
  ),
  actionRun: vi.fn(),
  globalVariable: vi.fn(async () => ({ actionOutput: {} })),
  recordLateScheduledStart: vi.fn(),
  flow: { id: 'flow-id', active: true },
}))

vi.mock(import('@taskforcesh/bullmq-pro'), async (importActual) => ({
  ...(await importActual<typeof import('@taskforcesh/bullmq-pro')>()),
  WorkerPro: mocks.workerConstructor,
}))

vi.mock(import('@/config/redis'), async (importActual) => ({
  ...(await importActual<typeof import('@/config/redis')>()),
  createRedisClient: vi.fn(() => 'mock redis client'),
}))

vi.mock(import('@/helpers/tracer'), () => ({
  default: {
    wrap: mocks.tracerWrap,
    scope: () => ({ active: (): null => null }),
  },
}))

vi.mock(import('@/helpers/global-variable'), () => ({
  default: mocks.globalVariable,
}))

vi.mock(import('@/models/step'), () => {
  const step = {
    id: 'step-id',
    getApp: vi.fn<() => Promise<{ key: string }>>(async () => ({
      key: 'formsg',
    })),
    $relatedQuery: vi.fn(),
    getActionCommand: vi.fn(async () => ({ run: mocks.actionRun })),
  }

  return {
    default: {
      query: () => ({
        findById: () => ({ throwIfNotFound: async () => step }),
      }),
    },
  }
})

vi.mock(import('@/models/flow'), () => {
  const flowQuery = {
    findById: () => flowQuery,
    withGraphJoined: () => flowQuery,
    withGraphFetched: () => flowQuery,
    throwIfNotFound: async () => mocks.flow,
  }

  return { default: { query: () => flowQuery } }
})

vi.mock(import('@/models/execution'), () => ({
  default: {
    query: () => ({
      findById: () => ({
        throwIfNotFound: async () => ({ id: 'execution-id' }),
      }),
    }),
  },
}))

vi.mock(import('@/models/execution-step'), () => ({ default: {} }))

vi.mock(import('@/queues/action'), () => ({
  enqueueActionJob:
    vi.fn<(typeof import('@/queues/action'))['enqueueActionJob']>(),
}))

vi.mock(import('../helpers/worker-event-handlers'), () => ({
  registerWorkerEventHandlers:
    vi.fn<
      (typeof import('../helpers/worker-event-handlers'))['registerWorkerEventHandlers']
    >(),
}))

vi.mock(import('../helpers/record-late-scheduled-start'), () => ({
  recordLateScheduledStart: mocks.recordLateScheduledStart,
}))

type Processor = (job: unknown) => Promise<unknown>

describe(makeSubTriggerWorker, () => {
  let processor: Processor

  beforeEach(() => {
    makeSubTriggerWorker({ appKey: 'formsg', queueName: '{formsg-queue}' })
    processor = (
      mocks.workerConstructor.mock.calls[0] as unknown[]
    )[1] as Processor
  })

  afterEach(() => {
    vi.clearAllMocks()
    vi.restoreAllMocks()
    mocks.flow.active = true
  })

  const job = {
    id: 'job-id',
    data: { flowId: 'flow-id', executionId: 'execution-id', stepId: 'step-id' },
    opts: {},
  }

  it('records late scheduled starts before running the sub-trigger', async () => {
    mocks.globalVariable.mockRejectedValueOnce(new Error('stop here'))

    await expect(processor(job)).rejects.toThrow('stop here')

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

    mocks.actionRun.mockRejectedValueOnce(stepError)

    const thrown = (await processor(job).catch((error) => error)) as Error

    expect(thrown).toBeInstanceOf(UnrecoverableError)
    expect(thrown.cause).toBe(stepError)
    expect(getStepErrorKind(thrown.cause)).toBe('third-party')
    expect(Object.keys(thrown)).not.toContain('cause')
  })

  it('attaches no cause when the action throws a non-StepError', async () => {
    mocks.actionRun.mockRejectedValueOnce(new Error('boom'))

    const thrown = (await processor(job).catch((error) => error)) as Error

    expect(thrown).toBeInstanceOf(UnrecoverableError)
    expect(thrown.cause).toBeUndefined()
    expect(getStepErrorKind(thrown.cause)).toBe('internal')
  })

  it('runs the action and logs a warning when the pipe is unpublished', async () => {
    mocks.flow.active = false
    const logger = spyOnLogger()
    mocks.actionRun.mockRejectedValueOnce(new Error('stop here'))

    await processor(job).catch(() => undefined)

    expect(mocks.actionRun).toHaveBeenCalledOnce()
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({
        event: UNPUBLISHED_PIPE_RUN_EVENT,
        flowId: 'flow-id',
      }),
    )
  })
})
