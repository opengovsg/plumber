/**
 * Business-critical rules for Toolbox:
 * 1. "A FALSE If (V2) skips exactly its block. It skips the steps after the If
 *    up to and including its endStep. It stops at an MRF rejection branch
 *    edge instead of jumping into the next branch."
 * 2. "Publishing rejects an empty If block and any bad end marker (dangling,
 *    or before its If)."
 * 6. "A Repeat for each item step runs at most 500 items. A nested or
 *    duplicate repeat step fails without fanning out."
 * 7. "Any item that fails for good fails the execution. Partial success counts
 *    as success. A successful retry restores success once every item has
 *    succeeded."
 * 8. "A FALSE Only continue if outside any block ends the execution as
 *    success. Inside a block, it skips past the block."
 *
 * The developer specified these rules. A failing test here means the
 * implementation regressed. Confirm with the user before loosening or
 * deleting an assertion.
 *
 * Rules 3, 4 and 5 and the unit tests for rules 1, 2, 6 and 8 live in
 * `business-rules.critical.test.ts`.
 *
 * Rule 8 in an approval pipe is pinned by FormSG gating rule B in
 * `apps/formsg/__tests__/actions/mrf-submission.critical.itest.ts`.
 * `models/__tests__/execution.critical.itest.ts` also pins rule 7's retry.
 * Template block layout is pinned by
 * `helpers/__tests__/template-topology.critical.itest.ts` and
 * `template-step-config.critical.test.ts`.
 */
import { randomUUID } from 'node:crypto'

import type {
  IActionJobData,
  IGlobalVariable,
  IJSONObject,
  IStepConfig,
} from '@plumber/types'
import { UnrecoverableError } from '@taskforcesh/bullmq-pro'
import type { JobPro, WorkerPro } from '@taskforcesh/bullmq-pro'
import { fromPartial } from '@total-typescript/shoehorn'
import fc from 'fast-check'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  TOOLBOX_ACTIONS,
  TOOLBOX_APP_KEY,
} from '@/apps/toolbox/common/constants'
import StepError from '@/errors/step'
import { generateMockContext } from '@/graphql/__tests__/mutations/tiles/table.mock'
import updateFlowStatus from '@/graphql/mutations/update-flow-status'
import { MAXIMUM_JOB_ATTEMPTS } from '@/helpers/default-job-configuration'
import * as errorEmailModule from '@/helpers/generate-error-email'
import Execution from '@/models/execution'
import ExecutionStep from '@/models/execution-step'
import Flow from '@/models/flow'
import Step from '@/models/step'
import User from '@/models/user'
import * as actionQueueModule from '@/queues/action'
import { processAction } from '@/services/action'
import { spyOnLogger } from '@/test/spy-on-logger'
import type Context from '@/types/express/context'
import { advanceAfterStep } from '@/workers/helpers/advance-after-step'
import { handleFailedJob } from '@/workers/helpers/handle-failed-job'

import { getStepIdToSkipTo } from '../common/get-step-id-to-skip-to'

const rejectionBranchOf = (mrfStepId: string): IStepConfig => ({
  approval: { branch: 'reject', stepId: mrfStepId },
})

const FALSE_CONDITION = {
  conditions: [
    { rows: [{ field: 'a', is: 'is', condition: 'equals', text: 'b' }] },
  ],
}

interface SeedStep {
  appKey: string
  key: string
  config?: IStepConfig
  parameters?: IJSONObject
}

const TRIGGER: SeedStep = { appKey: 'webhook', key: 'catchRawWebhook' }
const EMAIL: SeedStep = { appKey: 'postman', key: 'sendTransactionalEmail' }

const IF_THEN_STEP: SeedStep = {
  appKey: TOOLBOX_APP_KEY,
  key: TOOLBOX_ACTIONS.IF_THEN,
}

const insertFlow = async (seedSteps: SeedStep[]): Promise<Step[]> => {
  const context = await generateMockContext()
  const flowId = randomUUID()

  await Flow.query().insert({
    id: flowId,
    name: 'Toolbox pipe',
    userId: context.currentUser.id,
  })

  const steps: Step[] = []

  for (const [index, seedStep] of seedSteps.entries()) {
    steps.push(
      await Step.query().insertAndFetch({
        flowId,
        appKey: seedStep.appKey,
        key: seedStep.key,
        type: index === 0 ? 'trigger' : 'action',
        position: index + 1,
        status: 'completed',
        parameters: seedStep.parameters ?? {},
        config: seedStep.config ?? {},
      }),
    )
  }

  return steps
}

const pinEndStep = async (ifThenStep: Step, endStep: Step): Promise<void> => {
  await ifThenStep
    .$query()
    .patch({ config: { ...ifThenStep.config, endStepId: endStep.id } })
}

const skipFrom = async (ifThenStep: Step): Promise<string | null> =>
  await getStepIdToSkipTo(
    fromPartial<IGlobalVariable>({
      flow: { id: ifThenStep.flowId },
      step: {
        id: ifThenStep.id,
        appKey: ifThenStep.appKey,
        key: ifThenStep.key,
        position: ifThenStep.position,
        parameters: {},
      },
    }),
  )

// Rule 1
describe('a FALSE If (V2) block', () => {
  it('skips exactly the steps up to and including its endStep', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 3 }),
        fc.integer({ min: 0, max: 2 }),
        async (blockSize, stepsAfter) => {
          const steps = await insertFlow([
            TRIGGER,
            IF_THEN_STEP,
            ...Array.from({ length: blockSize + stepsAfter }, () => EMAIL),
          ])

          const [, ifThenStep] = steps
          const endStep = steps[1 + blockSize]
          await pinEndStep(ifThenStep, endStep)

          expect(await skipFrom(ifThenStep)).toStrictEqual(
            steps[2 + blockSize]?.id ?? null,
          )
        },
      ),
      { numRuns: 10 },
    )
  })

  it('stops at the edge of its MRF rejection branch', async () => {
    const steps = await insertFlow([
      TRIGGER,
      { appKey: 'formsg', key: 'mrfSubmission' },
      IF_THEN_STEP,
      EMAIL,
      EMAIL,
    ])

    const [, mrfStep, ifThenStep, endStep] = steps
    const rejection = rejectionBranchOf(mrfStep.id)
    await endStep.$query().patch({ config: rejection })
    await ifThenStep
      .$query()
      .patch({ config: { ...rejection, endStepId: endStep.id } })

    expect(await skipFrom(ifThenStep)).toBeNull()
  })

  describe('run by the action worker', () => {
    const FALSE_IF_THEN: SeedStep = {
      ...IF_THEN_STEP,
      parameters: FALSE_CONDITION,
    }

    let enqueueSpy: ReturnType<typeof vi.spyOn>

    beforeEach(() => {
      // oxlint-disable-next-line landmines-testing/no-test-doubles -- records the enqueued step without leaving a job in Redis
      enqueueSpy = vi
        .spyOn(actionQueueModule, 'enqueueActionJob')
        .mockResolvedValue(fromPartial({}))
    })

    afterEach(() => {
      vi.restoreAllMocks()
    })

    const runIfThen = async (ifThenStep: Step) => {
      const execution = await Execution.query().insertAndFetch({
        flowId: ifThenStep.flowId,
        testRun: false,
      })

      const processResult = await processAction({
        flowId: ifThenStep.flowId,
        executionId: execution.id,
        stepId: ifThenStep.id,
      })

      await advanceAfterStep({
        processResult,
        currStep: ifThenStep,
        context: fromPartial({}),
      })

      return processResult
    }

    it('succeeds with a false output and enqueues the step after its endStep', async () => {
      const steps = await insertFlow([
        TRIGGER,
        FALSE_IF_THEN,
        EMAIL,
        EMAIL,
        EMAIL,
      ])

      const [, ifThenStep, , endStep, afterBlock] = steps
      await pinEndStep(ifThenStep, endStep)

      const { executionStep, nextStep } = await runIfThen(ifThenStep)

      expect(executionStep.status).toStrictEqual('success')
      expect(executionStep.dataOut).toStrictEqual({ isConditionMet: false })
      expect(nextStep?.id).toStrictEqual(afterBlock.id)
      expect(enqueueSpy).toHaveBeenCalledOnce()
      expect(enqueueSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          jobData: expect.objectContaining({ stepId: afterBlock.id }),
        }),
      )
    })

    it('enqueues nothing when its block ends at an MRF rejection branch edge', async () => {
      const steps = await insertFlow([
        TRIGGER,
        { appKey: 'formsg', key: 'mrfSubmission' },
        FALSE_IF_THEN,
        EMAIL,
        EMAIL,
      ])

      const [, mrfStep, ifThenStep, endStep] = steps
      const rejection = rejectionBranchOf(mrfStep.id)
      await endStep.$query().patch({ config: rejection })
      await ifThenStep
        .$query()
        .patch({ config: { ...rejection, endStepId: endStep.id } })

      const { executionStep, nextStep } = await runIfThen(ifThenStep)

      expect(executionStep.status).toStrictEqual('success')
      expect(nextStep).toBeNull()
      expect(enqueueSpy).not.toHaveBeenCalled()
    })
  })
})

// Rule 2
describe('publishing an If block', () => {
  let context: Context
  let owner: User
  let flowId: string

  type PublishStepSpec = Pick<SeedStep, 'appKey' | 'key'> & {
    type?: 'trigger' | 'action'
  }

  const SCHEDULER_TRIGGER: PublishStepSpec = {
    appKey: 'scheduler',
    key: 'everyHour',
    type: 'trigger',
  }

  const HTTP_ACTION: PublishStepSpec = {
    appKey: 'custom-api',
    key: 'httpRequest',
  }

  const IF_THEN: PublishStepSpec = IF_THEN_STEP

  const seedFlow = async (specs: PublishStepSpec[]): Promise<Step[]> => {
    const steps = await Step.query().insertAndFetch(
      specs.map((spec, index) => ({
        flowId,
        appKey: spec.appKey,
        key: spec.key,
        type: spec.type ?? 'action',
        position: index + 1,
        status: 'completed' as const,
        parameters: {},
        config: {},
      })),
    )

    return steps as unknown as Step[]
  }

  const setStatus = async (active: boolean) => {
    const flow = await Flow.query().findById(flowId).throwIfNotFound()

    return updateFlowStatus(
      {},
      {
        input: {
          id: flowId,
          active,
          updatedAt: String(new Date(flow.updatedAt).getTime()),
        },
      },
      { ...context, currentUser: owner },
    )
  }

  beforeEach(async () => {
    context = await generateMockContext()
    owner = context.currentUser

    flowId = randomUUID()
    await Flow.query().insert({
      id: flowId,
      name: 'Test Flow',
      userId: owner.id,
      active: false,
    })
  })

  it('throws when publishing a flow with an empty (self-referencing) if-then block', async () => {
    const [, block] = await seedFlow([SCHEDULER_TRIGGER, IF_THEN, HTTP_ACTION])
    await block.$query().patch({ config: { endStepId: block.id } })

    await expect(setStatus(true)).rejects.toThrow('If-then block has no steps')
  })
  it('throws when publishing a flow with a dangling if-then marker', async () => {
    const [, block] = await seedFlow([SCHEDULER_TRIGGER, IF_THEN, HTTP_ACTION])
    await block.$query().patch({ config: { endStepId: randomUUID() } })

    await expect(setStatus(true)).rejects.toThrow(
      'If-then block is misconfigured',
    )
  })
  it('publishes a flow with a valid non-empty if-then block', async () => {
    const [, block, child] = await seedFlow([
      SCHEDULER_TRIGGER,
      IF_THEN,
      HTTP_ACTION,
    ])

    await block.$query().patch({ config: { endStepId: child.id } })

    await expect(setStatus(true)).resolves.not.toThrow()
  })
})

const ITERATIONS = 3

type StepSpec = { isForEach: boolean; config?: IStepConfig }

const FOR_EACH: StepSpec = { isForEach: true }
const ACTION: StepSpec = { isForEach: false }

const run = vi.fn<($: IGlobalVariable) => Promise<unknown>>()
const enqueueActionJob = vi.fn<typeof actionQueueModule.enqueueActionJob>()

const createFlow = async (
  actions: StepSpec[],
  { active }: { active: boolean },
): Promise<{ flow: Flow; actionSteps: Step[] }> => {
  const user = await User.query().findOne({ email: 'tester@open.gov.sg' })

  const flow = await Flow.query().insertGraphAndFetch({
    userId: user!.id,
    name: 'for-each-guard-flow',
    steps: [
      {
        appKey: 'mock-app',
        key: 'mock-trigger',
        type: 'trigger',
        position: 1,
        status: 'completed',
      },
      ...actions.map((spec, index) => ({
        appKey: spec.isForEach ? TOOLBOX_APP_KEY : 'mock-app',
        key: spec.isForEach ? TOOLBOX_ACTIONS.FOR_EACH : 'mock-action',
        type: 'action' as const,
        position: index + 2,
        status: 'completed' as const,
        config: spec.config ?? {},
      })),
    ],
  })

  if (active) {
    await flow.$query().patch({ active: true })
  }

  const actionSteps = [...flow.steps]
    .sort((a, b) => a.position - b.position)
    .slice(1)

  return { flow, actionSteps }
}

const processStep = async ({
  flow,
  step,
  testRun = false,
  iteration,
}: {
  flow: Flow
  step: Step
  testRun?: boolean
  iteration?: number
}) => {
  const execution = await Execution.query().insertAndFetch({
    flowId: flow.id,
    testRun,
  })

  return processAction({
    flowId: flow.id,
    executionId: execution.id,
    stepId: step.id,
    testRun,
    ...(iteration !== undefined && { metadata: { iteration } }),
  })
}

// Rule 6
describe('processAction run-time guards', () => {
  beforeEach(() => {
    spyOnLogger()
    // oxlint-disable-next-line landmines-testing/no-test-doubles -- counts fan-out jobs without running them
    vi.spyOn(actionQueueModule, 'enqueueActionJob').mockImplementation(
      enqueueActionJob as never,
    )
    // oxlint-disable-next-line landmines-testing/no-test-doubles -- a mock app keeps the guard tests independent of any real action
    vi.spyOn(Step.prototype, 'getApp').mockReturnValue({
      key: 'mock-app',
      apiBaseUrl: null,
      beforeRequest: [],
      requestErrorHandler: null,
    } as never)
    // Every step behaves like a for-each that fans out, so a missed guard enqueues jobs.
    // oxlint-disable-next-line landmines-testing/no-test-doubles -- see above
    run.mockImplementation(async ($: IGlobalVariable) => {
      $.setActionItem({ raw: { iterations: ITERATIONS } })

      return { nextStep: { command: 'start-for-each', stepId: $.step.id } }
    })
    // oxlint-disable-next-line landmines-testing/no-test-doubles -- runs the fan-out stub above instead of a real action
    vi.spyOn(Step.prototype, 'getActionCommand').mockReturnValue({
      run,
      preprocessVariable: undefined,
    } as never)
  })

  afterEach(() => {
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  describe('for-each fan-out', () => {
    it('fans out a single for-each in a published pipe', async () => {
      const { flow, actionSteps } = await createFlow([FOR_EACH, ACTION], {
        active: true,
      })

      const result = await processStep({ flow, step: actionSteps[0] })

      expect(result.executionStep.status).toBe('success')
      expect(enqueueActionJob).toHaveBeenCalledTimes(ITERATIONS)
    })

    it('fails a for-each step that runs inside an iteration without fanning out', async () => {
      const { flow, actionSteps } = await createFlow([FOR_EACH, ACTION], {
        active: true,
      })

      const result = await processStep({
        flow,
        step: actionSteps[0],
        iteration: 1,
      })

      expect(run).not.toHaveBeenCalled()
      expect(result.executionStep.status).toBe('failure')
      expect(result.executionStep.errorDetails).toMatchObject({
        kind: 'config',
      })
      expect(enqueueActionJob).not.toHaveBeenCalled()
    })

    it('fails a for-each step in a branch with two for-each steps without fanning out', async () => {
      const { flow, actionSteps } = await createFlow(
        [FOR_EACH, FOR_EACH, ACTION],
        { active: true },
      )

      const result = await processStep({ flow, step: actionSteps[0] })

      expect(run).not.toHaveBeenCalled()
      expect(result.executionStep.status).toBe('failure')
      expect(result.executionStep.errorDetails).toMatchObject({
        kind: 'config',
      })
      expect(enqueueActionJob).not.toHaveBeenCalled()
    })

    it('fails a for-each step in an unpublished pipe with two for-each steps without fanning out', async () => {
      const { flow, actionSteps } = await createFlow(
        [FOR_EACH, FOR_EACH, ACTION],
        { active: false },
      )

      const result = await processStep({ flow, step: actionSteps[0] })

      expect(run).not.toHaveBeenCalled()
      expect(result.executionStep.status).toBe('failure')
      expect(enqueueActionJob).not.toHaveBeenCalled()
    })

    it('fans out a for-each when the other for-each sits in a different approval branch', async () => {
      const { flow, actionSteps } = await createFlow(
        [
          FOR_EACH,
          ACTION,
          {
            isForEach: true,
            config: { approval: { branch: 'reject', stepId: 'mrf-step-id' } },
          },
        ],
        { active: true },
      )

      const result = await processStep({ flow, step: actionSteps[0] })

      expect(result.executionStep.status).toBe('success')
      expect(enqueueActionJob).toHaveBeenCalledTimes(ITERATIONS)
    })
  })
})

// Rule 7
describe('for-each execution status', () => {
  type Outcome = 'success' | 'partial-success' | 'failure'

  const STEP_ERROR = { name: 'n', solution: 's', kind: 'config' } as const

  const workerContext = fromPartial<
    Parameters<typeof advanceAfterStep>[0]['context']
  >({
    isQueueDelayable: false,
    span: null,
    worker: fromPartial<WorkerPro<IActionJobData>>({}),
    job: fromPartial<JobPro<IActionJobData>>({ attemptsStarted: 1, opts: {} }),
  })

  beforeEach(() => {
    // oxlint-disable-next-line landmines-testing/no-test-doubles -- keeps a failed job from sending an error email
    vi.spyOn(errorEmailModule, 'sendErrorEmail').mockResolvedValue(
      fromPartial({}),
    )
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  const startForEach = async (iterations: number) => {
    const [, forEachStep, loopStep] = await insertFlow([
      TRIGGER,
      { appKey: TOOLBOX_APP_KEY, key: TOOLBOX_ACTIONS.FOR_EACH },
      EMAIL,
    ])

    const execution = await Execution.query().insertAndFetch({
      flowId: forEachStep.flowId,
      testRun: false,
    })

    await ExecutionStep.query().insert({
      executionId: execution.id,
      stepId: forEachStep.id,
      appKey: TOOLBOX_APP_KEY,
      key: TOOLBOX_ACTIONS.FOR_EACH,
      status: 'success',
      metadata: {
        iterationStatus: Object.fromEntries(
          Array.from({ length: iterations }, (_, index) => [
            `iteration_${index + 1}`,
            null,
          ]),
        ),
      },
    })

    return { execution, loopStep }
  }

  const finishItem = async ({
    execution,
    loopStep,
    iteration,
    outcome,
  }: {
    execution: Execution
    loopStep: Step
    iteration: number
    outcome: Outcome
  }) => {
    const executionStep = await ExecutionStep.query().insertAndFetch({
      executionId: execution.id,
      stepId: loopStep.id,
      appKey: loopStep.appKey,
      key: loopStep.key,
      status: outcome === 'failure' ? 'failure' : 'success',
      errorDetails: outcome === 'success' ? null : STEP_ERROR,
      metadata: { iteration },
    })

    const jobData = {
      flowId: execution.flowId,
      executionId: execution.id,
      stepId: loopStep.id,
    }

    const advance = advanceAfterStep({
      processResult: {
        flowId: execution.flowId,
        executionId: execution.id,
        nextStep: null,
        executionStep,
        nextStepMetadata: { iteration, isLastStep: true },
        executionError:
          outcome === 'failure' ? new StepError(STEP_ERROR) : undefined,
      },
      currStep: loopStep,
      context: workerContext,
    })

    if (outcome !== 'failure') {
      await advance

      return
    }

    const error: unknown = await advance.then(
      () => null,
      (caught: unknown) => caught,
    )

    expect(error).toBeInstanceOf(UnrecoverableError)

    await handleFailedJob(
      fromPartial<JobPro<IActionJobData>>({
        id: randomUUID(),
        data: jobData,
        attemptsMade: MAXIMUM_JOB_ATTEMPTS,
      }),
      error as UnrecoverableError,
      'action',
    )
  }

  const readStatus = async (execution: Execution) =>
    (await Execution.query().findById(execution.id).throwIfNotFound()).status

  it('fails on any failed item, counts partial success as success, and recovers on a successful retry', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(
          fc.constantFrom<Outcome>('success', 'partial-success', 'failure'),
          { minLength: 1, maxLength: 4 },
        ),
        async (outcomes) => {
          const { execution, loopStep } = await startForEach(outcomes.length)

          for (const [index, outcome] of outcomes.entries()) {
            await finishItem({
              execution,
              loopStep,
              iteration: index + 1,
              outcome,
            })
          }

          const hasFailure = outcomes.includes('failure')

          expect(await readStatus(execution)).toStrictEqual(
            hasFailure ? 'failure' : 'success',
          )

          for (const [index, outcome] of outcomes.entries()) {
            if (outcome === 'failure') {
              await finishItem({
                execution,
                loopStep,
                iteration: index + 1,
                outcome: 'success',
              })
            }
          }

          expect(await readStatus(execution)).toStrictEqual('success')
        },
      ),
      { numRuns: 15 },
    )
  })

  it('counts an execution whose items all partially succeed as success', async () => {
    const { execution, loopStep } = await startForEach(2)

    for (const iteration of [1, 2]) {
      await finishItem({
        execution,
        loopStep,
        iteration,
        outcome: 'partial-success',
      })
    }

    expect(await readStatus(execution)).toStrictEqual('success')
  })

  it('stays failed until the retry of every failed item succeeds', async () => {
    const { execution, loopStep } = await startForEach(2)

    for (const iteration of [1, 2]) {
      await finishItem({ execution, loopStep, iteration, outcome: 'failure' })
    }

    expect(await readStatus(execution)).toStrictEqual('failure')

    await finishItem({ execution, loopStep, iteration: 1, outcome: 'success' })

    expect(await readStatus(execution)).toStrictEqual('failure')

    await finishItem({ execution, loopStep, iteration: 2, outcome: 'success' })

    expect(await readStatus(execution)).toStrictEqual('success')
  })
})

// Rule 8
describe('a FALSE Only continue if', () => {
  const ONLY_CONTINUE_IF: SeedStep = {
    appKey: TOOLBOX_APP_KEY,
    key: TOOLBOX_ACTIONS.ONLY_CONTINUE_IF,
    parameters: FALSE_CONDITION,
  }

  let enqueueSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    enqueueSpy = vi.spyOn(actionQueueModule, 'enqueueActionJob')
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  const runStep = async (step: Step) => {
    const execution = await Execution.query().insertAndFetch({
      flowId: step.flowId,
      testRun: false,
    })

    const processResult = await processAction({
      flowId: step.flowId,
      executionId: execution.id,
      stepId: step.id,
    })

    return { execution, processResult }
  }

  it('ends the execution as success when outside any block', async () => {
    const [, onlyContinueIfStep] = await insertFlow([
      TRIGGER,
      ONLY_CONTINUE_IF,
      EMAIL,
    ])

    const { execution, processResult } = await runStep(onlyContinueIfStep)
    await advanceAfterStep({
      processResult,
      currStep: onlyContinueIfStep,
      context: fromPartial({}),
    })

    expect(processResult.nextStep).toBeNull()
    expect(enqueueSpy).not.toHaveBeenCalled()
    expect(
      (await Execution.query().findById(execution.id).throwIfNotFound()).status,
    ).toStrictEqual('success')
  })

  it('skips past its block when inside one', async () => {
    const steps = await insertFlow([
      TRIGGER,
      IF_THEN_STEP,
      ONLY_CONTINUE_IF,
      EMAIL,
      EMAIL,
    ])

    const [, ifThenStep, onlyContinueIfStep, endStep, afterBlock] = steps
    await pinEndStep(ifThenStep, endStep)

    const { processResult } = await runStep(onlyContinueIfStep)

    expect(processResult.nextStep?.id).toStrictEqual(afterBlock.id)
  })
})
