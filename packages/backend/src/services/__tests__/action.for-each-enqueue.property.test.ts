import { UnrecoverableError } from '@taskforcesh/bullmq-pro'
import { fromPartial } from '@total-typescript/shoehorn'
import * as fc from 'fast-check'
import { describe, expect, it, vi } from 'vitest'

import type Step from '@/models/step'

import { resolveNextStep } from '../action'
import type { PreparedActionExecution } from '../action'

const mocks = vi.hoisted(() => ({
  enqueueActionJob:
    vi.fn<(typeof import('@/queues/action'))['enqueueActionJob']>(),
  logError: vi.fn<(typeof import('@/helpers/logger'))['default']['error']>(),
}))

vi.mock('@/queues/action', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/queues/action')>()),
  enqueueActionJob: mocks.enqueueActionJob,
}))

vi.mock('@/helpers/logger', () => ({
  default: { error: mocks.logError },
}))

const FIRST_STEP_IN_LOOP = fromPartial<Step>({
  id: 'step-2',
  appKey: 'postman',
  key: 'sendEmail',
})

/**
 * Starts a for-each whose enqueue fails for each iteration marked true.
 */
const startForEach = async (
  enqueueFailures: boolean[],
): Promise<Step | null> => {
  vi.clearAllMocks()

  mocks.enqueueActionJob.mockImplementation(async ({ jobData }) => {
    const iteration = Number(jobData.metadata?.iteration)

    if (enqueueFailures[iteration - 1]) {
      throw new Error('Redis is unreachable')
    }

    return fromPartial({})
  })

  return await resolveNextStep({
    prepared: fromPartial<PreparedActionExecution>({
      step: { id: 'step-1', getNextStep: async () => FIRST_STEP_IN_LOOP },
      flow: { id: 'flow-1' },
      execution: { id: 'execution-1' },
      $: {
        actionOutput: {
          data: { raw: { iterations: enqueueFailures.length } },
        },
      },
      metadata: {},
      testRun: false,
    }),
    runResult: { nextStep: { command: 'start-for-each', stepId: 'step-1' } },
  })
}

const enqueueFailuresArbitrary = fc.array(fc.boolean(), {
  minLength: 1,
  maxLength: 20,
})

describe('for-each fan-out properties', () => {
  it('fails the for-each step when any iteration is not enqueued', async () => {
    await fc.assert(
      fc.asyncProperty(
        enqueueFailuresArbitrary.filter((failures) => failures.includes(true)),
        async (enqueueFailures) => {
          await expect(startForEach(enqueueFailures)).rejects.toBeInstanceOf(
            UnrecoverableError,
          )
          expect(mocks.enqueueActionJob).toHaveBeenCalledTimes(
            enqueueFailures.length,
          )
        },
      ),
    )
  })

  it('logs a failed enqueue with the execution and no raw error', async () => {
    await fc.assert(
      fc.asyncProperty(
        enqueueFailuresArbitrary.filter((failures) => failures.includes(true)),
        async (enqueueFailures) => {
          await expect(startForEach(enqueueFailures)).rejects.toThrow()

          const failedCount = enqueueFailures.filter(Boolean).length

          expect(mocks.logError).toHaveBeenCalledTimes(1)
          expect(mocks.logError).toHaveBeenCalledWith(
            `Failed to enqueue ${failedCount} for-each jobs`,
            {
              event: 'for-each-enqueue-failed',
              executionId: 'execution-1',
              flowId: 'flow-1',
              iterations: enqueueFailures.length,
              failedCount,
              errorMessages: ['Redis is unreachable'],
            },
          )
        },
      ),
    )
  })

  it('enqueues every iteration and returns no next step', async () => {
    await fc.assert(
      fc.asyncProperty(
        enqueueFailuresArbitrary.filter((failures) => !failures.includes(true)),
        async (enqueueFailures) => {
          await expect(startForEach(enqueueFailures)).resolves.toBeNull()
          expect(mocks.enqueueActionJob).toHaveBeenCalledTimes(
            enqueueFailures.length,
          )
        },
      ),
    )
  })
})
