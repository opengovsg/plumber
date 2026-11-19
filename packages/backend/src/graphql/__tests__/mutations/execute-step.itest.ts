import { randomUUID } from 'node:crypto'

import { fromAny } from '@total-typescript/shoehorn'
import { NotFoundError } from 'objection'
import type { MockInstance } from 'vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import apps from '@/apps'
import executeStep from '@/graphql/mutations/execute-step'
import Execution from '@/models/execution'
import ExecutionStep from '@/models/execution-step'
import Flow from '@/models/flow'
import FlowCollaborator from '@/models/flow-collaborators'
import type Step from '@/models/step'
import User from '@/models/user'
import * as testStepModule from '@/services/test-step.js'
import type Context from '@/types/express/context'

import { generateMockCollaborator, generateMockUser } from './flow.mock'
import { generateMockContext } from './tiles/table.mock'

// Importing the action module directly loads it before the apps registry, which crashes on a circular import.
const sendTransactionalEmail = apps.postman.actions!.find(
  (action) => action.key === 'sendTransactionalEmail',
)!

const insertFlowWithEmailAction = async (userId: string, name: string) =>
  await Flow.query().insertGraphAndFetch({
    userId,
    name,
    steps: [
      {
        key: 'catchRawWebhook',
        appKey: 'webhook',
        type: 'trigger',
        position: 1,
        status: 'completed',
      },
      {
        key: 'sendTransactionalEmail',
        appKey: 'postman',
        type: 'action',
        position: 2,
        status: 'incomplete',
      },
    ],
  })

describe('executeStep mutation - access control', () => {
  let context: Context
  let owner: User
  let editor: User
  let viewer: User
  let nonCollaborator: User
  let actionStep: Step

  let testStepSpy: MockInstance<typeof testStepModule.default>

  beforeEach(async () => {
    context = await generateMockContext()
    owner = context.currentUser

    // Create test users
    editor = await generateMockUser('editor')
    viewer = await generateMockUser('viewer')
    nonCollaborator = await generateMockUser('nonCollaborator')

    const flow = await insertFlowWithEmailAction(
      owner.id,
      'executeStep access control flow',
    )

    ;[, actionStep] = flow.steps

    await generateMockCollaborator(flow.id, editor.id, owner.id, 'editor')
    await generateMockCollaborator(flow.id, viewer.id, owner.id, 'viewer')

    // Running the step would send a real email, so the test records a successful test run instead.
    testStepSpy = vi
      .spyOn(testStepModule, 'default')
      .mockImplementation(async ({ stepId }) => {
        const execution = await Execution.query().insert({
          flowId: flow.id,
          testRun: true,
        })

        const executionStep = await ExecutionStep.query().insert({
          executionId: execution.id,
          stepId,
          status: 'success',
          dataOut: {},
        })

        return { executionStep, executionId: execution.id }
      })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  const testedExecutionStep = async () => {
    const { executionStep } = await testStepSpy.mock.results[0].value

    return executionStep
  }

  describe('access control', () => {
    it('should allow owner to execute step successfully', async () => {
      const input = {
        stepId: actionStep.id,
        testRunMetadata: { testKey: 'testValue' },
      }

      const result = await executeStep({}, { input }, context)

      expect(testStepSpy).toHaveBeenCalledWith({
        stepId: actionStep.id,
        testRunMetadata: { testKey: 'testValue' },
        loggedInUser: context.currentUser,
      })

      expect(result).toBe(await testedExecutionStep())
    })

    it('should allow editor to execute step successfully', async () => {
      context.currentUser = editor

      const input = {
        stepId: actionStep.id,
        testRunMetadata: { testKey: 'testValue' },
      }

      const result = await executeStep({}, { input }, context)

      expect(testStepSpy).toHaveBeenCalledWith({
        stepId: actionStep.id,
        testRunMetadata: { testKey: 'testValue' },
        loggedInUser: context.currentUser,
      })

      expect(result).toBe(await testedExecutionStep())
    })

    it('should reject viewer from executing step', async () => {
      context.currentUser = viewer

      const input = {
        stepId: actionStep.id,
        testRunMetadata: { testKey: 'testValue' },
      }

      await expect(executeStep({}, { input }, context)).rejects.toThrow(
        NotFoundError,
      )
      expect(testStepSpy).not.toHaveBeenCalled()
    })

    it('should reject non-collaborator from executing step', async () => {
      context.currentUser = nonCollaborator

      const input = {
        stepId: actionStep.id,
        testRunMetadata: { testKey: 'testValue' },
      }

      await expect(executeStep({}, { input }, context)).rejects.toThrow(
        NotFoundError,
      )
      expect(testStepSpy).not.toHaveBeenCalled()
    })
  })

  it('should require stepId input', async () => {
    const input = {
      testRunMetadata: { testKey: 'testValue' },
    }

    await expect(executeStep({}, fromAny({ input }), context)).rejects.toThrow()
  })

  it('should call testStep service with correct parameters', async () => {
    const input = {
      stepId: actionStep.id,
      testRunMetadata: { testKey: 'testValue' },
    }

    await executeStep({}, { input }, context)

    expect(testStepSpy).toHaveBeenCalledWith({
      stepId: actionStep.id,
      testRunMetadata: { testKey: 'testValue' },
      loggedInUser: context.currentUser,
    })
  })

  it('should throw error when step does not exist', async () => {
    const input = {
      stepId: randomUUID(),
      testRunMetadata: { testKey: 'testValue' },
    }

    await expect(executeStep({}, { input }, context)).rejects.toThrow(
      NotFoundError,
    )
  })
})

describe('executeStep mutation - testRunMetadata propagation to actions', () => {
  let context: Context
  let flow: Flow
  let actionStep: Step

  let testRunSpy: MockInstance<
    NonNullable<typeof sendTransactionalEmail.testRun>
  >

  beforeEach(async () => {
    vi.resetAllMocks()

    context = await generateMockContext()

    flow = await insertFlowWithEmailAction(
      context.currentUser.id,
      'testRunMetadata propagation flow',
    )
    actionStep = flow.steps[1]

    const execution = await Execution.query().insertAndFetch({
      flowId: flow.id,
      testRun: true,
    })

    await flow.$query().patch({ testExecutionId: execution.id })

    // The real testRun sends an email through Postman.
    testRunSpy = vi
      .spyOn(sendTransactionalEmail, 'testRun')
      .mockResolvedValue(undefined)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("forwards testRunMetadata to the action's testRun handler", async () => {
    const { default: realTestStep } = await vi.importActual<
      typeof import('@/services/test-step.js')
    >('@/services/test-step.js')

    const testRunMetadata = { 'fake:key': { hello: 'world' } }

    await realTestStep({
      stepId: actionStep.id,
      testRunMetadata,
    })

    expect(testRunSpy).toHaveBeenCalledOnce()
    expect(testRunSpy.mock.calls[0][1]).toStrictEqual(testRunMetadata)
  })

  it("exposes the logged-in user on the action's $ without replacing the pipe owner", async () => {
    const { default: realTestStep } = await vi.importActual<
      typeof import('@/services/test-step')
    >('@/services/test-step')

    const collaborator = await User.query().insert({
      id: randomUUID(),
      email: `collaborator-${randomUUID()}@plumber.gov.sg`,
    })

    await realTestStep({
      stepId: actionStep.id,
      loggedInUser: collaborator,
    })

    expect(testRunSpy).toHaveBeenCalledOnce()
    const $ = testRunSpy.mock.calls[0][0]
    expect($.loggedInUser?.id).toBe(collaborator.id)
    expect($.user?.id).toBe(context.currentUser.id)
  })
})

describe('executeStep mutation - editor testRunMetadata', () => {
  let context: Context
  let testStepSpy: MockInstance<
    (options: TestStepOptions) => Promise<TestStepResult>
  >

  beforeEach(async () => {
    vi.resetAllMocks()
    context = await generateMockContext()
    testStepSpy = vi.spyOn(await import('@/services/test-step'), 'default')
  })

  it("passes the editor's testRunMetadata to testStep", async () => {
    const editor = await generateMockUser('editor')
    const flow = await Flow.query().insertGraphAndFetch({
      userId: context.currentUser.id,
      name: 'editor test run',
      steps: [
        {
          key: 'mock-trigger',
          appKey: 'mock-app',
          type: 'trigger',
          position: 1,
          status: 'incomplete',
          parameters: {},
        },
        {
          key: 'mock-action',
          appKey: 'mock-app',
          type: 'action',
          position: 2,
          status: 'incomplete',
          parameters: {},
        },
      ],
    })
    await FlowCollaborator.query().insert({
      flowId: flow.id,
      userId: editor.id,
      role: 'editor',
      updatedBy: context.currentUser.id,
    })
    const execution = await Execution.query().insertAndFetch({
      flowId: flow.id,
      testRun: true,
    })
    const executionStepId = randomUUID()
    testStepSpy.mockResolvedValueOnce({
      executionStep: {
        id: executionStepId,
        stepId: flow.steps[1].id,
        isFailed: false,
      },
      executionId: execution.id,
    } as TestStepResult)

    context.currentUser = editor
    const testRunMetadata = { editorCase: 'metadata-reaches-test-step' }
    const result = await executeStep(
      null,
      { input: { stepId: flow.steps[1].id, testRunMetadata } },
      context,
    )

    expect(testStepSpy).toHaveBeenCalledWith({
      stepId: flow.steps[1].id,
      testRunMetadata,
      loggedInUser: editor,
    })
    expect(result.id).toBe(executionStepId)
  })
})
