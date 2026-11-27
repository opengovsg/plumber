import type { IGlobalVariable } from '@plumber/types'
import type { QueryResultRow } from 'pg'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { recordModelQueries } from '@/test/record-queries'
import type { QueryRecording } from '@/test/record-queries'

const mocks = vi.hoisted(() => ({
  getDataOutMetadata:
    vi.fn<(typeof import('../../common/get-data-out-metadata'))['default']>(),
}))

vi.mock(import('../../common/get-data-out-metadata'), () => ({
  default: mocks.getDataOutMetadata,
}))

vi.mock(import('@/helpers/logger'), () => ({
  default: {
    info: vi.fn<(typeof import('@/helpers/logger'))['default']['info']>(),
    error: vi.fn<(typeof import('@/helpers/logger'))['default']['error']>(),
  },
}))

import action from '../../actions/mrf-submission/index'

// Optional on IRawAction because other actions may omit them, but this action
// always defines both.
const run = action.run!
const testRun = action.testRun!

const createMockGlobalVariable = (
  overrides: Partial<Record<string, unknown>> = {},
): IGlobalVariable =>
  ({
    step: {
      id: 'current-step-id',
      position: 2,
      parameters: {
        mrf: {
          defaultStepName: 'Step 2',
          formWorkflowStepId: 'workflow-step-002',
          type: 'static',
          fields: ['field-a', 'field-b'],
          approvalField: undefined,
        },
      },
    },
    flow: { id: 'flow-id' },
    app: { name: 'formsg' },
    execution: { id: 'execution-id' },
    setActionItem: vi.fn<IGlobalVariable['setActionItem']>(),
    getLastExecutionStep: vi.fn<IGlobalVariable['getLastExecutionStep']>(),
    ...overrides,
  }) as unknown as IGlobalVariable

// Rows (snake_case, as Postgres returns them) for each query the action makes.
interface MrfRows {
  triggerExecutionStep?: QueryResultRow
  flowSteps?: QueryResultRow[]
  executionSteps?: QueryResultRow[]
  rejectStep?: QueryResultRow
}

let recording: QueryRecording | undefined

const answerMrfQueries = ({
  triggerExecutionStep,
  flowSteps = [],
  executionSteps = [],
  rejectStep,
}: MrfRows = {}) => {
  recording = recordModelQueries(({ statement }) => {
    if (statement.startsWith('select steps.* from steps')) {
      if (statement.includes('type = ')) {
        return { rows: [{ id: 'trigger-step-id' }] }
      }

      if (statement.includes("config->'approval'")) {
        return { rows: rejectStep ? [rejectStep] : [] }
      }

      return { rows: flowSteps }
    }

    if (statement.startsWith('select execution_steps.* from execution_steps')) {
      if (statement.includes(' order by ')) {
        return { rows: executionSteps }
      }

      return { rows: triggerExecutionStep ? [triggerExecutionStep] : [] }
    }

    throw new Error(`mrf-submission made an unexpected query: ${statement}`)
  })
}

describe('mrf-submission action', () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  afterEach(() => {
    recording?.restore()
    recording = undefined
  })

  // Sanity check here
  it('should have correct metadata', () => {
    expect(action.key).toBe('mrfSubmission')
    expect(action.hiddenFromUser).toBe(true)
  })

  describe('validateMrfStep', () => {
    it('should throw when mrf parameter is missing', async () => {
      const $ = createMockGlobalVariable({
        step: {
          id: 'step-id',
          position: 2,
          parameters: {},
        },
      })

      await expect(testRun($)).rejects.toMatchObject({
        message: expect.stringContaining('"name":"Misconfigured MRF step"'),
        kind: 'internal',
      })
    })

    it('should throw when mrf parameter has invalid schema', async () => {
      const $ = createMockGlobalVariable({
        step: {
          id: 'step-id',
          position: 2,
          parameters: {
            mrf: {
              invalidField: true,
            },
          },
        },
      })

      await expect(testRun($)).rejects.toMatchObject({
        message: expect.stringContaining('"name":"Misconfigured MRF step"'),
        kind: 'internal',
      })
    })
  })

  describe('testRun', () => {
    it('should set null action item (i.e. no dataOut) when trigger execution step is not found', async () => {
      const $ = createMockGlobalVariable()
      answerMrfQueries()

      await testRun($)

      expect($.setActionItem).toHaveBeenCalledWith({ raw: null })
    })

    it('should return mock data directly when testing with mock data', async () => {
      const $ = createMockGlobalVariable()
      const mockDataOut = { field1: 'value1' }

      const mockMetadata = {
        isMock: true,
        lastTestSubmissionDate: '2024-01-01',
      }

      answerMrfQueries({
        triggerExecutionStep: { data_out: mockDataOut, metadata: mockMetadata },
      })

      await testRun($)

      expect($.setActionItem).toHaveBeenCalledWith({
        raw: mockDataOut,
        meta: mockMetadata,
      })
    })

    it('should set null action item when workflowContent is missing for non-mock submission', async () => {
      const $ = createMockGlobalVariable()
      answerMrfQueries({
        triggerExecutionStep: {
          data_out: { someField: 'value' },
          metadata: {},
        },
      })

      await testRun($)

      expect($.setActionItem).toHaveBeenCalledWith({ raw: null })
    })

    it('should set null action item when current workflow step is not yet completed', async () => {
      const $ = createMockGlobalVariable()
      answerMrfQueries({
        triggerExecutionStep: {
          data_out: {
            workflowContent: {
              workflow: [
                { _id: 'workflow-step-001' },
                { _id: 'workflow-step-002' },
              ],
              workflowStep: 0, // only workflow-step-001 completed
              submittedSteps: [],
            },
          },
          metadata: {},
        },
      })

      await testRun($)

      // workflow-step-002 is not in completed steps (only index 0)
      expect($.setActionItem).toHaveBeenCalledWith({ raw: null })
    })

    it('should return data when current workflow step is completed', async () => {
      const $ = createMockGlobalVariable()

      const mockDataOut = {
        workflowContent: {
          workflow: [
            { _id: 'workflow-step-001' },
            { _id: 'workflow-step-002' },
          ],
          workflowStep: 1, // both steps completed
          submittedSteps: [] as undefined[],
        },
      }

      answerMrfQueries({
        triggerExecutionStep: {
          data_out: mockDataOut,
          metadata: { someKey: 'value' },
        },
      })

      await testRun($)

      expect($.setActionItem).toHaveBeenCalledWith({
        raw: mockDataOut,
        meta: { someKey: 'value' },
      })
    })
  })

  describe('run', () => {
    const PREVIOUS_STEP = { id: 'prev-step-id', position: 1 }

    const setupRunMocks = ({
      flowSteps = [PREVIOUS_STEP],
      executionSteps = [],
      rejectStep,
    }: MrfRows = {}) =>
      answerMrfQueries({ flowSteps, executionSteps, rejectStep })

    const ranSuccessfully = (stepId: string) => ({
      step_id: stepId,
      status: 'success',
    })

    it('should throw when previous executable step is not found', async () => {
      const $ = createMockGlobalVariable()
      setupRunMocks({ flowSteps: [] })

      await expect(run($)).rejects.toMatchObject({
        message: expect.stringContaining(
          '"name":"Previous executable step not found"',
        ),
        kind: 'internal',
      })
    })

    it('should pause execution when previous execution step is not found', async () => {
      const $ = createMockGlobalVariable()
      setupRunMocks({ executionSteps: [] })

      const result = await run($)

      expect(result).toStrictEqual({
        nextStep: { command: 'pause-execution' },
      })
    })

    it('should pause execution when previous execution step is failed', async () => {
      const $ = createMockGlobalVariable()
      setupRunMocks({
        executionSteps: [{ step_id: PREVIOUS_STEP.id, status: 'failure' }],
      })

      const result = await run($)

      expect(result).toStrictEqual({
        nextStep: { command: 'pause-execution' },
      })
    })

    it('should pause execution when current execution step webhook has not arrived - the next respondent has not submitted yet', async () => {
      const $ = createMockGlobalVariable()
      setupRunMocks({ executionSteps: [ranSuccessfully(PREVIOUS_STEP.id)] })
      ;($.getLastExecutionStep as ReturnType<typeof vi.fn>).mockResolvedValue(
        null,
      )

      const result = await run($)

      expect(result).toStrictEqual({
        nextStep: { command: 'pause-execution' },
      })
    })

    it('should throw when submitted steps are invalid', async () => {
      const $ = createMockGlobalVariable()
      setupRunMocks({ executionSteps: [ranSuccessfully(PREVIOUS_STEP.id)] })
      ;($.getLastExecutionStep as ReturnType<typeof vi.fn>).mockResolvedValue({
        dataOut: {
          workflowContent: {
            submittedSteps: 'invalid',
          },
        },
      })

      await expect(run($)).rejects.toMatchObject({
        message: expect.stringContaining(
          '"name":"Invalid MRF data: submitted steps are not valid"',
        ),
        kind: 'internal',
      })
    })

    it('should throw when submitted step is not found', async () => {
      const $ = createMockGlobalVariable()
      setupRunMocks({ executionSteps: [ranSuccessfully(PREVIOUS_STEP.id)] })
      ;($.getLastExecutionStep as ReturnType<typeof vi.fn>).mockResolvedValue({
        dataOut: {
          workflowContent: {
            submittedSteps: [],
          },
        },
      })

      await expect(run($)).rejects.toMatchObject({
        message: expect.stringContaining(
          '"name":"Invalid MRF data: unable to find submitted step"',
        ),
        kind: 'internal',
      })
    })

    it('should continue when mrf step does not require approval', async () => {
      const $ = createMockGlobalVariable()
      setupRunMocks({ executionSteps: [ranSuccessfully(PREVIOUS_STEP.id)] })
      ;($.getLastExecutionStep as ReturnType<typeof vi.fn>).mockResolvedValue({
        dataOut: {
          workflowContent: {
            submittedSteps: [
              {
                isApproval: false,
                submittedAt: '2024-01-01',
              },
            ],
          },
        },
      })

      const result = await run($)

      expect(result).toBeUndefined()
    })

    it('should continue when mrf step is a hybrid step', async () => {
      const $ = createMockGlobalVariable()
      $.step.parameters.mrf = {
        ...($.step.parameters.mrf as Record<string, unknown>),
        type: 'hybrid',
      }
      setupRunMocks({ executionSteps: [ranSuccessfully(PREVIOUS_STEP.id)] })
      ;($.getLastExecutionStep as ReturnType<typeof vi.fn>).mockResolvedValue({
        dataOut: {
          workflowContent: {
            submittedSteps: [
              {
                isApproval: false,
                submittedAt: '2024-01-01',
              },
            ],
          },
        },
      })

      const result = await run($)

      expect(result).toBeUndefined()
    })

    it('should continue when mrf step is approved', async () => {
      const $ = createMockGlobalVariable()
      setupRunMocks({ executionSteps: [ranSuccessfully(PREVIOUS_STEP.id)] })
      ;($.getLastExecutionStep as ReturnType<typeof vi.fn>).mockResolvedValue({
        dataOut: {
          workflowContent: {
            submittedSteps: [
              {
                isApproval: true,
                submittedAt: '2024-01-01T00:00:00.000Z',
                status: 'APPROVED',
              },
            ],
          },
        },
      })

      const result = await run($)

      expect(result).toBeUndefined()
    })

    it('should use the latest execution step of a retried previous step', async () => {
      const $ = createMockGlobalVariable()
      // Ordered created_at desc by the query, so the retry's success comes first.
      setupRunMocks({
        executionSteps: [
          ranSuccessfully(PREVIOUS_STEP.id),
          { step_id: PREVIOUS_STEP.id, status: 'failure' },
        ],
      })
      ;($.getLastExecutionStep as ReturnType<typeof vi.fn>).mockResolvedValue({
        dataOut: {
          workflowContent: {
            submittedSteps: [{ isApproval: false, submittedAt: '2024-01-01' }],
          },
        },
      })

      const result = await run($)

      expect(result).toBeUndefined()
    })

    it('should jump to rejection branch step when rejected', async () => {
      const $ = createMockGlobalVariable()

      setupRunMocks({
        executionSteps: [ranSuccessfully(PREVIOUS_STEP.id)],
        rejectStep: { id: 'reject-step-id' },
      })

      ;($.getLastExecutionStep as ReturnType<typeof vi.fn>).mockResolvedValue({
        dataOut: {
          workflowContent: {
            submittedSteps: [
              {
                isApproval: true,
                submittedAt: '2024-01-01',
                status: 'REJECTED',
              },
            ],
          },
        },
      })

      const result = await run($)

      expect(result).toStrictEqual({
        nextStep: {
          command: 'jump-to-step',
          stepId: 'reject-step-id',
        },
      })
    })

    it('should stop execution when rejected but no rejection branch exists', async () => {
      const $ = createMockGlobalVariable()

      // No rejection branch step is found.
      setupRunMocks({
        executionSteps: [ranSuccessfully(PREVIOUS_STEP.id)],
      })

      ;($.getLastExecutionStep as ReturnType<typeof vi.fn>).mockResolvedValue({
        dataOut: {
          workflowContent: {
            submittedSteps: [
              {
                isApproval: true,
                submittedAt: '2024-01-01',
                status: 'REJECTED',
              },
            ],
          },
        },
      })

      const result = await run($)

      expect(result).toStrictEqual({
        nextStep: { command: 'stop-execution' },
      })
    })

    it('should continue when the previous executable step was skipped by a FALSE if-then V2 block', async () => {
      const $ = createMockGlobalVariable()

      const ifThenStep = {
        id: 'if-then-id',
        position: 1,
        app_key: 'toolbox',
        key: 'ifThen',
        config: { endStepId: 'prev-step-id' },
      }

      // The block's only child is the previous executable step, so it has no
      // execution step of its own — the if-then's FALSE result is the proof.
      setupRunMocks({
        flowSteps: [ifThenStep, { ...PREVIOUS_STEP, position: 2 }],
        executionSteps: [
          {
            step_id: ifThenStep.id,
            status: 'success',
            data_out: { isConditionMet: false },
          },
        ],
      })
      ;($.getLastExecutionStep as ReturnType<typeof vi.fn>).mockResolvedValue({
        dataOut: {
          workflowContent: {
            submittedSteps: [{ isApproval: false, submittedAt: '2024-01-01' }],
          },
        },
      })

      const result = await run($)

      expect(result).toBeUndefined()
    })

    it('should pause execution while a TRUE if-then V2 block is still running', async () => {
      const $ = createMockGlobalVariable()

      const ifThenStep = {
        id: 'if-then-id',
        position: 1,
        app_key: 'toolbox',
        key: 'ifThen',
        config: { endStepId: 'prev-step-id' },
      }

      // Condition met, so the block is running and its last step has not
      // finished — the workflow must not move past this MRF step yet.
      setupRunMocks({
        flowSteps: [ifThenStep, { ...PREVIOUS_STEP, position: 2 }],
        executionSteps: [
          {
            step_id: ifThenStep.id,
            status: 'success',
            data_out: { isConditionMet: true },
          },
        ],
      })

      const result = await run($)

      expect(result).toStrictEqual({
        nextStep: { command: 'pause-execution' },
      })
    })
  })
})
