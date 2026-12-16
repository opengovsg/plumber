import { randomUUID } from 'node:crypto'

import { NotFoundError } from 'objection'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { BadUserInputError } from '@/errors/graphql-errors'
import Connection from '@/models/connection'
import FlowCollaborator from '@/models/flow-collaborators'
import FlowConnections from '@/models/flow-connections'
import Step from '@/models/step'
import User from '@/models/user'
import { spyOnLogger } from '@/test/spy-on-logger'

import { createFlowWithStepsService } from '../create-flow-with-steps'
import { updateStepParametersService } from '../update-step-parameters'

const mocks = vi.hoisted(() => ({
  verifyConnectionRegistrationService:
    vi.fn<
      (typeof import('../verify-connection-registration'))['verifyConnectionRegistrationService']
    >(),
  registerConnectionService:
    vi.fn<
      (typeof import('../register-connection'))['registerConnectionService']
    >(),
  fetchFormSchema: vi.fn(),
  globalVariable: vi.fn().mockResolvedValue({}),
  parseFormIdFormat: vi.fn().mockReturnValue('abc123'),
}))

vi.mock('../verify-connection-registration', () => ({
  verifyConnectionRegistrationService:
    mocks.verifyConnectionRegistrationService,
}))

vi.mock('../register-connection', () => ({
  registerConnectionService: mocks.registerConnectionService,
}))

vi.mock('@/helpers/global-variable', () => ({
  default: mocks.globalVariable,
}))

vi.mock('@/apps/formsg/triggers/new-submission/fetch-form-schema', () => ({
  fetchFormSchema: mocks.fetchFormSchema,
}))

vi.mock('@/apps/formsg/auth/verify-credentials', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('@/apps/formsg/auth/verify-credentials')
    >()

  return {
    ...actual,
    parseFormIdFormat: mocks.parseFormIdFormat,
  }
})

beforeEach(() => {
  mocks.verifyConnectionRegistrationService.mockReset()
  mocks.registerConnectionService.mockReset()
  mocks.fetchFormSchema.mockReset()
})

describe(updateStepParametersService, () => {
  beforeEach(() => {
    // Return no LD flags so no apps are restricted
  })

  it('saves only field keys defined in the action schema, silently dropping unknown keys', async () => {
    const user = await User.query().insertAndFetch({
      id: randomUUID(),
      email: `update-params-filter-${randomUUID()}@example.com`,
    })

    const flow = await createFlowWithStepsService({
      user,
      name: 'Filter Test Pipe',
      steps: [
        {
          appKey: 'formsg',
          key: 'newSubmission',
          type: 'trigger',
          position: 1,
        },
        {
          appKey: 'postman',
          key: 'sendTransactionalEmail',
          type: 'action',
          position: 2,
        },
      ],
      traceId: 'trace-filter-1',
    })

    const actionStep = flow.steps.find((s) => s.type === 'action')
    expect(actionStep).toBeDefined()

    const result = await updateStepParametersService({
      user,
      pipeId: flow.id,
      stepId: actionStep!.id,
      parameters: {
        subject: 'Hello world', // valid — in postman sendTransactionalEmail schema
        destinationEmail: ['a@b.com'], // valid — in postman sendTransactionalEmail schema
        unknownHallucinatedField: 'drop', // invalid — not in schema, must be dropped
      },
    })

    expect(result.step.parameters).toMatchObject({
      subject: 'Hello world',
      destinationEmail: ['a@b.com'],
    })
    expect(result.step.parameters).not.toHaveProperty(
      'unknownHallucinatedField',
    )
  })

  it('sets status to incomplete after parameter update', async () => {
    const user = await User.query().insertAndFetch({
      id: randomUUID(),
      email: `update-params-status-${randomUUID()}@example.com`,
    })

    const flow = await createFlowWithStepsService({
      user,
      name: 'Status Test Pipe',
      steps: [
        {
          appKey: 'formsg',
          key: 'newSubmission',
          type: 'trigger',
          position: 1,
        },
        {
          appKey: 'postman',
          key: 'sendTransactionalEmail',
          type: 'action',
          position: 2,
        },
      ],
      traceId: 'trace-status-2',
    })

    const actionStep = flow.steps.find((s) => s.type === 'action')
    expect(actionStep).toBeDefined()

    const result = await updateStepParametersService({
      user,
      pipeId: flow.id,
      stepId: actionStep!.id,
      parameters: { subject: 'Test' },
    })

    expect(result.step.status).toBe('incomplete')
  })

  describe('send mode change log', () => {
    async function createPostmanStep() {
      const user = await User.query().insertAndFetch({
        id: randomUUID(),
        email: `update-params-send-mode-${randomUUID()}@example.com`,
      })
      const flow = await createFlowWithStepsService({
        user,
        name: 'Send Mode Pipe',
        traceId: 'trace-send-mode',
        steps: [
          {
            appKey: 'formsg',
            key: 'newSubmission',
            type: 'trigger',
            position: 1,
          },
          {
            appKey: 'postman',
            key: 'sendTransactionalEmail',
            type: 'action',
            position: 2,
          },
        ],
      })
      const actionStep = flow.steps.find((s) => s.type === 'action')
      if (!actionStep) {
        throw new Error('Expected the pipe to have an action step')
      }
      return { user, flowId: flow.id, stepId: actionStep.id }
    }

    afterEach(() => {
      vi.restoreAllMocks()
    })

    it('logs a send mode the AI builder sets on a new step', async () => {
      const { user, flowId, stepId } = await createPostmanStep()
      const logs = spyOnLogger()

      await updateStepParametersService({
        user,
        pipeId: flowId,
        stepId,
        parameters: { sendMode: 'individual' },
      })

      await vi.waitFor(() =>
        expect(logs.info).toHaveBeenCalledWith(
          'Postman step send mode changed',
          expect.objectContaining({
            from: 'combined',
            to: 'individual',
            source: 'ai_builder',
            stepId,
            hasRealRun: false,
          }),
        ),
      )
    })

    it('does not log when the AI builder leaves the send mode unset', async () => {
      const { user, flowId, stepId } = await createPostmanStep()
      const logs = spyOnLogger()

      await updateStepParametersService({
        user,
        pipeId: flowId,
        stepId,
        parameters: { subject: 'Hello' },
      })

      expect(logs.info).not.toHaveBeenCalledWith(
        'Postman step send mode changed',
        expect.anything(),
      )
    })
  })

  it('throws if the step does not belong to the requesting user', async () => {
    const owner = await User.query().insertAndFetch({
      id: randomUUID(),
      email: `owner-${randomUUID()}@example.com`,
    })

    const intruder = await User.query().insertAndFetch({
      id: randomUUID(),
      email: `intruder-${randomUUID()}@example.com`,
    })

    const flow = await createFlowWithStepsService({
      user: owner,
      name: 'Owned Pipe',
      steps: [
        {
          appKey: 'formsg',
          key: 'newSubmission',
          type: 'trigger',
          position: 1,
        },
        {
          appKey: 'postman',
          key: 'sendTransactionalEmail',
          type: 'action',
          position: 2,
        },
      ],
      traceId: 'trace-access-3',
    })

    const actionStep = flow.steps.find((s) => s.type === 'action')
    expect(actionStep).toBeDefined()

    await expect(
      updateStepParametersService({
        user: intruder,
        pipeId: flow.id,
        stepId: actionStep!.id,
        parameters: { subject: 'Hack' },
      }),
    ).rejects.toThrow('Step not found')
  })

  it('throws if the stepId does not belong to the given pipeId', async () => {
    const user = await User.query().insertAndFetch({
      id: randomUUID(),
      email: `mismatch-${randomUUID()}@example.com`,
    })

    const flow = await createFlowWithStepsService({
      user,
      name: 'Mismatch Pipe',
      steps: [
        {
          appKey: 'formsg',
          key: 'newSubmission',
          type: 'trigger',
          position: 1,
        },
      ],
      traceId: 'trace-mismatch-4',
    })

    const triggerStep = flow.steps[0]
    expect(triggerStep).toBeDefined()

    await expect(
      updateStepParametersService({
        user,
        pipeId: randomUUID(), // wrong pipe ID
        stepId: triggerStep.id,
        parameters: {},
      }),
    ).rejects.toThrow('Step not found')
  })

  describe('step definition checks', () => {
    const addActionStep = async (appKey: string, key: string) => {
      const user = await User.query().insertAndFetch({
        id: randomUUID(),
        email: `update-params-definition-${randomUUID()}@example.com`,
      })

      const flow = await createFlowWithStepsService({
        user,
        name: 'Definition Pipe',
        steps: [
          {
            appKey: 'formsg',
            key: 'newSubmission',
            type: 'trigger',
            position: 1,
          },
        ],
        traceId: 'trace-definition',
      })

      const step = await Step.query().insertAndFetch({
        flowId: flow.id,
        type: 'action',
        appKey,
        key,
        position: 2,
        parameters: { original: true },
      })

      return { user, flow, step }
    }

    it('rejects a hidden MRF stage action and leaves its parameters alone', async () => {
      const { user, flow, step } = await addActionStep(
        'formsg',
        'mrfSubmission',
      )

      await expect(
        updateStepParametersService({
          user,
          pipeId: flow.id,
          stepId: step.id,
          parameters: {},
        }),
      ).rejects.toThrow('Action can only be updated by system')

      const reloaded = await Step.query().findById(step.id)
      expect(reloaded?.parameters).toStrictEqual({ original: true })
    })

    it('rejects a step whose key is not in the app registry', async () => {
      const { user, flow, step } = await addActionStep(
        'postman',
        'noSuchAction',
      )

      await expect(
        updateStepParametersService({
          user,
          pipeId: flow.id,
          stepId: step.id,
          parameters: {},
        }),
      ).rejects.toThrow('No such trigger or action')
    })

    it('rejects a step whose app is not in the registry', async () => {
      const { user, flow, step } = await addActionStep('noSuchApp', 'forEach')

      await expect(
        updateStepParametersService({
          user,
          pipeId: flow.id,
          stepId: step.id,
          parameters: {},
        }),
      ).rejects.toThrow('No such trigger or action')
    })

    it("runs the action's own parameter validation", async () => {
      const { user, flow, step } = await addActionStep('toolbox', 'forEach')

      await expect(
        updateStepParametersService({
          user,
          pipeId: flow.id,
          stepId: step.id,
          parameters: { items: 'not a variable' },
        }),
      ).rejects.toBeInstanceOf(BadUserInputError)
    })
  })

  it('merges parameters across repeated calls instead of overwriting', async () => {
    const user = await User.query().insertAndFetch({
      id: randomUUID(),
      email: `update-params-merge-${randomUUID()}@example.com`,
    })

    const flow = await createFlowWithStepsService({
      user,
      name: 'Merge Test Pipe',
      steps: [
        {
          appKey: 'formsg',
          key: 'newSubmission',
          type: 'trigger',
          position: 1,
        },
        {
          appKey: 'postman',
          key: 'sendTransactionalEmail',
          type: 'action',
          position: 2,
        },
      ],
      traceId: 'trace-merge-1',
    })

    const actionStep = flow.steps.find((s) => s.type === 'action')
    expect(actionStep).toBeDefined()

    // First call: set subject
    await updateStepParametersService({
      user,
      pipeId: flow.id,
      stepId: actionStep!.id,
      parameters: { subject: 'Hello world' },
    })

    // Second call: set destinationEmail — must not wipe out subject
    const result = await updateStepParametersService({
      user,
      pipeId: flow.id,
      stepId: actionStep!.id,
      parameters: { destinationEmail: ['a@b.com'] },
    })

    expect(result.step.parameters).toMatchObject({
      subject: 'Hello world',
      destinationEmail: ['a@b.com'],
    })
  })

  it('records update_step_parameters once per traceId', async () => {
    const user = await User.query().insertAndFetch({
      id: randomUUID(),
      email: `update-params-stamp-${randomUUID()}@example.com`,
    })

    const flow = await createFlowWithStepsService({
      user,
      name: 'Stamp Update Pipe',
      steps: [
        {
          appKey: 'formsg',
          key: 'newSubmission',
          type: 'trigger',
          position: 1,
        },
        {
          appKey: 'postman',
          key: 'sendTransactionalEmail',
          type: 'action',
          position: 2,
        },
      ],
      traceId: 'trace-create',
    })

    const actionStep = flow.steps.find((s) => s.type === 'action')
    expect(actionStep).toBeDefined()

    const first = await updateStepParametersService({
      user,
      pipeId: flow.id,
      stepId: actionStep!.id,
      parameters: { subject: 'Hello' },
      traceId: 'trace-update',
    })

    expect(first.step.config.aiBuilderConfig).toStrictEqual([
      {
        traceId: 'trace-create',
        tool: 'create_pipe',
      },
      {
        traceId: 'trace-update',
        tool: 'update_step_parameters',
      },
    ])

    const second = await updateStepParametersService({
      user,
      pipeId: flow.id,
      stepId: actionStep!.id,
      parameters: { destinationEmail: ['a@b.com'] },
      traceId: 'trace-update',
    })

    expect(second.step.config.aiBuilderConfig).toStrictEqual(
      first.step.config.aiBuilderConfig,
    )

    const laterSession = await updateStepParametersService({
      user,
      pipeId: flow.id,
      stepId: actionStep!.id,
      parameters: { subject: 'Later' },
      traceId: 'trace-update-2',
    })

    expect(laterSession.step.config.aiBuilderConfig).toStrictEqual([
      {
        traceId: 'trace-create',
        tool: 'create_pipe',
      },
      {
        traceId: 'trace-update',
        tool: 'update_step_parameters',
      },
      {
        traceId: 'trace-update-2',
        tool: 'update_step_parameters',
      },
    ])
  })

  it('does not stamp update_step_parameters without a traceId', async () => {
    const user = await User.query().insertAndFetch({
      id: randomUUID(),
      email: `update-params-nolog-${randomUUID()}@example.com`,
    })

    const flow = await createFlowWithStepsService({
      user,
      name: 'No Stamp Update Pipe',
      steps: [
        {
          appKey: 'formsg',
          key: 'newSubmission',
          type: 'trigger',
          position: 1,
        },
        {
          appKey: 'postman',
          key: 'sendTransactionalEmail',
          type: 'action',
          position: 2,
        },
      ],
      traceId: 'trace-create',
    })

    const actionStep = flow.steps.find((s) => s.type === 'action')

    const result = await updateStepParametersService({
      user,
      pipeId: flow.id,
      stepId: actionStep!.id,
      parameters: { subject: 'Hello' },
    })

    expect(result.step.config.aiBuilderConfig).toStrictEqual([
      {
        traceId: 'trace-create',
        tool: 'create_pipe',
      },
    ])
  })

  it('sets connectionId on the step when a valid connection is provided', async () => {
    const user = await User.query().insertAndFetch({
      id: randomUUID(),
      email: `conn-assign-${randomUUID()}@example.com`,
    })

    const flow = await createFlowWithStepsService({
      user,
      name: 'Connection Assign Pipe',
      steps: [
        {
          appKey: 'formsg',
          key: 'newSubmission',
          type: 'trigger',
          position: 1,
        },
        {
          appKey: 'postman',
          key: 'sendTransactionalEmail',
          type: 'action',
          position: 2,
        },
      ],
      traceId: 'trace-conn-assign',
    })

    const actionStep = flow.steps.find((s) => s.type === 'action')
    expect(actionStep).toBeDefined()

    const connection = await Connection.query().insertAndFetch({
      id: randomUUID(),
      key: 'postman', // matches actionStep.appKey
      userId: user.id,
      verified: true,
      draft: false,
      formattedData: {},
    })

    const result = await updateStepParametersService({
      user,
      pipeId: flow.id,
      stepId: actionStep!.id,
      parameters: { subject: 'Hello' },
      connectionId: connection.id,
    })

    expect(result.step.connectionId).toBe(connection.id)
  })

  it('throws when the connection belongs to another user', async () => {
    const owner = await User.query().insertAndFetch({
      id: randomUUID(),
      email: `owner-conn-${randomUUID()}@example.com`,
    })

    const intruder = await User.query().insertAndFetch({
      id: randomUUID(),
      email: `intruder-conn-${randomUUID()}@example.com`,
    })

    const flow = await createFlowWithStepsService({
      user: owner,
      name: 'Owned Pipe Conn',
      steps: [
        {
          appKey: 'formsg',
          key: 'newSubmission',
          type: 'trigger',
          position: 1,
        },
        {
          appKey: 'postman',
          key: 'sendTransactionalEmail',
          type: 'action',
          position: 2,
        },
      ],
      traceId: 'trace-intruder-conn',
    })

    const actionStep = flow.steps.find((s) => s.type === 'action')
    expect(actionStep).toBeDefined()

    // connection belongs to owner, not intruder
    const connection = await Connection.query().insertAndFetch({
      id: randomUUID(),
      key: 'postman',
      userId: owner.id,
      verified: true,
      draft: false,
      formattedData: {},
    })

    await expect(
      updateStepParametersService({
        user: intruder,
        pipeId: flow.id,
        stepId: actionStep!.id,
        parameters: {},
        connectionId: connection.id,
      }),
    ).rejects.toThrow('Step not found') // access denied at step level before connection check
  })

  it("throws when the connection's app does not match the step's app", async () => {
    const user = await User.query().insertAndFetch({
      id: randomUUID(),
      email: `app-mismatch-${randomUUID()}@example.com`,
    })

    const flow = await createFlowWithStepsService({
      user,
      name: 'App Mismatch Pipe',
      steps: [
        {
          appKey: 'formsg',
          key: 'newSubmission',
          type: 'trigger',
          position: 1,
        },
        {
          appKey: 'postman',
          key: 'sendTransactionalEmail',
          type: 'action',
          position: 2,
        },
      ],
      traceId: 'trace-app-mismatch',
    })

    const actionStep = flow.steps.find((s) => s.type === 'action')
    expect(actionStep).toBeDefined()

    // connection is for 'slack', but step is 'postman'
    const connection = await Connection.query().insertAndFetch({
      id: randomUUID(),
      key: 'slack',
      userId: user.id,
      verified: true,
      formattedData: {},
      draft: false,
    })

    await expect(
      updateStepParametersService({
        user,
        pipeId: flow.id,
        stepId: actionStep!.id,
        parameters: {},
        connectionId: connection.id,
      }),
    ).rejects.toThrow(
      "Connection app 'slack' does not match step app 'postman'",
    )
  })

  it('throws when the connection does not exist', async () => {
    const user = await User.query().insertAndFetch({
      id: randomUUID(),
      email: `conn-notfound-${randomUUID()}@example.com`,
    })

    const flow = await createFlowWithStepsService({
      user,
      name: 'Conn Not Found Pipe',
      steps: [
        {
          appKey: 'formsg',
          key: 'newSubmission',
          type: 'trigger',
          position: 1,
        },
        {
          appKey: 'postman',
          key: 'sendTransactionalEmail',
          type: 'action',
          position: 2,
        },
      ],
      traceId: 'trace-conn-notfound',
    })

    const actionStep = flow.steps.find((s) => s.type === 'action')
    expect(actionStep).toBeDefined()

    await expect(
      updateStepParametersService({
        user,
        pipeId: flow.id,
        stepId: actionStep!.id,
        parameters: {},
        connectionId: randomUUID(), // does not exist
      }),
    ).rejects.toThrow('Connection not found')
  })

  it('throws when a collaborator tries to assign a connection they do not own', async () => {
    const owner = await User.query().insertAndFetch({
      id: randomUUID(),
      email: `collab-owner-${randomUUID()}@example.com`,
    })

    const collaborator = await User.query().insertAndFetch({
      id: randomUUID(),
      email: `collab-editor-${randomUUID()}@example.com`,
    })

    const flow = await createFlowWithStepsService({
      user: owner,
      name: 'Collab Conn IDOR Pipe',
      steps: [
        {
          appKey: 'formsg',
          key: 'newSubmission',
          type: 'trigger',
          position: 1,
        },
        {
          appKey: 'postman',
          key: 'sendTransactionalEmail',
          type: 'action',
          position: 2,
        },
      ],
      traceId: 'trace-collab-idor',
    })

    await FlowCollaborator.query().insert({
      flowId: flow.id,
      userId: collaborator.id,
      role: 'editor',
      updatedBy: owner.id,
    })
    const actionStep = flow.steps.find((s) => s.type === 'action')
    expect(actionStep).toBeDefined()

    // connection owned by owner, not linked to any shared flow
    const ownerConnection = await Connection.query().insertAndFetch({
      id: randomUUID(),
      key: 'postman',
      userId: owner.id,
      verified: true,
      draft: false,
      formattedData: {},
    })

    await expect(
      updateStepParametersService({
        user: collaborator,
        pipeId: flow.id,
        stepId: actionStep!.id,
        parameters: {},
        connectionId: ownerConnection.id,
      }),
    ).rejects.toThrow('Connection not found')
  })

  describe('connection ownership', () => {
    let owner: User
    let editor: User
    let pipeId: string
    let stepId: string

    async function insertPostmanConnection(userId: string) {
      return Connection.query().insertAndFetch({
        id: randomUUID(),
        key: 'postman',
        userId,
        verified: true,
        draft: false,
        formattedData: {},
      })
    }

    beforeEach(async () => {
      owner = await User.query().insertAndFetch({
        id: randomUUID(),
        email: `ownership-owner-${randomUUID()}@example.com`,
      })
      editor = await User.query().insertAndFetch({
        id: randomUUID(),
        email: `ownership-editor-${randomUUID()}@example.com`,
      })

      const flow = await createFlowWithStepsService({
        user: owner,
        name: 'Connection Ownership Pipe',
        steps: [
          {
            appKey: 'formsg',
            key: 'newSubmission',
            type: 'trigger',
            position: 1,
          },
          {
            appKey: 'postman',
            key: 'sendTransactionalEmail',
            type: 'action',
            position: 2,
          },
        ],
        traceId: 'trace-connection-ownership',
      })

      await FlowCollaborator.query().insert({
        flowId: flow.id,
        userId: editor.id,
        role: 'editor',
        updatedBy: owner.id,
      })
      pipeId = flow.id
      stepId = flow.steps.find((s) => s.type === 'action')!.id
    })

    it("attaches the owner's own connection", async () => {
      const connection = await insertPostmanConnection(owner.id)

      const result = await updateStepParametersService({
        user: owner,
        pipeId,
        stepId,
        parameters: {},
        connectionId: connection.id,
      })

      expect(result.step.connectionId).toBe(connection.id)
      expect((await Step.query().findById(stepId))!.connectionId).toBe(
        connection.id,
      )
    })

    it("rejects the editor's own connection", async () => {
      const connection = await insertPostmanConnection(editor.id)

      await expect(
        updateStepParametersService({
          user: editor,
          pipeId,
          stepId,
          parameters: {},
          connectionId: connection.id,
        }),
      ).rejects.toThrow('Connection not found')
      expect((await Step.query().findById(stepId))!.connectionId).toBeNull()
    })

    it('attaches a connection shared to the pipe', async () => {
      const connection = await insertPostmanConnection(owner.id)
      await FlowConnections.addFlowConnection({
        flowId: pipeId,
        connectionId: connection.id,
        addedBy: owner.id,
        connectionType: 'connection',
      })

      const result = await updateStepParametersService({
        user: editor,
        pipeId,
        stepId,
        parameters: {},
        connectionId: connection.id,
      })

      expect(result.step.connectionId).toBe(connection.id)
    })

    it("rejects a stranger's connection with the plain not-found message", async () => {
      const stranger = await User.query().insertAndFetch({
        id: randomUUID(),
        email: `ownership-stranger-${randomUUID()}@example.com`,
      })

      const connection = await insertPostmanConnection(stranger.id)

      const error = await updateStepParametersService({
        user: owner,
        pipeId,
        stepId,
        parameters: {},
        connectionId: connection.id,
      }).catch((e: unknown) => e)

      expect(error).toBeInstanceOf(Error)
      expect(error).not.toBeInstanceOf(NotFoundError)
      expect((error as Error).message).toBe('Connection not found')
      expect((await Step.query().findById(stepId))!.connectionId).toBeNull()
    })
  })
})

describe('connection registration for FormSG (per-step)', () => {
  let user: User
  let triggerStepId: string
  let pipeId: string
  let connectionId: string

  beforeEach(async () => {
    mocks.verifyConnectionRegistrationService.mockReset()
    mocks.registerConnectionService.mockReset()
    mocks.fetchFormSchema.mockReset()

    user = await User.query().insertAndFetch({
      id: randomUUID(),
      email: `formsg-reg-${randomUUID()}@example.com`,
    })

    const flow = await createFlowWithStepsService({
      user,
      name: 'FormSG Reg Test',
      steps: [
        {
          appKey: 'formsg',
          key: 'newSubmission',
          type: 'trigger',
          position: 1,
        },
        {
          appKey: 'postman',
          key: 'sendTransactionalEmail',
          type: 'action',
          position: 2,
        },
      ],
      traceId: 'trace-formsg-reg',
    })

    pipeId = flow.id
    triggerStepId = flow.steps[0].id

    const connection = await Connection.query().insertAndFetch({
      id: randomUUID(),
      key: 'formsg',
      userId: user.id,
      verified: true,
      draft: false,
      formattedData: { formId: 'https://form.gov.sg/abc123abc123abc123abc123' },
    })

    connectionId = connection.id
  })

  it('VERIFIED: persists connectionId without re-registering', async () => {
    mocks.verifyConnectionRegistrationService.mockResolvedValue({
      status: 'VERIFIED',
    })

    const result = await updateStepParametersService({
      user,
      pipeId,
      stepId: triggerStepId,
      parameters: {},
      connectionId,
    })

    expect(result.connectionRegistered).toBe(true)
    expect(result.step.connectionId).toBe(connectionId)
    expect(mocks.registerConnectionService).not.toHaveBeenCalled()

    const dbStep = await Step.query().findById(triggerStepId)
    expect(dbStep?.connectionId).toBe(connectionId)
  })

  it('UNREGISTERED: auto-registers and marks connectionRegistered', async () => {
    mocks.verifyConnectionRegistrationService.mockResolvedValue({
      status: 'UNREGISTERED',
    })
    mocks.registerConnectionService.mockResolvedValue({
      registered: true,
      message: 'ok',
    })

    const result = await updateStepParametersService({
      user,
      pipeId,
      stepId: triggerStepId,
      parameters: {},
      connectionId,
    })

    expect(result.connectionRegistered).toBe(true)
    expect(result.step.connectionId).toBe(connectionId)
    expect(mocks.registerConnectionService).toHaveBeenCalledWith(
      user,
      triggerStepId,
      connectionId,
    )
  })

  it('ANOTHER_ENDPOINT: sets connectionConflict, does NOT persist connectionId, returns formFields', async () => {
    const conflictMsg =
      'The form is currently connected to a different endpoint.'

    mocks.verifyConnectionRegistrationService.mockResolvedValue({
      status: 'ANOTHER_ENDPOINT',
      message: conflictMsg,
    })
    mocks.fetchFormSchema.mockResolvedValue({
      form: {
        form_fields: [
          { _id: 'field-1', title: 'Applicant name', fieldType: 'textfield' },
        ],
      },
    })

    const result = await updateStepParametersService({
      user,
      pipeId,
      stepId: triggerStepId,
      parameters: {},
      connectionId,
    })

    expect(result.connectionConflict).toBe(true)
    expect(result.connectionConflictMessage).toBe(conflictMsg)
    expect(result.step.connectionId).toBeNull()
    expect(result.formFields).toStrictEqual([
      { id: 'field-1', title: 'Applicant name', fieldType: 'textfield' },
    ])

    const dbStep = await Step.query().findById(triggerStepId)
    expect(dbStep?.connectionId).toBeNull()
  })

  it('ANOTHER_PIPE: sets connectionConflict, does NOT persist connectionId', async () => {
    const conflictMsg = 'The form is being used in another pipe.'
    mocks.verifyConnectionRegistrationService.mockResolvedValue({
      status: 'ANOTHER_PIPE',
      message: conflictMsg,
    })
    mocks.fetchFormSchema.mockResolvedValue({ form: { form_fields: [] } })

    const result = await updateStepParametersService({
      user,
      pipeId,
      stepId: triggerStepId,
      parameters: {},
      connectionId,
    })

    expect(result.connectionConflict).toBe(true)
    expect(result.connectionConflictMessage).toBe(conflictMsg)
    expect(result.step.connectionId).toBeNull()
  })

  it('verify throws: sets connectionError, does NOT persist connectionId, returns formFields', async () => {
    mocks.verifyConnectionRegistrationService.mockRejectedValue(
      new Error("We couldn't verify your form connection"),
    )
    mocks.fetchFormSchema.mockResolvedValue({
      form: {
        form_fields: [{ _id: 'field-2', title: 'Email', fieldType: 'email' }],
      },
    })

    const result = await updateStepParametersService({
      user,
      pipeId,
      stepId: triggerStepId,
      parameters: {},
      connectionId,
    })

    expect(result.connectionError).toContain("We couldn't verify")
    expect(result.step.connectionId).toBeNull()
    expect(result.formFields).toStrictEqual([
      { id: 'field-2', title: 'Email', fieldType: 'email' },
    ])

    const dbStep = await Step.query().findById(triggerStepId)
    expect(dbStep?.connectionId).toBeNull()
  })
})

describe('connection registration for M365-Excel (global)', () => {
  let user: User
  let actionStepId: string
  let pipeId: string
  let connectionId: string

  beforeEach(async () => {
    mocks.verifyConnectionRegistrationService.mockReset()
    mocks.registerConnectionService.mockReset()

    user = await User.query().insertAndFetch({
      id: randomUUID(),
      email: `m365-reg-${randomUUID()}@example.com`,
    })

    const connection = await Connection.query().insertAndFetch({
      id: randomUUID(),
      key: 'm365-excel',
      userId: user.id,
      verified: true,
      draft: false,
      formattedData: {},
    })

    connectionId = connection.id

    const flow = await createFlowWithStepsService({
      user,
      name: 'M365 Reg Test',
      steps: [
        {
          appKey: 'formsg',
          key: 'newSubmission',
          type: 'trigger',
          position: 1,
        },
        {
          appKey: 'm365-excel',
          key: 'createTableRow',
          type: 'action',
          position: 2,
        },
      ],
      traceId: 'trace-m365-reg',
    })

    pipeId = flow.id
    actionStepId = flow.steps[1].id
  })

  it('folder not created: auto-registers, sets connectionId', async () => {
    mocks.verifyConnectionRegistrationService.mockResolvedValue({
      status: 'UNREGISTERED',
    })
    mocks.registerConnectionService.mockResolvedValue({
      registered: true,
      message: 'ok',
    })

    const result = await updateStepParametersService({
      user,
      pipeId,
      stepId: actionStepId,
      parameters: {},
      connectionId,
    })

    expect(result.connectionRegistered).toBe(true)
    expect(result.step.connectionId).toBe(connectionId)
    expect(mocks.registerConnectionService).toHaveBeenCalledWith(
      user,
      actionStepId,
      connectionId,
    )
  })

  it('folder already exists: skips register, persists connectionId directly', async () => {
    mocks.verifyConnectionRegistrationService.mockResolvedValue({
      status: 'VERIFIED',
    })

    const result = await updateStepParametersService({
      user,
      pipeId,
      stepId: actionStepId,
      parameters: {},
      connectionId,
    })

    expect(result.connectionRegistered).toBe(true)
    expect(result.step.connectionId).toBe(connectionId)
    expect(mocks.registerConnectionService).not.toHaveBeenCalled()

    const dbStep = await Step.query().findById(actionStepId)
    expect(dbStep?.connectionId).toBe(connectionId)
  })

  it('registration fails: sets connectionError, does not persist connectionId', async () => {
    mocks.verifyConnectionRegistrationService.mockRejectedValue(
      new Error('M365 folder creation failed'),
    )

    const result = await updateStepParametersService({
      user,
      pipeId,
      stepId: actionStepId,
      parameters: {},
      connectionId,
    })

    expect(result.connectionError).toContain('M365 folder creation failed')
    expect(result.step.connectionId).toBeNull()

    const dbStep = await Step.query().findById(actionStepId)
    expect(dbStep?.connectionId).toBeNull()
  })
})

describe('no connectionRegistrationType — connectionId set directly', () => {
  it('sets connectionId without any registration service calls', async () => {
    const user = await User.query().insertAndFetch({
      id: randomUUID(),
      email: `direct-conn-${randomUUID()}@example.com`,
    })

    const flow = await createFlowWithStepsService({
      user,
      name: 'Direct Conn Test',
      steps: [
        {
          appKey: 'formsg',
          key: 'newSubmission',
          type: 'trigger',
          position: 1,
        },
        {
          appKey: 'postman',
          key: 'sendTransactionalEmail',
          type: 'action',
          position: 2,
        },
      ],
      traceId: 'trace-direct',
    })

    const connection = await Connection.query().insertAndFetch({
      id: randomUUID(),
      key: 'postman',
      userId: user.id,
      verified: true,
      draft: false,
      formattedData: {},
    })

    const actionStep = flow.steps.find((s) => s.type === 'action')!

    const result = await updateStepParametersService({
      user,
      pipeId: flow.id,
      stepId: actionStep!.id,
      parameters: { subject: 'Hello' },
      connectionId: connection.id,
    })

    expect(result.connectionRegistered).toBeUndefined()
    expect(result.connectionConflict).toBeUndefined()
    expect(result.connectionError).toBeUndefined()
    expect(result.step.connectionId).toBe(connection.id)
    expect(mocks.verifyConnectionRegistrationService).not.toHaveBeenCalled()
    expect(mocks.registerConnectionService).not.toHaveBeenCalled()

    const dbStep = await Step.query().findById(actionStep.id)
    expect(dbStep?.connectionId).toBe(connection.id)
  })
})
