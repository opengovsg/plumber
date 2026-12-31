/**
 * Business rules:
 * - "The total number of jobs one execution can spawn through for-each is bounded by the single-loop limit at run time, whatever publish-time validation did."
 * - "A non-test action job on an unpublished pipe still runs its step, and logs a warning for monitoring."
 * - "A blocked job records a failed execution step."
 *
 * The for-each guard rule and its tests, which also pin blocked jobs, live in
 * `apps/toolbox/__tests__/business-rules.critical.itest.ts`.
 */
import type { IGlobalVariable, IStepConfig } from '@plumber/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  TOOLBOX_ACTIONS,
  TOOLBOX_APP_KEY,
} from '@/apps/toolbox/common/constants'
import Execution from '@/models/execution'
import Flow from '@/models/flow'
import Step from '@/models/step'
import User from '@/models/user'
import * as actionQueueModule from '@/queues/action'
import { spyOnLogger } from '@/test/spy-on-logger'

import { processAction, UNPUBLISHED_PIPE_RUN_EVENT } from '../action'

const ITERATIONS = 3

type StepSpec = { isForEach: boolean; config?: IStepConfig }

const ACTION: StepSpec = { isForEach: false }

const run = vi.fn()
const enqueueActionJob = vi.fn()
let logger: ReturnType<typeof spyOnLogger>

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

describe('processAction run-time guards', () => {
  beforeEach(() => {
    logger = spyOnLogger()
    vi.spyOn(actionQueueModule, 'enqueueActionJob').mockImplementation(
      enqueueActionJob as never,
    )
    vi.spyOn(Step.prototype, 'getApp').mockReturnValue({
      key: 'mock-app',
      apiBaseUrl: null,
      beforeRequest: [],
      requestErrorHandler: null,
    } as never)
    // Every step behaves like a for-each that fans out, so a missed guard enqueues jobs.
    run.mockImplementation(async ($: IGlobalVariable) => {
      $.setActionItem({ raw: { iterations: ITERATIONS } })

      return { nextStep: { command: 'start-for-each', stepId: $.step.id } }
    })
    vi.spyOn(Step.prototype, 'getActionCommand').mockReturnValue({
      run,
      preprocessVariable: undefined,
    } as never)
  })

  afterEach(() => {
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  describe('unpublished pipe', () => {
    it('runs the step and logs a warning', async () => {
      const { flow, actionSteps } = await createFlow([ACTION], {
        active: false,
      })

      const result = await processStep({ flow, step: actionSteps[0] })

      expect(run).toHaveBeenCalledOnce()
      expect(result.executionStep.status).toBe('success')
      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({
          event: UNPUBLISHED_PIPE_RUN_EVENT,
          flowId: flow.id,
          stepId: actionSteps[0].id,
        }),
      )
    })

    it('runs a test run without logging a warning', async () => {
      const { flow, actionSteps } = await createFlow([ACTION], {
        active: false,
      })

      const result = await processStep({
        flow,
        step: actionSteps[0],
        testRun: true,
      })

      expect(run).toHaveBeenCalledOnce()
      expect(result.executionStep.status).toBe('success')
      expect(logger.warn).not.toHaveBeenCalledWith(
        expect.objectContaining({ event: UNPUBLISHED_PIPE_RUN_EVENT }),
      )
    })
  })
})
