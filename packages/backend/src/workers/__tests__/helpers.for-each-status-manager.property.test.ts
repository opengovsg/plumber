import { UnrecoverableError } from '@taskforcesh/bullmq-pro'
import { fromPartial } from '@total-typescript/shoehorn'
import * as fc from 'fast-check'
import { afterEach, describe, expect, it, vi } from 'vitest'

import logger from '@/helpers/logger'
import ExecutionStep from '@/models/execution-step'
import type Step from '@/models/step'

import processForEachStatus from '../helpers/for-each-status-manager'

type IterationStatus = 'success' | 'partial-success' | 'failure' | null

interface Scenario {
  statuses: IterationStatus[]
  finishingIteration: number
  // Each error fails one attempt to save the finishing iteration's status.
  saveErrors?: Error[]
  // The database saves the status, then the connection drops before it answers.
  savesBeforeError?: boolean
  // Each error fails one attempt to mark the execution failed.
  failExecutionErrors?: Error[]
  // A failed attempt of another iteration, whose retry then succeeded.
  earlierFailedStep?: ExecutionStep
}

const mocks = vi.hoisted(() => ({
  patchIterationStatus:
    vi.fn<
      (typeof import('@/models/execution-step'))['default']['patchIterationStatus']
    >(),
  getForEachExecutionState:
    vi.fn<
      (typeof import('@/models/execution-step'))['default']['getForEachExecutionState']
    >(),
  getIterationSteps:
    vi.fn<
      (typeof import('@/models/execution-step'))['default']['getIterationSteps']
    >(),
  getLatestFailedStep:
    vi.fn<
      (typeof import('@/models/execution-step'))['default']['getLatestFailedStep']
    >(),
  setStatus:
    vi.fn<(typeof import('@/models/execution'))['default']['setStatus']>(),
  countExecutionEnd:
    vi.fn<(typeof import('@/helpers/execution-end'))['countExecutionEnd']>(),
}))

// Keeps the real model, so tests build real execution steps, and replaces only its database helpers.
vi.mock('@/models/execution-step', async (importOriginal) => {
  const { default: ActualExecutionStep } =
    await importOriginal<typeof import('@/models/execution-step')>()

  return {
    default: class extends ActualExecutionStep {
      static patchIterationStatus = mocks.patchIterationStatus
      static getForEachExecutionState = mocks.getForEachExecutionState
      static getIterationSteps = mocks.getIterationSteps
      static getLatestFailedStep = mocks.getLatestFailedStep
    },
  }
})

vi.mock('@/helpers/execution-end', () => ({
  countExecutionEnd: mocks.countExecutionEnd,
}))

vi.mock('@/models/execution', () => ({
  default: {
    setStatus: mocks.setStatus,
  },
}))

vi.mock('@/helpers/logger', () => ({
  default: {
    error: vi.fn<(typeof import('@/helpers/logger'))['default']['error']>(),
    warn: vi.fn<(typeof import('@/helpers/logger'))['default']['warn']>(),
  },
}))

const EXECUTION_ID = 'execution-123'

const ENDED = { id: EXECUTION_ID, testRun: false }

const LAST_STEP_IN_LOOP = fromPartial<Step>({
  id: 'step-2',
  appKey: 'postman',
  key: 'sendEmail',
})

const isSuccessful = (status: IterationStatus): boolean =>
  status === 'success' || status === 'partial-success'

const scenarioArbitrary: fc.Arbitrary<Scenario> = fc
  .array(
    fc.constantFrom<IterationStatus>(
      null,
      'success',
      'partial-success',
      'failure',
    ),
    { minLength: 2, maxLength: 12 },
  )
  .chain((statuses) =>
    fc.record({
      statuses: fc.constant(statuses),
      finishingIteration: fc.integer({ min: 1, max: statuses.length }),
    }),
  )

const otherStatuses = ({
  statuses,
  finishingIteration,
}: Scenario): IterationStatus[] =>
  statuses.filter((_, index) => index !== finishingIteration - 1)

/**
 * Finishes one iteration against an in-memory copy of the for-each step's iteration statuses.
 */
const finishIteration = async ({
  statuses,
  finishingIteration,
  saveErrors = [],
  savesBeforeError = false,
  failExecutionErrors = [],
  earlierFailedStep,
}: Scenario): Promise<boolean> => {
  vi.clearAllMocks()

  const slots = [...statuses]
  const pendingSaveErrors = [...saveErrors]
  const pendingFailExecutionErrors = [...failExecutionErrors]

  mocks.patchIterationStatus.mockImplementation(
    async (_, iteration, status) => {
      const saveError = pendingSaveErrors.shift()

      if (!saveError || savesBeforeError) {
        slots[iteration - 1] = status
      }

      if (saveError) {
        throw saveError
      }

      return 1
    },
  )
  // IMPORTANT: reads the statuses when called, after the finishing iteration's own status is saved.
  mocks.getForEachExecutionState.mockImplementation(async (_, iteration) => {
    const isIterationStatusSaved = slots[iteration - 1] !== null
    const hasLastIterationRun = slots.every((status) => status !== null)
    const areAllStepsSuccessful = slots.every(isSuccessful)

    return {
      isIterationStatusSaved,
      hasLastIterationRun,
      areAllStepsSuccessful,
    }
  })
  mocks.getIterationSteps.mockResolvedValue([
    ExecutionStep.fromJson({ status: 'success', errorDetails: null }),
  ])
  mocks.getLatestFailedStep.mockResolvedValue(earlierFailedStep)
  mocks.setStatus.mockImplementation(async () => {
    const failExecutionError = pendingFailExecutionErrors.shift()

    if (failExecutionError) {
      throw failExecutionError
    }

    return ENDED
  })

  return await processForEachStatus({
    executionId: EXECUTION_ID,
    currStep: LAST_STEP_IN_LOOP,
    nextStepMetadata: {
      iteration: finishingIteration,
      isLastStep: true,
      ...(finishingIteration === statuses.length && { isLastIteration: true }),
    },
  })
}

const TRANSIENT_DB_ERROR = Object.assign(new Error('socket hang up'), {
  code: 'ECONNRESET',
})

const RECOVERED_CONFIG_FAILURE = ExecutionStep.fromJson({
  status: 'failure',
  errorDetails: { name: 'n', solution: 's', kind: 'config' },
})

const withNoStatusYet = (scenario: Scenario): Scenario => ({
  ...scenario,
  statuses: scenario.statuses.map((status, index) =>
    index === scenario.finishingIteration - 1 ? null : status,
  ),
})

describe('processForEachStatus properties', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('never ends the execution while another iteration has no status', async () => {
    await fc.assert(
      fc.asyncProperty(
        scenarioArbitrary.filter((scenario) =>
          otherStatuses(scenario).includes(null),
        ),
        async (scenario) => {
          const shouldSetSuccess = await finishIteration(scenario)

          expect(shouldSetSuccess).toBe(false)
          expect(mocks.setStatus).not.toHaveBeenCalled()
          expect(mocks.countExecutionEnd).not.toHaveBeenCalled()
        },
      ),
    )
  })

  it('fails the execution once every iteration has a status and one failed', async () => {
    await fc.assert(
      fc.asyncProperty(
        scenarioArbitrary.filter((scenario) => {
          const others = otherStatuses(scenario)

          return !others.includes(null) && others.includes('failure')
        }),
        async (scenario) => {
          const shouldSetSuccess = await finishIteration(scenario)

          expect(shouldSetSuccess).toBe(false)
          expect(mocks.setStatus).toHaveBeenCalledExactlyOnceWith(
            EXECUTION_ID,
            'failure',
          )
        },
      ),
    )
  })

  it('lets the action worker set success once every iteration succeeded', async () => {
    await fc.assert(
      fc.asyncProperty(
        scenarioArbitrary.filter((scenario) =>
          otherStatuses(scenario).every(isSuccessful),
        ),
        async (scenario) => {
          const shouldSetSuccess = await finishIteration(scenario)

          expect(shouldSetSuccess).toBe(true)
          expect(mocks.setStatus).not.toHaveBeenCalled()
        },
      ),
    )
  })

  it('fails the execution when the finishing iteration loses its status', async () => {
    await fc.assert(
      fc.asyncProperty(scenarioArbitrary, async (scenario) => {
        const shouldSetSuccess = await finishIteration({
          ...withNoStatusYet(scenario),
          saveErrors: [new Error('Database error')],
          earlierFailedStep: RECOVERED_CONFIG_FAILURE,
        })

        expect(shouldSetSuccess).toBe(false)
        expect(mocks.setStatus).toHaveBeenCalledExactlyOnceWith(
          EXECUTION_ID,
          'failure',
        )
        expect(mocks.countExecutionEnd).toHaveBeenCalledExactlyOnceWith(
          ENDED,
          'internal',
        )
      }),
    )
  })

  it('saves the status again after a transient database error', async () => {
    vi.useFakeTimers()

    await fc.assert(
      fc.asyncProperty(
        scenarioArbitrary.filter((scenario) =>
          otherStatuses(scenario).every(isSuccessful),
        ),
        async (scenario) => {
          const finishing = finishIteration({
            ...withNoStatusYet(scenario),
            saveErrors: [TRANSIENT_DB_ERROR],
          })

          await vi.runAllTimersAsync()

          await expect(finishing).resolves.toBe(true)
          expect(mocks.patchIterationStatus).toHaveBeenCalledTimes(2)
          expect(mocks.setStatus).not.toHaveBeenCalled()
        },
      ),
    )
  })

  it('keeps waiting when the status is saved but the save reports an error', async () => {
    await fc.assert(
      fc.asyncProperty(
        scenarioArbitrary.filter((scenario) =>
          otherStatuses(scenario).includes(null),
        ),
        async (scenario) => {
          const shouldSetSuccess = await finishIteration({
            ...withNoStatusYet(scenario),
            saveErrors: [new Error('Connection lost')],
            savesBeforeError: true,
          })

          expect(shouldSetSuccess).toBe(false)
          expect(mocks.setStatus).not.toHaveBeenCalled()
          expect(mocks.countExecutionEnd).not.toHaveBeenCalled()
        },
      ),
    )
  })

  it('marks the execution failed again after a transient database error', async () => {
    vi.useFakeTimers()

    await fc.assert(
      fc.asyncProperty(scenarioArbitrary, async (scenario) => {
        const finishing = finishIteration({
          ...withNoStatusYet(scenario),
          saveErrors: [new Error('Database error')],
          failExecutionErrors: [TRANSIENT_DB_ERROR],
        })

        await vi.runAllTimersAsync()

        await expect(finishing).resolves.toBe(false)
        expect(mocks.setStatus).toHaveBeenCalledTimes(2)
        expect(mocks.countExecutionEnd).toHaveBeenCalledExactlyOnceWith(
          ENDED,
          'internal',
        )
      }),
    )
  })

  it('stops the job from running again when the execution cannot be marked failed', async () => {
    await fc.assert(
      fc.asyncProperty(scenarioArbitrary, async (scenario) => {
        const finishing = finishIteration({
          ...withNoStatusYet(scenario),
          saveErrors: [new Error('Database error')],
          failExecutionErrors: [new Error('Database error')],
        })

        await expect(finishing).rejects.toBeInstanceOf(UnrecoverableError)
        expect(mocks.countExecutionEnd).not.toHaveBeenCalled()
        expect(logger.error).toHaveBeenCalledWith(
          'Failed to mark a for-each execution failed',
          expect.objectContaining({
            event: 'for-each-execution-status-write-failed',
          }),
        )
      }),
    )
  })
})
