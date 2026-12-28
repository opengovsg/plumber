import { fromPartial } from '@total-typescript/shoehorn'
import * as fc from 'fast-check'
import { describe, expect, it, vi } from 'vitest'

import ExecutionStep from '@/models/execution-step'
import type Step from '@/models/step'

import processForEachStatus from '../helpers/for-each-status-manager'

type IterationStatus = 'success' | 'partial-success' | 'failure' | null

interface Scenario {
  statuses: IterationStatus[]
  finishingIteration: number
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
}: Scenario): Promise<boolean> => {
  vi.clearAllMocks()

  const slots = [...statuses]

  mocks.patchIterationStatus.mockImplementation(
    async (_, iteration, status) => {
      slots[iteration - 1] = status

      return 1
    },
  )
  // IMPORTANT: reads the statuses when called, after the finishing iteration's own status is saved.
  mocks.getForEachExecutionState.mockImplementation(async () => {
    const hasLastIterationRun = slots.every((status) => status !== null)
    const areAllStepsSuccessful = slots.every(isSuccessful)

    return { hasLastIterationRun, areAllStepsSuccessful }
  })
  mocks.getIterationSteps.mockResolvedValue([
    ExecutionStep.fromJson({ status: 'success', errorDetails: null }),
  ])
  mocks.getLatestFailedStep.mockResolvedValue(undefined)
  mocks.setStatus.mockResolvedValue(ENDED)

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

describe('processForEachStatus properties', () => {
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
})
