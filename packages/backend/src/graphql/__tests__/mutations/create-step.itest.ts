import { randomUUID } from 'node:crypto'

import type { IJSONObject, IStepConfig } from '@plumber/types'
import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import type { Request, Response } from 'express'
import { NotFoundError } from 'objection'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import apps from '@/apps'
import { BadUserInputError } from '@/errors/graphql-errors'
import createStep from '@/graphql/mutations/create-step'
import logger from '@/helpers/logger'
import type Connection from '@/models/connection'
import Flow from '@/models/flow'
import FlowConnections from '@/models/flow-connections'
import Step from '@/models/step'
import User from '@/models/user'
import type Context from '@/types/express/context'

import { generateMockCollaborator, generateMockUser } from './flow.mock'

const REFRESH_PIPE_MESSAGE =
  'This Pipe has been edited by another user. Please refresh the page to see the latest changes and try again.'

// The resolver returns the Step model, but its GraphQL type omits model-only fields.
const asStepModel = (step: unknown): Step => fromAny(step)

describe('createStep mutation integration tests', async () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  let testFlow: Flow
  let existingSteps: Step[]
  let context: Context
  let owner: User
  let editor: User
  let viewer: User
  let nonCollaborator: User
  let testConnection: Connection
  let testFlowTimestampString: string

  let genericNewStepParams: {
    input: {
      flow: { id: string; updatedAt: string }
      previousStep: { id: string }
      key: string
      appKey: string
      parameters: IJSONObject
    }
  }

  // Clean up (and seed) database before each test.
  beforeEach(async () => {
    vi.resetAllMocks()

    // Clear out all rows. Adjust deletion order if using foreign keys.
    await FlowConnections.query().delete()
    await Step.query().delete()
    await Flow.query().delete()

    const testUser = await User.query().findOne({ email: 'tester@open.gov.sg' })
    context = {
      req: null as unknown as Request,
      currentUser: testUser!,
      res: null as unknown as Response,
      isAdminOperation: false,
    }
    owner = testUser!

    // Create a test connection
    testConnection = await testUser!
      .$relatedQuery('connections')
      .insertAndFetch({
        key: 'postman',
        formattedData: { test: 'data' },
        verified: true,
        draft: false,
      })

    // Create a flow associated with the test user.
    testFlow = await testUser!.$relatedQuery('flows').insertAndFetch({
      name: 'Test Flow',
      // additional flow properties as needed
      updatedBy: owner.id,
    })
    testFlowTimestampString = String(new Date(testFlow.updatedAt).getTime())

    // Mock the patchLastUpdated method to return proper flow data
    vi.spyOn(Flow.prototype, 'patchLastUpdated').mockResolvedValue(
      fromPartial({
        ...testFlow,
        updatedAt: testFlow.updatedAt,
      }),
    )

    editor = await generateMockUser('editor')
    viewer = await generateMockUser('viewer')
    nonCollaborator = await generateMockUser('nonCollaborator')

    await generateMockCollaborator(testFlow.id, editor.id, owner.id, 'editor')
    await generateMockCollaborator(testFlow.id, viewer.id, owner.id, 'viewer')
    await FlowConnections.addFlowConnection({
      flowId: testFlow.id,
      connectionId: testConnection.id,
      addedBy: owner.id,
      connectionType: 'connection',
    })

    // Create a "previous" step in the flow with position 1.
    existingSteps = await testFlow.$relatedQuery('steps').insertAndFetch([
      {
        key: 'newSubmission',
        appKey: 'formsg',
        type: 'trigger',
        position: 1,
        parameters: { foo: 'bar' },
      },
      {
        key: 'key',
        appKey: 'appKey',
        type: 'action',
        position: 2,
        connectionId: testConnection.id,
        parameters: {},
      },
      {
        key: 'key',
        appKey: 'appKey',
        type: 'action',
        position: 3,
        parameters: {},
      },
    ])

    genericNewStepParams = {
      input: {
        flow: {
          id: testFlow.id,
          updatedAt: testFlowTimestampString,
        },
        previousStep: { id: existingSteps[0].id },
        key: 'sendTransactionalEmail',
        appKey: 'postman',
        parameters: { newParam: 'value' },
      },
    }
  })

  it('creates a new step correctly and shift later steps down', async () => {
    const params = {
      input: {
        flow: {
          id: testFlow.id,
          updatedAt: testFlowTimestampString,
        },
        previousStep: { id: existingSteps[0].id },
        key: 'sendMessage',
        appKey: 'telegram-bot',
        parameters: { newParam: 'value' },
      },
    }

    const newStep = await createStep({}, params, context)

    // Ensure the new step is returned as expected.
    expect(newStep).toBeDefined()
    expect(newStep!.type).toBe('action')
    expect(newStep!.key).toBe('sendMessage')
    expect(newStep!.appKey).toBe('telegram-bot')
    // New step's position should be previousStep.position + 1.
    expect(newStep!.position).toBe(existingSteps[0].position + 1)

    // Verify overall that there are three steps related to the flow.
    const steps = await testFlow
      .$relatedQuery('steps')
      .orderBy('position', 'asc')

    expect(steps).toHaveLength(4)
    expect(steps.map((step) => step.id)).toStrictEqual([
      existingSteps[0].id,
      newStep!.id,
      existingSteps[1].id,
      existingSteps[2].id,
    ])
    // Also, check the ordering.
    expect(steps.map((step) => step.position)).toStrictEqual([1, 2, 3, 4])
  })

  it('should not shift steps if the previous step is the last step', async () => {
    const params = {
      input: {
        flow: {
          id: testFlow.id,
          updatedAt: testFlowTimestampString,
        },
        previousStep: { id: existingSteps[2].id },
      },
    }

    const newStep = await createStep({}, params, context)

    expect(newStep).toBeDefined()
    expect(newStep!.position).toBe(existingSteps[2].position + 1)

    const steps = await testFlow
      .$relatedQuery('steps')
      .orderBy('position', 'asc')

    expect(steps).toHaveLength(4)
    expect(steps.map((step) => step.id)).toStrictEqual([
      existingSteps[0].id,
      existingSteps[1].id,
      existingSteps[2].id,
      newStep!.id,
    ])
    // Also, check the ordering.
    expect(steps.map((step) => step.position)).toStrictEqual([1, 2, 3, 4])
  })

  it('should call patchLastUpdated when creating a step', async () => {
    const patchLastUpdatedSpy = vi.spyOn(Flow.prototype, 'patchLastUpdated')

    const params = {
      input: {
        flow: {
          id: testFlow.id,
          updatedAt: testFlowTimestampString,
        },
        previousStep: { id: existingSteps[2].id },
      },
    }

    await createStep({}, params, context)
    expect(patchLastUpdatedSpy).toHaveBeenCalledOnce()
  })

  it('throws an error if the flow does not belong to the current user', async () => {
    // Create another user who does not own the existing flow.
    const otherUser = await User.query().insertAndFetch({
      email: 'other@example.com',
    })

    context.currentUser = otherUser

    const params = {
      input: {
        flow: {
          id: testFlow.id,
          updatedAt: testFlowTimestampString,
        },
        previousStep: { id: existingSteps[0].id },
        key: 'key',
        appKey: 'appKey',
        parameters: {},
      },
    }

    await expect(createStep({}, params, context)).rejects.toThrow()
  })

  it('throws an error if the previous step is not found', async () => {
    const params = {
      input: {
        flow: {
          id: testFlow.id,
          updatedAt: testFlowTimestampString,
        },
        previousStep: { id: 'invalid-id' }, // Non-existent step id
        key: 'sendTransactionalEmail',
        appKey: 'postman',
        parameters: { newParam: 'value' },
      },
    }

    await expect(createStep({}, params, context)).rejects.toThrow()
  })

  describe('step definition checks', () => {
    it.each([
      ['an unknown app', 'no-such-app', 'sendTransactionalEmail'],
      ['an unknown key', 'postman', 'noSuchKey'],
    ])('rejects %s and logs the lookup failure', async (_name, appKey, key) => {
      const loggerSpy = vi.spyOn(logger, 'error')

      const params = {
        input: { ...genericNewStepParams.input, appKey, key },
      }

      const rejection = expect(createStep({}, params, context)).rejects
      await rejection.toThrow(BadUserInputError)
      await rejection.toThrow(/^No such trigger or action$/)
      expect(loggerSpy).toHaveBeenCalledWith({
        event: 'createStep: no such trigger or action',
        appKey,
        key,
      })
      expect(await testFlow.$relatedQuery('steps')).toHaveLength(3)
    })

    it('rejects a hidden action', async () => {
      const params = {
        input: {
          ...genericNewStepParams.input,
          appKey: 'formsg',
          key: 'mrfSubmission',
        },
      }

      const rejection = expect(createStep({}, params, context)).rejects
      await rejection.toThrow(BadUserInputError)
      await rejection.toThrow(/^Action can only be created by system$/)
      expect(await testFlow.$relatedQuery('steps')).toHaveLength(3)
    })
  })

  it('owner can create a new step', async () => {
    const newStep = await createStep({}, genericNewStepParams, context)

    expect(newStep).toBeDefined()
    expect(newStep!.type).toBe('action')
    expect(newStep!.key).toBe('sendTransactionalEmail')
    expect(newStep!.appKey).toBe('postman')
    // New step's position should be previousStep.position + 1.
    expect(newStep!.position).toBe(existingSteps[0].position + 1)
  })

  it('editor can create a new step', async () => {
    context.currentUser = editor
    const newStep = await createStep({}, genericNewStepParams, context)

    expect(newStep).toBeDefined()
    expect(newStep!.type).toBe('action')
    expect(newStep!.key).toBe('sendTransactionalEmail')
    expect(newStep!.appKey).toBe('postman')
    // New step's position should be previousStep.position + 1.
    expect(newStep!.position).toBe(existingSteps[0].position + 1)
  })

  it('editor can create a new step with owner connection', async () => {
    context.currentUser = editor

    const params = {
      input: {
        flow: { id: testFlow.id, updatedAt: testFlowTimestampString },
        previousStep: { id: existingSteps[0].id },
        key: 'sendTransactionalEmail',
        appKey: 'postman',
        parameters: { newParam: 'value' },
        connection: { id: testConnection.id },
        connectionRole: 'owner',
      },
    }

    const newStep = await createStep({}, params, context)
    expect(newStep).toBeDefined()
    expect(newStep!.type).toBe('action')
    expect(newStep!.key).toBe('sendTransactionalEmail')
    expect(newStep!.appKey).toBe('postman')
    expect(newStep!.position).toBe(existingSteps[0].position + 1)
  })

  it('viewer should not be able to create a new step', async () => {
    context.currentUser = viewer
    await expect(createStep({}, genericNewStepParams, context)).rejects.toThrow(
      NotFoundError,
    )
  })

  it('non-collaborator should not be able to create a new step', async () => {
    context.currentUser = nonCollaborator
    await expect(createStep({}, genericNewStepParams, context)).rejects.toThrow(
      NotFoundError,
    )
  })

  it('creates a step with connection and adds flow connection for owner', async () => {
    context.currentUser = owner

    const params = {
      input: {
        flow: {
          id: testFlow.id,
          updatedAt: testFlowTimestampString,
        },
        previousStep: { id: existingSteps[0].id },
        key: 'sendTransactionalEmail',
        appKey: 'postman',
        parameters: { newParam: 'value' },
        connection: { id: testConnection.id },
      },
    }

    const newStep = await createStep({}, params, context)

    expect(newStep).toBeDefined()
    expect(asStepModel(newStep).connectionId).toBe(testConnection.id)

    // Verify flow connection was added
    const flowConnection = await FlowConnections.query().findOne({
      flow_id: testFlow.id,
      connection_id: testConnection.id,
      added_by: owner.id,
    })

    expect(flowConnection).toBeDefined()
  })

  it('throws error when connection does not exist', async () => {
    const params = {
      input: {
        flow: {
          id: testFlow.id,
          updatedAt: testFlowTimestampString,
        },
        previousStep: { id: existingSteps[0].id },
        key: 'sendTransactionalEmail',
        appKey: 'postman',
        parameters: { newParam: 'value' },
        connection: { id: randomUUID() },
      },
    }

    await expect(createStep({}, params, context)).rejects.toThrow(NotFoundError)
  })

  // TODO (kevinkim-ogp): update this test when we allow editors to add their own connections to the Pipe
  it('should not add step if connection is not owned by the owner', async () => {
    context.currentUser = owner

    const editorConnection = await editor
      .$relatedQuery('connections')
      .insertAndFetch({
        key: 'editor-connection',
        formattedData: { test: 'data' },
        verified: true,
        draft: false,
      })

    const params = {
      input: {
        flow: {
          id: testFlow.id,
          updatedAt: testFlowTimestampString,
        },
        previousStep: { id: existingSteps[0].id },
        key: 'sendTransactionalEmail',
        appKey: 'postman',
        parameters: { newParam: 'value' },
        connection: { id: editorConnection.id },
      },
    }

    await expect(createStep({}, params, context)).rejects.toThrow(NotFoundError)
  })

  it('throws error when user does not have access to connection', async () => {
    // Create a connection owned by another user
    const otherUser = await User.query().insertAndFetch({
      email: 'other@example.com',
    })

    const otherUserConnection = await otherUser
      .$relatedQuery('connections')
      .insertAndFetch({
        key: 'other-connection',
        formattedData: { test: 'data' },
        verified: true,
      })

    const params = {
      input: {
        flow: {
          id: testFlow.id,
          updatedAt: testFlowTimestampString,
        },
        previousStep: { id: existingSteps[0].id },
        key: 'sendTransactionalEmail',
        appKey: 'postman',
        parameters: { newParam: 'value' },
        connection: { id: otherUserConnection.id },
      },
    }

    await expect(createStep({}, params, context)).rejects.toThrow(NotFoundError)
  })

  it('creates a step without connection when connection is not provided', async () => {
    const params = {
      input: {
        flow: {
          id: testFlow.id,
          updatedAt: testFlowTimestampString,
        },
        previousStep: { id: existingSteps[0].id },
        key: 'sendTransactionalEmail',
        appKey: 'postman',
        parameters: { newParam: 'value' },
      },
    }

    const newStep = await createStep({}, params, context)

    expect(newStep).toBeDefined()
    expect(asStepModel(newStep).connectionId).toBeNull()
  })

  describe('version assignment', () => {
    it('defaults to version 1 when app has no stepTransformer', async () => {
      // lettersg has no stepTransformer - version should default to 1
      const newStep = await createStep(
        {},
        {
          input: {
            flow: { id: testFlow.id, updatedAt: testFlowTimestampString },
            previousStep: { id: existingSteps[0].id },
            key: 'createLetter',
            appKey: 'lettersg',
            parameters: {},
          },
        },
        context,
      )

      expect(asStepModel(newStep).version).toBe(1)
    })

    it('uses the latest version for an app with a real stepTransformer', async () => {
      // postman pins legacy steps to individual send mode via a v1 → v2 transformer
      const newStep = await createStep(
        {},
        {
          input: {
            flow: { id: testFlow.id, updatedAt: testFlowTimestampString },
            previousStep: { id: existingSteps[0].id },
            key: 'sendTransactionalEmail',
            appKey: 'postman',
            parameters: {},
          },
        },
        context,
      )

      expect(asStepModel(newStep).version).toBe(2)
    })

    it('defaults to version 1 when no appKey is provided', async () => {
      const newStep = await createStep(
        {},
        {
          input: {
            flow: { id: testFlow.id, updatedAt: testFlowTimestampString },
            previousStep: { id: existingSteps[2].id },
          },
        },
        context,
      )

      expect(asStepModel(newStep).version).toBe(1)
    })

    it('uses the version from stepTransformer.getLatestStepVersion when app has a stepTransformer', async () => {
      // m365-excel's getTableRow has one parameter upgrade, so its latest version is 2.
      const getLatestStepVersion = vi.spyOn(
        apps['m365-excel'].stepTransformer!,
        'getLatestStepVersion',
      )

      const newStep = await createStep(
        {},
        {
          input: {
            flow: { id: testFlow.id, updatedAt: testFlowTimestampString },
            previousStep: { id: existingSteps[0].id },
            key: 'getTableRow',
            appKey: 'm365-excel',
            parameters: {},
          },
        },
        context,
      )

      expect(getLatestStepVersion).toHaveBeenCalledWith('getTableRow')
      expect(asStepModel(newStep).version).toBe(2)
    })
  })

  describe('updatedAt and updatedBy validation', () => {
    it('should succeed when input.flow.updatedAt matches flow.updatedAt (timestamp string)', async () => {
      const params = {
        input: {
          flow: {
            id: testFlow.id,
            updatedAt: testFlowTimestampString,
          },
          previousStep: { id: existingSteps[0].id },
          key: 'sendTransactionalEmail',
          appKey: 'postman',
          parameters: { newParam: 'value' },
        },
      }

      const newStep = await createStep({}, params, context)

      expect(newStep).toBeDefined()
      expect(newStep!.key).toBe('sendTransactionalEmail')
    })

    it('should succeed when input.flow.updatedAt is different from flow.updatedAt for same user', async () => {
      const futureTimestamp = (
        new Date(testFlow.updatedAt).getTime() + 1000
      ).toString()

      const params = {
        input: {
          flow: {
            id: testFlow.id,
            updatedAt: futureTimestamp,
          },
          previousStep: { id: existingSteps[0].id },
          key: 'sendTransactionalEmail',
          appKey: 'postman',
          parameters: { newParam: 'value' },
        },
      }

      const newStep = await createStep({}, params, context)

      expect(newStep).toBeDefined()
      expect(newStep!.key).toBe('sendTransactionalEmail')
    })

    it('should throw when input.flow.updatedAt is different from flow.updatedAt for different user', async () => {
      const futureTimestamp = (
        new Date(testFlow.updatedAt).getTime() + 1000
      ).toString()

      context.currentUser = editor

      const params = {
        input: {
          flow: {
            id: testFlow.id,
            updatedAt: futureTimestamp,
          },
          previousStep: { id: existingSteps[0].id },
          key: 'sendTransactionalEmail',
          appKey: 'postman',
          parameters: { newParam: 'value' },
        },
      }

      await expect(createStep({}, params, context)).rejects.toThrow(
        BadUserInputError,
      )
      await expect(createStep({}, params, context)).rejects.toThrow(
        REFRESH_PIPE_MESSAGE,
      )
    })

    it('should throw when input.flow.updatedAt is older than flow.updatedAt for different user', async () => {
      const oldTimestamp = (
        new Date(testFlow.updatedAt).getTime() - 5000
      ).toString()

      context.currentUser = editor

      const params = {
        input: {
          flow: {
            id: testFlow.id,
            updatedAt: oldTimestamp,
          },
          previousStep: { id: existingSteps[0].id },
          key: 'sendTransactionalEmail',
          appKey: 'postman',
          parameters: { newParam: 'value' },
        },
      }

      await expect(createStep({}, params, context)).rejects.toThrow(
        BadUserInputError,
      )
      await expect(createStep({}, params, context)).rejects.toThrow(
        REFRESH_PIPE_MESSAGE,
      )
    })

    it('should not throw when input.flow.updatedAt is an invalid timestamp string', async () => {
      const params = {
        input: {
          flow: {
            id: testFlow.id,
            updatedAt: 'invalid-timestamp',
          },
          previousStep: { id: existingSteps[0].id },
          key: 'sendTransactionalEmail',
          appKey: 'postman',
          parameters: { newParam: 'value' },
        },
      }

      const newStep = await createStep({}, params, context)

      expect(newStep).toBeDefined()
      expect(newStep!.key).toBe('sendTransactionalEmail')
    })
  })

  it('rejects a malformed Tiles tableId as bad input and leaves no step', async () => {
    const params = {
      input: {
        ...genericNewStepParams.input,
        appKey: 'tiles',
        key: 'findMultipleRows',
        parameters: { tableId: 'not-a-uuid' },
      },
    }

    await expect(createStep({}, params, context)).rejects.toThrow(
      BadUserInputError,
    )
    expect(await testFlow.$relatedQuery('steps').resultSize()).toBe(3)
  })

  describe('connection app key', () => {
    let slackConnection: Connection

    beforeEach(async () => {
      slackConnection = await owner
        .$relatedQuery('connections')
        .insertAndFetch({
          key: 'slack',
          formattedData: { screenName: 'Test Slack' },
          verified: true,
          draft: false,
        })
    })

    const createWithSlackConnection = (appKey: string, key: string) =>
      createStep(
        {},
        {
          input: {
            flow: { id: testFlow.id, updatedAt: testFlowTimestampString },
            previousStep: { id: existingSteps[0].id },
            appKey,
            key,
            connection: { id: slackConnection.id },
            parameters: {},
          },
        },
        context,
      )

    it('accepts a connection of the same app', async () => {
      const newStep = await createWithSlackConnection(
        'slack',
        'sendMessageToChannel',
      )

      const stored = await Step.query().findById(newStep!.id!)
      expect(stored?.connectionId).toBe(slackConnection.id)
    })

    it('keeps accepting a legacy connection on an app without auth', async () => {
      const newStep = await createWithSlackConnection(
        'tiles',
        'findMultipleRows',
      )

      const stored = await Step.query().findById(newStep!.id!)
      expect(stored?.connectionId).toBe(slackConnection.id)
    })
  })
})

describe('createStep endStepId write rules', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  let testFlow: Flow
  let owner: User
  let context: Context
  let flowTimestamp: string

  const flowInput = () => ({ id: testFlow.id, updatedAt: flowTimestamp })

  const seedSteps = async (
    specs: {
      key: string | null
      appKey: string | null
      type: 'trigger' | 'action'
      config?: IStepConfig
      parameters?: IJSONObject
    }[],
  ): Promise<Step[]> =>
    testFlow.$relatedQuery('steps').insertAndFetch(
      specs.map((spec, index) => ({
        key: spec.key ?? undefined,
        appKey: spec.appKey ?? undefined,
        type: spec.type,
        position: index + 1,
        parameters: spec.parameters ?? {},
        config: spec.config ?? {},
      })),
    ) as unknown as Promise<Step[]>

  const reload = async (id: string): Promise<Step> =>
    Step.query().findById(id).throwIfNotFound()

  beforeEach(async () => {
    vi.resetAllMocks()
    await FlowConnections.query().delete()
    await Step.query().delete()
    await Flow.query().delete()

    owner = (await User.query().findOne({ email: 'tester@open.gov.sg' }))!
    context = {
      req: null as unknown as Request,
      currentUser: owner,
      res: null as unknown as Response,
      isAdminOperation: false,
    } as unknown as Context

    testFlow = await owner.$relatedQuery('flows').insertAndFetch({
      name: 'endStep Test Flow',
      updatedBy: owner.id,
    })
    flowTimestamp = String(new Date(testFlow.updatedAt).getTime())

    vi.spyOn(Flow.prototype, 'patchLastUpdated').mockResolvedValue(
      fromPartial({
        ...testFlow,
        updatedAt: testFlow.updatedAt,
      }),
    )
  })

  it('rule 1: pins a legacy block when adding after it, and pins unrelated legacy blocks too', async () => {
    const [, ifThenA, stepA, ifThenB, stepB] = await seedSteps([
      { key: 'newSubmission', appKey: 'formsg', type: 'trigger' },
      { key: 'ifThen', appKey: 'toolbox', type: 'action' },
      { key: 'sendTransactionalEmail', appKey: 'postman', type: 'action' },
      { key: 'ifThen', appKey: 'toolbox', type: 'action' },
      { key: 'sendTransactionalEmail', appKey: 'postman', type: 'action' },
    ])

    const newStep = await createStep(
      {},
      {
        input: {
          flow: flowInput(),
          previousStep: { id: stepA.id },
          previousBlockId: ifThenA.id,
          key: 'sendTransactionalEmail',
          appKey: 'postman',
          parameters: {},
        },
      },
      context,
    )

    expect((await reload(ifThenA.id)).config.endStepId).toBe(stepA.id)
    expect((await reload(ifThenB.id)).config.endStepId).toBe(stepB.id)
    expect(newStep!.position).toBe(stepA.position + 1)
    expect(asStepModel(newStep).config.endStepId).toBeUndefined()
  })

  it('rule 1: deletes a leftover V1 blank placeholder before pinning a block reached via add-after-block', async () => {
    const [, ifThenA, blankChild] = await seedSteps([
      { key: 'newSubmission', appKey: 'formsg', type: 'trigger' },
      { key: 'ifThen', appKey: 'toolbox', type: 'action' },
      { key: null, appKey: null, type: 'action' },
    ])

    const newStep = await createStep(
      {},
      {
        input: {
          flow: flowInput(),
          previousStep: { id: blankChild.id },
          previousBlockId: ifThenA.id,
          key: 'sendTransactionalEmail',
          appKey: 'postman',
          parameters: {},
        },
      },
      context,
    )

    // The placeholder is deleted, and the block (having no other member
    // left) self-references instead of absorbing the placeholder as its
    // endStep.
    await expect(reload(blankChild.id)).rejects.toThrow()
    const reloadedIfThenA = await reload(ifThenA.id)
    expect(reloadedIfThenA.config.endStepId).toBe(ifThenA.id)
    expect(newStep!.position).toBe(reloadedIfThenA.position + 1)

    const steps = await testFlow
      .$relatedQuery('steps')
      .orderBy('position', 'asc')

    expect(steps.map((step) => step.position)).toStrictEqual(
      steps.map((_step, index) => index + 1),
    )
  })

  it('rule 1: adds after an explicit block without changing its marker', async () => {
    const seeded = await seedSteps([
      { key: 'newSubmission', appKey: 'formsg', type: 'trigger' },
      { key: 'ifThen', appKey: 'toolbox', type: 'action' },
      { key: 'sendTransactionalEmail', appKey: 'postman', type: 'action' },
      { key: 'sendTransactionalEmail', appKey: 'postman', type: 'action' },
    ])

    const [, ifThenA, stepA, other] = seeded
    await ifThenA.$query().patch({ config: { endStepId: stepA.id } })

    const newStep = await createStep(
      {},
      {
        input: {
          flow: flowInput(),
          previousStep: { id: stepA.id },
          previousBlockId: ifThenA.id,
          key: 'sendTransactionalEmail',
          appKey: 'postman',
          parameters: {},
        },
      },
      context,
    )

    expect((await reload(ifThenA.id)).config.endStepId).toBe(stepA.id)
    expect(newStep!.position).toBe(stepA.position + 1)
    expect((await reload(other.id)).position).toBe(newStep!.position! + 1)
  })

  it('rule 1: rolls back when previousStep is not the block endStep', async () => {
    const seeded = await seedSteps([
      { key: 'newSubmission', appKey: 'formsg', type: 'trigger' },
      { key: 'ifThen', appKey: 'toolbox', type: 'action' },
      { key: 'sendTransactionalEmail', appKey: 'postman', type: 'action' },
      { key: 'sendTransactionalEmail', appKey: 'postman', type: 'action' },
    ])

    const [, ifThenA, stepA, other] = seeded
    await ifThenA.$query().patch({ config: { endStepId: stepA.id } })

    await expect(
      createStep(
        {},
        {
          input: {
            flow: flowInput(),
            previousStep: { id: other.id },
            previousBlockId: ifThenA.id,
            key: 'sendTransactionalEmail',
            appKey: 'postman',
            parameters: {},
          },
        },
        context,
      ),
    ).rejects.toThrow()

    const steps = await testFlow.$relatedQuery('steps')
    expect(steps).toHaveLength(4)
  })

  it('rule 1: rolls back when the block would reach out of its rejection branch', async () => {
    // The derived extent runs past the branch boundary to the end of the flow,
    // so the write must be rejected.
    const seeded = await seedSteps([
      { key: 'newSubmission', appKey: 'formsg', type: 'trigger' },
      {
        key: 'ifThen',
        appKey: 'toolbox',
        type: 'action',
        config: { approval: { branch: 'reject', stepId: 'someApprovalStep' } },
      },
      { key: 'sendTransactionalEmail', appKey: 'postman', type: 'action' },
    ])

    const [, ifThenApproval, stepA] = seeded

    await expect(
      createStep(
        {},
        {
          input: {
            flow: flowInput(),
            previousStep: { id: stepA.id },
            previousBlockId: ifThenApproval.id,
            key: 'sendTransactionalEmail',
            appKey: 'postman',
            parameters: {},
          },
        },
        context,
      ),
    ).rejects.toThrow()

    const steps = await testFlow.$relatedQuery('steps')
    expect(steps).toHaveLength(3)
  })

  it('rule 1: pins a rejection-branch block when adding after it', async () => {
    // ifThenB bounds ifThenA's derived extent to stepA, keeping it inside the
    // branch.
    const rejection = {
      approval: { branch: 'reject' as const, stepId: 'someApprovalStep' },
    }

    const [, , ifThenA, stepA] = await seedSteps([
      { key: 'newSubmission', appKey: 'formsg', type: 'trigger' },
      { key: 'mrfSubmission', appKey: 'formsg', type: 'action' },
      { key: 'ifThen', appKey: 'toolbox', type: 'action', config: rejection },
      {
        key: 'sendTransactionalEmail',
        appKey: 'postman',
        type: 'action',
        config: rejection,
      },
      { key: 'ifThen', appKey: 'toolbox', type: 'action', config: rejection },
    ])

    const newStep = await createStep(
      {},
      {
        input: {
          flow: flowInput(),
          previousStep: { id: stepA.id },
          previousBlockId: ifThenA.id,
          key: 'sendTransactionalEmail',
          appKey: 'postman',
          parameters: {},
          config: rejection,
        },
      },
      context,
    )

    expect((await reload(ifThenA.id)).config.endStepId).toBe(stepA.id)
    expect(newStep!.position).toBe(stepA.position + 1)
    expect(asStepModel(newStep).config.endStepId).toBeUndefined()
  })

  it('rule 2: extends an explicit block on a plain tail-add', async () => {
    const seeded = await seedSteps([
      { key: 'newSubmission', appKey: 'formsg', type: 'trigger' },
      { key: 'ifThen', appKey: 'toolbox', type: 'action' },
      { key: 'sendTransactionalEmail', appKey: 'postman', type: 'action' },
      { key: 'sendTransactionalEmail', appKey: 'postman', type: 'action' },
    ])

    const [, ifThenA, stepA] = seeded
    await ifThenA.$query().patch({ config: { endStepId: stepA.id } })

    const newStep = await createStep(
      {},
      {
        input: {
          flow: flowInput(),
          previousStep: { id: stepA.id },
          key: 'sendTransactionalEmail',
          appKey: 'postman',
          parameters: {},
        },
      },
      context,
    )

    expect((await reload(ifThenA.id)).config.endStepId).toBe(newStep!.id)
  })

  it('rule 2: extends an empty (self-ref) block on the first inside-add', async () => {
    const seeded = await seedSteps([
      { key: 'newSubmission', appKey: 'formsg', type: 'trigger' },
      { key: 'ifThen', appKey: 'toolbox', type: 'action' },
      { key: 'sendTransactionalEmail', appKey: 'postman', type: 'action' },
    ])

    const [, ifThenA] = seeded
    await ifThenA.$query().patch({ config: { endStepId: ifThenA.id } })

    const newStep = await createStep(
      {},
      {
        input: {
          flow: flowInput(),
          previousStep: { id: ifThenA.id },
          key: 'sendTransactionalEmail',
          appKey: 'postman',
          parameters: {},
        },
      },
      context,
    )

    expect((await reload(ifThenA.id)).config.endStepId).toBe(newStep!.id)
  })

  it('rule 2: extends an empty block inside a rejection branch', async () => {
    // Simulates the if-then V2 initializer's empty-block-then-first-child
    // sequence inside a rejection branch.
    const rejection = {
      approval: { branch: 'reject' as const, stepId: 'someApprovalStep' },
    }

    const [, , ifThenA, existing] = await seedSteps([
      { key: 'newSubmission', appKey: 'formsg', type: 'trigger' },
      { key: 'mrfSubmission', appKey: 'formsg', type: 'action' },
      { key: 'ifThen', appKey: 'toolbox', type: 'action', config: rejection },
      {
        key: 'sendTransactionalEmail',
        appKey: 'postman',
        type: 'action',
        config: rejection,
      },
    ])

    await ifThenA.$query().patch({
      config: { ...rejection, endStepId: ifThenA.id },
    })

    const newStep = await createStep(
      {},
      {
        input: {
          flow: flowInput(),
          previousStep: { id: ifThenA.id },
          key: 'sendTransactionalEmail',
          appKey: 'postman',
          parameters: {},
          config: rejection,
        },
      },
      context,
    )

    const block = await reload(ifThenA.id)
    expect(block.config.endStepId).toBe(newStep!.id)
    // IMPORTANT: preserves the approval marker and doesn't swallow the
    // pre-existing step during the pin.
    expect(block.config.approval).toStrictEqual(rejection.approval)
    expect(newStep!.position).toBeLessThan((await reload(existing.id)).position)
  })

  it('rule 2: does NOT extend when the new step is an if-then', async () => {
    const seeded = await seedSteps([
      { key: 'newSubmission', appKey: 'formsg', type: 'trigger' },
      { key: 'ifThen', appKey: 'toolbox', type: 'action' },
      { key: 'sendTransactionalEmail', appKey: 'postman', type: 'action' },
    ])

    const [, ifThenA, stepA] = seeded
    await ifThenA.$query().patch({ config: { endStepId: stepA.id } })

    const newIfThen = await createStep(
      {},
      {
        input: {
          flow: flowInput(),
          previousStep: { id: stepA.id },
          key: 'ifThen',
          appKey: 'toolbox',
          parameters: {},
        },
      },
      context,
    )

    expect((await reload(ifThenA.id)).config.endStepId).toBe(stepA.id)
    expect(asStepModel(newIfThen).config.endStepId).toBeUndefined()
  })

  it('rule 2: no-op for a mid-range insert (endStep stays last by id)', async () => {
    const seeded = await seedSteps([
      { key: 'newSubmission', appKey: 'formsg', type: 'trigger' },
      { key: 'ifThen', appKey: 'toolbox', type: 'action' },
      { key: 'sendTransactionalEmail', appKey: 'postman', type: 'action' },
      { key: 'sendTransactionalEmail', appKey: 'postman', type: 'action' },
      { key: 'sendTransactionalEmail', appKey: 'postman', type: 'action' },
    ])

    const [, ifThenA, stepA, stepB] = seeded
    await ifThenA.$query().patch({ config: { endStepId: stepB.id } })

    await createStep(
      {},
      {
        input: {
          flow: flowInput(),
          previousStep: { id: stepA.id },
          key: 'sendTransactionalEmail',
          appKey: 'postman',
          parameters: {},
        },
      },
      context,
    )

    expect((await reload(ifThenA.id)).config.endStepId).toBe(stepB.id)
  })

  it('rejects a real step id in config.endStepId on create', async () => {
    const seeded = await seedSteps([
      { key: 'newSubmission', appKey: 'formsg', type: 'trigger' },
      { key: 'sendTransactionalEmail', appKey: 'postman', type: 'action' },
    ])

    const [, existing] = seeded

    await expect(
      createStep(
        {},
        {
          input: {
            flow: flowInput(),
            previousStep: { id: existing.id },
            key: 'sendTransactionalEmail',
            appKey: 'postman',
            parameters: {},
            config: { endStepId: 'client-supplied-id', stepName: 'kept' },
          },
        },
        context,
      ),
    ).rejects.toThrow()

    const steps = await testFlow.$relatedQuery('steps')
    expect(steps).toHaveLength(2)
  })

  it('self-refs a fresh if-then via the sentinel', async () => {
    const [, existing] = await seedSteps([
      { key: 'newSubmission', appKey: 'formsg', type: 'trigger' },
      { key: 'sendTransactionalEmail', appKey: 'postman', type: 'action' },
    ])

    const newStep = await createStep(
      {},
      {
        input: {
          flow: flowInput(),
          previousStep: { id: existing.id },
          key: 'ifThen',
          appKey: 'toolbox',
          parameters: {},
          config: { endStepId: 'self' },
        },
      },
      context,
    )

    expect((await reload(newStep!.id!)).config.endStepId).toBe(newStep!.id)
  })

  it('rejects the sentinel on a non-if-then step', async () => {
    const [, existing] = await seedSteps([
      { key: 'newSubmission', appKey: 'formsg', type: 'trigger' },
      { key: 'sendTransactionalEmail', appKey: 'postman', type: 'action' },
    ])

    await expect(
      createStep(
        {},
        {
          input: {
            flow: flowInput(),
            previousStep: { id: existing.id },
            key: 'sendTransactionalEmail',
            appKey: 'postman',
            parameters: {},
            config: { endStepId: 'self' },
          },
        },
        context,
      ),
    ).rejects.toThrow()

    const steps = await testFlow.$relatedQuery('steps')
    expect(steps).toHaveLength(2)
  })

  it('preserves approval config through a self-ref write', async () => {
    const rejection = {
      approval: { branch: 'reject' as const, stepId: 'someApprovalStep' },
    }

    const [, , existing] = await seedSteps([
      { key: 'newSubmission', appKey: 'formsg', type: 'trigger' },
      { key: 'mrfSubmission', appKey: 'formsg', type: 'action' },
      {
        key: 'sendTransactionalEmail',
        appKey: 'postman',
        type: 'action',
        config: rejection,
      },
    ])

    const newStep = await createStep(
      {},
      {
        input: {
          flow: flowInput(),
          previousStep: { id: existing.id },
          key: 'ifThen',
          appKey: 'toolbox',
          parameters: {},
          config: { ...rejection, endStepId: 'self' },
        },
      },
      context,
    )

    const reloaded = await reload(newStep!.id!)
    expect(reloaded.config.endStepId).toBe(newStep!.id)
    expect(reloaded.config.approval).toStrictEqual(rejection.approval)
  })

  it('self-refs a new block created via previousBlockId, alongside pinning the block it follows', async () => {
    const [, ifThenA, stepA] = await seedSteps([
      { key: 'newSubmission', appKey: 'formsg', type: 'trigger' },
      { key: 'ifThen', appKey: 'toolbox', type: 'action' },
      { key: 'sendTransactionalEmail', appKey: 'postman', type: 'action' },
    ])

    await ifThenA.$query().patch({ config: { endStepId: stepA.id } })

    const newIfThen = await createStep(
      {},
      {
        input: {
          flow: flowInput(),
          previousStep: { id: stepA.id },
          previousBlockId: ifThenA.id,
          key: 'ifThen',
          appKey: 'toolbox',
          parameters: {},
          config: { endStepId: 'self' },
        },
      },
      context,
    )

    expect((await reload(ifThenA.id)).config.endStepId).toBe(stepA.id)
    expect((await reload(newIfThen!.id!)).config.endStepId).toBe(newIfThen!.id)
  })

  describe('opportunistic if-then V1 upgrade', () => {
    it('pins unrelated V1 if-then blocks elsewhere in the flow', async () => {
      // Both if-thens are legacy. The new step lands before either block, so
      // neither rule 1 nor rule 2 touches them. Any pin here comes only from
      // the general opportunistic pass.
      const [trigger, ifThenA, childA, ifThenB, childB] = await seedSteps([
        { key: 'newSubmission', appKey: 'formsg', type: 'trigger' },
        { key: 'ifThen', appKey: 'toolbox', type: 'action' },
        { key: 'sendTransactionalEmail', appKey: 'postman', type: 'action' },
        { key: 'ifThen', appKey: 'toolbox', type: 'action' },
        { key: 'sendTransactionalEmail', appKey: 'postman', type: 'action' },
      ])

      await createStep(
        {},
        {
          input: {
            flow: flowInput(),
            previousStep: { id: trigger.id },
            key: 'sendTransactionalEmail',
            appKey: 'postman',
            parameters: {},
          },
        },
        context,
      )

      expect((await reload(ifThenA.id)).config.endStepId).toBe(childA.id)
      expect((await reload(ifThenB.id)).config.endStepId).toBe(childB.id)
    })

    it('composes with rule 2: extends a still-legacy block on a plain tail-add', async () => {
      // Same shape as "rule 2: extends an explicit block on a plain
      // tail-add" above, but ifThenA starts marker-less (V1).
      // IMPORTANT: the opportunistic pin must land before rule 2's
      // tail-extend check, or rule 2 sees an unmarked block, skips, and the
      // later pin locks onto the pre-insert extent, stranding the new step
      // outside.
      const [, ifThenA, stepA, ifThenB, stepB] = await seedSteps([
        { key: 'newSubmission', appKey: 'formsg', type: 'trigger' },
        { key: 'ifThen', appKey: 'toolbox', type: 'action' },
        { key: 'sendTransactionalEmail', appKey: 'postman', type: 'action' },
        { key: 'ifThen', appKey: 'toolbox', type: 'action' },
        { key: 'sendTransactionalEmail', appKey: 'postman', type: 'action' },
      ])

      const newStep = await createStep(
        {},
        {
          input: {
            flow: flowInput(),
            previousStep: { id: stepA.id },
            key: 'sendTransactionalEmail',
            appKey: 'postman',
            parameters: {},
          },
        },
        context,
      )

      // ifThenA extends to include the new step rather than staying pinned
      // to its pre-insert extent (stepA).
      expect((await reload(ifThenA.id)).config.endStepId).toBe(
        asStepModel(newStep).id,
      )
      // The unrelated block still gets pinned by the same opportunistic pass.
      expect((await reload(ifThenB.id)).config.endStepId).toBe(stepB.id)
    })

    it('deletes a leftover V1 blank placeholder member when a real step is added ahead of it', async () => {
      // The V1 branch initializer leaves a blank child (no appKey/key) as
      // the block's only member. Inserting a real step between the if-then
      // and that blank reproduces the original bug shape.
      const [, ifThenStep, blankChild] = await seedSteps([
        { key: 'newSubmission', appKey: 'formsg', type: 'trigger' },
        { key: 'ifThen', appKey: 'toolbox', type: 'action' },
        { key: null, appKey: null, type: 'action' },
      ])

      const newStep = await createStep(
        {},
        {
          input: {
            flow: flowInput(),
            previousStep: { id: ifThenStep.id },
            key: 'sendTransactionalEmail',
            appKey: 'postman',
            parameters: {},
          },
        },
        context,
      )

      // The blank placeholder is gone, and the block is pinned to the real
      // step instead of surviving as a second (phantom) member.
      await expect(reload(blankChild.id)).rejects.toThrow()
      expect((await reload(ifThenStep.id)).config.endStepId).toBe(
        asStepModel(newStep).id,
      )

      const steps = await testFlow
        .$relatedQuery('steps')
        .orderBy('position', 'asc')

      expect(steps.map((step) => step.position)).toStrictEqual(
        steps.map((_step, index) => index + 1),
      )
    })
  })
})
