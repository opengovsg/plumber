/**
 * Business-critical rules for FormSG:
 * 3. "A later-stage MRF webhook never creates a new execution."
 * 4. "A rejected MRF stage jumps to its own reject branch."
 *
 * The developer specified these rules. A failing test here means the
 * implementation regressed. Confirm with the user before loosening or
 * deleting an assertion.
 *
 * Rules 1, 2 and 5 and rule 3's routing tests live in `business-rules.critical.test.ts`.
 */
import type {
  IAuth,
  IGlobalVariable,
  IRequest,
  ITriggerItem,
  SubtriggerData,
} from '@plumber/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import apps from '@/apps'
import webhookHandler from '@/controllers/webhooks/handler'
import Execution from '@/models/execution'
import ExecutionStep from '@/models/execution-step'
import Flow from '@/models/flow'
import Step from '@/models/step'
import { processSubTrigger } from '@/services/sub-trigger'
import type { ProcessSubTriggerOptions } from '@/services/sub-trigger'
import { buildExpressResponse } from '@/test/express-response'
import { spyOnLogger } from '@/test/spy-on-logger'
import type Context from '@/types/express/context'

import action from '../actions/mrf-submission/index'
import {
  createMrfActionStep as createMrfActionStepBase,
  createMrfTriggerStep,
  createRejectBranchStep,
  generateMockContext,
  generateMockFlow,
  generateMockStep,
} from './mrf.mock'

const FLOW_ID = '00000000-0000-0000-0000-000000000001'

describe('processSubTrigger integration', () => {
  let context: Context
  let loggerSpies: ReturnType<typeof spyOnLogger>

  beforeEach(async () => {
    vi.clearAllMocks()
    loggerSpies = spyOnLogger()
    context = await generateMockContext()
    await generateMockFlow(context, FLOW_ID)
  })

  afterEach(() => {
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  const createExecution = async (internalId: string, testRun = false) =>
    Execution.query().insertAndFetch({
      flowId: FLOW_ID,
      testRun,
      internalId,
    })

  const createOptions = (
    overrides: Partial<{
      flowId: string
      internalId: string
      mrfStepId: string
      subtriggerType: string
      rawData: Record<string, unknown>
    }> = {},
  ): ProcessSubTriggerOptions => ({
    flowId: overrides.flowId ?? FLOW_ID,
    triggerItem: {
      meta: {
        internalId: overrides.internalId ?? 'internal-123',
      },
      raw: overrides.rawData ?? { field: 'value' },
    } as unknown as ITriggerItem,
    subtriggerData: {
      type: overrides.subtriggerType ?? 'mrf',
      mrfStepId: overrides.mrfStepId ?? 'wf-step-002',
    } as SubtriggerData,
  })

  const createMrfActionStep = createMrfActionStepBase

  const countExecutions = async () =>
    (await Execution.query().where({ flow_id: FLOW_ID })).length

  describe('execution lookup', () => {
    it('should return null when no execution exists for the given internalId', async () => {
      const options = createOptions({ internalId: 'nonexistent' })

      const result = await processSubTrigger(options)

      expect(result).toBeNull()
      expect(loggerSpies.warn).toHaveBeenCalledWith(
        expect.stringContaining('No existing execution found'),
        expect.objectContaining({
          event: 'sub-trigger-no-execution',
        }),
      )
    })

    it('should find execution matching flow_id + internal_id with test_run=false', async () => {
      const execution = await createExecution('internal-123', false)
      await createMrfActionStep({
        context,
        flowId: FLOW_ID,
        position: 2,
        formWorkflowStepId: 'wf-step-002',
      })

      const options = createOptions({ internalId: 'internal-123' })
      const result = await processSubTrigger(options)

      expect(result).not.toBeNull()
      expect(result?.executionId).toBe(execution.id)
    })

    it('should ignore test_run=true executions', async () => {
      await createExecution('internal-123', true)

      const options = createOptions({ internalId: 'internal-123' })
      const result = await processSubTrigger(options)

      expect(result).toBeNull()
      expect(loggerSpies.warn).toHaveBeenCalledWith(
        expect.stringContaining('No existing execution found'),
        expect.objectContaining({
          event: 'sub-trigger-no-execution',
        }),
      )
    })
  })

  describe('execution count', () => {
    it('does not create an execution when no execution exists for the submission', async () => {
      await createMrfActionStep({
        context,
        flowId: FLOW_ID,
        position: 2,
        formWorkflowStepId: 'wf-step-002',
      })

      await processSubTrigger(createOptions())

      expect(await countExecutions()).toBe(0)
    })

    it('does not create an execution when only a test run exists for the submission', async () => {
      await createExecution('internal-123', true)
      await createMrfActionStep({
        context,
        flowId: FLOW_ID,
        position: 2,
        formWorkflowStepId: 'wf-step-002',
      })

      await processSubTrigger(createOptions())

      expect(await countExecutions()).toBe(1)
    })

    it('attaches to the existing execution without creating another', async () => {
      const execution = await createExecution('internal-123')
      await createMrfActionStep({
        context,
        flowId: FLOW_ID,
        position: 2,
        formWorkflowStepId: 'wf-step-002',
      })

      const result = await processSubTrigger(createOptions())

      expect(result?.executionStep?.executionId).toBe(execution.id)
      expect(await countExecutions()).toBe(1)
    })
  })
})

// Rule 3: the webhook handler routes a verified later stage to the sub-trigger, never to processTrigger.
describe('webhook handler - later MRF stage', () => {
  const HANDLER_FLOW_ID = '7d3f2b1a-4c5e-4f60-8a9b-0c1d2e3f4a5b'
  let context: Context

  const deliverLaterStage = async (submissionId: string) => {
    // oxlint-disable-next-line landmines-testing/no-test-doubles -- signature checks and decryption are covered by the unit tests
    vi.spyOn(
      apps.formsg.auth as Required<IAuth>,
      'verifyWebhook',
    ).mockResolvedValueOnce({
      verified: true,
      internalId: submissionId,
      isSubtrigger: true,
      subtriggerData: { type: 'mrf', mrfStepId: 'wf-step-002' },
    })
    const response = buildExpressResponse()
    const sendStatus = vi.spyOn(response, 'sendStatus')

    await webhookHandler(
      {
        params: { flowId: HANDLER_FLOW_ID },
        headers: {},
        query: {},
        body: { submissionId },
      } as unknown as IRequest,
      response,
    )

    return sendStatus
  }

  const countExecutions = async () =>
    (await Execution.query().where({ flow_id: HANDLER_FLOW_ID })).length

  beforeEach(async () => {
    context = await generateMockContext()
    const flow = await generateMockFlow(context, HANDLER_FLOW_ID)
    await createMrfTriggerStep({ context, flowId: HANDLER_FLOW_ID })
    await createMrfActionStepBase({
      context,
      flowId: HANDLER_FLOW_ID,
      position: 2,
      formWorkflowStepId: 'wf-step-002',
    })
    await Step.query()
      .where('flow_id', HANDLER_FLOW_ID)
      .patch({ status: 'completed' })
    await flow.$query().patch({ active: true })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('returns 200 and creates no execution when the submission has none', async () => {
    const sendStatus = await deliverLaterStage('unknown-submission')

    expect(sendStatus).toHaveBeenCalledWith(200)
    expect(await countExecutions()).toBe(0)
  })

  it('attaches the stage to the existing execution without creating another', async () => {
    const execution = await Execution.query().insertAndFetch({
      flowId: HANDLER_FLOW_ID,
      testRun: false,
      internalId: 'submission-1',
    })

    const sendStatus = await deliverLaterStage('submission-1')

    expect(sendStatus).toHaveBeenCalledWith(200)
    expect(await countExecutions()).toBe(1)
    expect(
      await ExecutionStep.query().where({ execution_id: execution.id }),
    ).toHaveLength(1)
  })
})

describe('mrf-submission action (integration)', () => {
  let context: Context
  let flow: Flow
  let triggerStep: Step

  beforeEach(async () => {
    context = await generateMockContext()
    await generateMockFlow(context, FLOW_ID)
    flow = (await Flow.query().findById(FLOW_ID))!
    triggerStep = await generateMockStep(
      context,
      'newSubmission',
      'formsg',
      'trigger',
      FLOW_ID,
      1,
    )
  })

  const createMrfActionStep = (
    position: number,
    overrides?: { approvalField?: string },
  ) =>
    createMrfActionStepBase({
      context,
      flowId: FLOW_ID,
      position,
      formWorkflowStepId: `workflow-step-${String(position).padStart(3, '0')}`,
      fields: ['field-a'],
      approvalField: overrides?.approvalField,
    })

  const createGlobalVariable = (
    step: Step,
    execution: Execution,
  ): IGlobalVariable =>
    ({
      step: {
        id: step.id,
        appKey: step.appKey,
        position: step.position,
        parameters: step.parameters || {},
      },
      flow: {
        id: flow.id,
      },
      app: {
        name: 'formsg',
      },
      execution: {
        id: execution.id,
        testRun: false,
      },
      setActionItem: vi.fn<IGlobalVariable['setActionItem']>(),
      getLastExecutionStep: async (
        options: Partial<{
          sameExecution: boolean
          testRunOnly?: boolean
        }>,
      ) => {
        const result = await step.getLastExecutionStep({
          executionId: options?.sameExecution ? execution.id : undefined,
          testRunOnly: options?.testRunOnly,
        })

        return result?.toJSON()
      },
    }) as unknown as IGlobalVariable

  const createRejectedExecution = async (mrfStep: Step) => {
    const execution = await Execution.query().insertAndFetch({
      flowId: FLOW_ID,
      testRun: false,
    })

    await ExecutionStep.query().insert({
      executionId: execution.id,
      stepId: triggerStep.id,
      status: 'success',
      dataOut: {},
      appKey: 'formsg',
    })
    await ExecutionStep.query().insert({
      executionId: execution.id,
      stepId: mrfStep.id,
      status: 'success',
      dataOut: {
        workflowContent: {
          submittedSteps: [
            {
              isApproval: true,
              submittedAt: '2024-01-01T00:00:00.000Z',
              status: 'REJECTED',
            },
          ],
        },
      },
      appKey: 'formsg',
    })

    return execution
  }

  describe('run', () => {
    it('should jump to rejection branch step when rejected', async () => {
      const mrfStep = await createMrfActionStep(2, {
        approvalField: 'approval-field',
      })

      const rejectStep = await createRejectBranchStep({
        context,
        flowId: FLOW_ID,
        position: 3,
        linkedStepId: mrfStep.id,
      })

      const execution = await Execution.query().insertAndFetch({
        flowId: FLOW_ID,
        testRun: false,
      })

      await ExecutionStep.query().insert({
        executionId: execution.id,
        stepId: triggerStep.id,
        status: 'success',
        dataOut: {},
        appKey: 'formsg',
      })
      await ExecutionStep.query().insert({
        executionId: execution.id,
        stepId: mrfStep.id,
        status: 'success',
        dataOut: {
          workflowContent: {
            submittedSteps: [
              {
                isApproval: true,
                submittedAt: '2024-01-01T00:00:00.000Z',
                status: 'REJECTED',
              },
            ],
          },
        },
        appKey: 'formsg',
      })

      const $ = createGlobalVariable(mrfStep, execution)
      const result = await action.run!($)

      expect(result).toStrictEqual({
        nextStep: {
          command: 'jump-to-step',
          stepId: rejectStep.id,
        },
      })
    })

    it('should stop execution when rejected but no rejection branch exists', async () => {
      const mrfStep = await createMrfActionStep(2, {
        approvalField: 'approval-field',
      })

      // No reject branch step created
      const execution = await Execution.query().insertAndFetch({
        flowId: FLOW_ID,
        testRun: false,
      })

      await ExecutionStep.query().insert({
        executionId: execution.id,
        stepId: triggerStep.id,
        status: 'success',
        dataOut: {},
        appKey: 'formsg',
      })
      await ExecutionStep.query().insert({
        executionId: execution.id,
        stepId: mrfStep.id,
        status: 'success',
        dataOut: {
          workflowContent: {
            submittedSteps: [
              {
                isApproval: true,
                submittedAt: '2024-01-01T00:00:00.000Z',
                status: 'REJECTED',
              },
            ],
          },
        },
        appKey: 'formsg',
      })

      const $ = createGlobalVariable(mrfStep, execution)
      const result = await action.run!($)

      expect(result).toStrictEqual({
        nextStep: { command: 'stop-execution' },
      })
    })

    // Another stage's reject branch comes first by position, so only the
    // approval stepId link selects the right target.
    it('jumps to its own reject branch, not to another stage reject branch', async () => {
      const mrfStepA = await createMrfActionStep(2, {
        approvalField: 'approval-field',
      })

      const mrfStepB = await createMrfActionStep(3, {
        approvalField: 'approval-field',
      })

      await createRejectBranchStep({
        context,
        flowId: FLOW_ID,
        position: 4,
        linkedStepId: mrfStepB.id,
      })

      const ownRejectStep = await createRejectBranchStep({
        context,
        flowId: FLOW_ID,
        position: 5,
        linkedStepId: mrfStepA.id,
      })

      const execution = await createRejectedExecution(mrfStepA)

      const $ = createGlobalVariable(mrfStepA, execution)
      const result = await action.run!($)

      expect(result).toStrictEqual({
        nextStep: {
          command: 'jump-to-step',
          stepId: ownRejectStep.id,
        },
      })
    })

    it('stops execution instead of jumping to a later stage reject branch', async () => {
      const mrfStepA = await createMrfActionStep(2, {
        approvalField: 'approval-field',
      })

      const mrfStepB = await createMrfActionStep(3, {
        approvalField: 'approval-field',
      })

      await createRejectBranchStep({
        context,
        flowId: FLOW_ID,
        position: 4,
        linkedStepId: mrfStepB.id,
      })

      const execution = await createRejectedExecution(mrfStepA)

      const $ = createGlobalVariable(mrfStepA, execution)
      const result = await action.run!($)

      expect(result).toStrictEqual({
        nextStep: { command: 'stop-execution' },
      })
    })
  })
})
