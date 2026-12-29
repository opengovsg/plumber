import { randomUUID } from 'node:crypto'

import type { IJSONObject, IStepConfig } from '@plumber/types'
import { NotFoundError } from 'objection'
import type { MockInstance } from 'vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { transformLookupConditionsToFilters } from '@/apps/m365-excel/common/transform-step-parameters'
import { BadUserInputError } from '@/errors/graphql-errors'
import updateStep from '@/graphql/mutations/update-step'
import logger from '@/helpers/logger'
import Connection from '@/models/connection'
import Flow from '@/models/flow'
import FlowConnections from '@/models/flow-connections'
import Step from '@/models/step'
import TableCollaborator from '@/models/table-collaborators'
import User from '@/models/user'
import type Context from '@/types/express/context'

import { generateMockCollaborator, generateMockUser } from './flow.mock'
import { generateMockContext, generateMockTable } from './tiles/table.mock'

describe('updateStep mutation', () => {
  let context: Context
  let owner: User
  let editor: User
  let viewer: User
  let nonCollaborator: User
  let testFlow: Flow
  let step: Step
  let connection: Connection

  const createConnection = (key: string, userId = owner.id) =>
    Connection.query().insertAndFetch({ key, userId, formattedData: {} })

  const shareWithFlow = async (connectionId: string) =>
    await FlowConnections.addFlowConnection({
      flowId: testFlow.id,
      connectionId,
      addedBy: owner.id,
      connectionType: 'connection',
    })

  const reloadStep = () => Step.query().findById(step.id).throwIfNotFound()

  const flowInput = async () => {
    const flow = await Flow.query().findById(testFlow.id).throwIfNotFound()

    return {
      id: flow.id,
      updatedAt: String(new Date(flow.updatedAt).getTime()),
    }
  }

  const run = async (
    overrides: Record<string, unknown> = {},
    as: User = owner,
  ) =>
    await updateStep(
      {},
      {
        input: {
          id: step.id,
          flow: await flowInput(),
          key: 'sendTransactionalEmail',
          appKey: 'postman',
          parameters: { testParam: 'value' },
          connection: { id: connection.id },
          ...overrides,
        },
      },
      { ...context, currentUser: as },
    )

  beforeEach(async () => {
    context = await generateMockContext()
    owner = context.currentUser

    editor = await generateMockUser('editor')
    viewer = await generateMockUser('viewer')
    nonCollaborator = await generateMockUser('nonCollaborator')

    testFlow = await owner.$relatedQuery('flows').insertAndFetch({
      name: 'Update Step Flow',
      updatedBy: owner.id,
    })
    await generateMockCollaborator(testFlow.id, editor.id, owner.id, 'editor')
    await generateMockCollaborator(testFlow.id, viewer.id, owner.id, 'viewer')

    connection = await createConnection('postman')

    const [, action] = await testFlow.$relatedQuery('steps').insertAndFetch([
      {
        appKey: 'formsg',
        key: 'newSubmission',
        type: 'trigger',
        position: 1,
        parameters: {},
      },
      {
        appKey: 'postman',
        key: 'sendTransactionalEmail',
        type: 'action',
        position: 2,
        status: 'completed',
        parameters: { testParam: 'value' },
      },
    ])

    step = action
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('should successfully update a step', async () => {
    await run({ parameters: { updatedParam: 'newValue' } })

    const updated = await reloadStep()
    expect(updated).toMatchObject({
      key: 'sendTransactionalEmail',
      appKey: 'postman',
      connectionId: connection.id,
      parameters: { updatedParam: 'newValue' },
      status: 'completed',
      config: {},
      updatedBy: owner.id,
    })
  })

  it('should update step with a connection', async () => {
    expect((await reloadStep()).connectionId).toBeNull()

    await run({ connection: { id: connection.id } })

    expect((await reloadStep()).connectionId).toBe(connection.id)
  })

  it('should throw error if connection not found', async () => {
    await expect(run({ connection: { id: randomUUID() } })).rejects.toThrow(
      NotFoundError,
    )
    expect((await reloadStep()).connectionId).toBeNull()
  })

  it('should throw error if step not found', async () => {
    await expect(run({ id: randomUUID() })).rejects.toStrictEqual(
      new BadUserInputError('Step not found'),
    )
  })

  it.each([null, undefined, ''])(
    'should throw when flow id is %j',
    async (flowId) => {
      const before = await reloadStep()

      await expect(
        updateStep(
          {},
          {
            input: {
              id: step.id,
              flow: {
                id: flowId as string,
                updatedAt: (await flowInput()).updatedAt,
              },
              key: 'sendTransactionalEmail',
              appKey: 'postman',
              parameters: { testParam: 'value' },
              connection: { id: connection.id },
            },
          },
          context,
        ),
      ).rejects.toThrow(new BadUserInputError('Missing flow'))

      await expect(reloadStep()).resolves.toMatchObject({
        key: before.key,
        parameters: before.parameters,
        connectionId: before.connectionId,
      })
    },
  )

  it('should set status to incomplete when key or appKey changes', async () => {
    await run({
      key: 'sendMessage',
      appKey: 'telegram-bot',
      connection: { id: null },
    })

    await expect(reloadStep()).resolves.toMatchObject({
      key: 'sendMessage',
      appKey: 'telegram-bot',
      connectionId: null,
      status: 'incomplete',
    })
  })

  it('should throw an error if the key or appKey is not found', async () => {
    await expect(run({ key: 'invalidKey' })).rejects.toThrow(BadUserInputError)
    await expect(run({ appKey: 'invalidAppKey' })).rejects.toThrow(
      BadUserInputError,
    )
  })

  describe('step definition checks', () => {
    it.each([
      ['an unknown app', 'no-such-app', 'sendTransactionalEmail'],
      ['an unknown key', 'postman', 'noSuchKey'],
    ])('rejects %s and logs the lookup failure', async (_name, appKey, key) => {
      const loggerSpy = vi.spyOn(logger, 'error')
      const before = await reloadStep()

      const rejection = expect(
        run({ appKey, key, connection: { id: null } }),
      ).rejects

      await rejection.toThrow(BadUserInputError)
      await rejection.toThrow(/^No such trigger or action$/)
      expect(loggerSpy).toHaveBeenCalledWith({
        event: 'updateStep: no such trigger or action',
        appKey,
        key,
      })
      await expect(reloadStep()).resolves.toMatchObject({
        key: before.key,
        appKey: before.appKey,
      })
    })

    it('rejects a hidden action on an action step', async () => {
      const before = await reloadStep()

      const rejection = expect(
        run({
          appKey: 'formsg',
          key: 'mrfSubmission',
          connection: { id: null },
        }),
      ).rejects

      await rejection.toThrow(BadUserInputError)
      await rejection.toThrow(/^Action can only be updated by system$/)
      await expect(reloadStep()).resolves.toMatchObject({
        key: before.key,
        appKey: before.appKey,
      })
    })
  })

  it('should set status to incomplete when explicitly requested', async () => {
    await run({ status: 'incomplete' })

    expect((await reloadStep()).status).toBe('incomplete')
  })

  it('should update step name', async () => {
    await run({ config: { stepName: 'Updated Step Name' } })

    expect((await reloadStep()).config).toStrictEqual({
      stepName: 'Updated Step Name',
    })
  })

  it('should allow for empty step name', async () => {
    await run({ config: { stepName: '' } })

    expect((await reloadStep()).config).toStrictEqual({ stepName: '' })
  })

  it.each(['Updated Step Name', ''])(
    'updating step name to %j should not update template config',
    async (stepName) => {
      const templateConfig = { appEventKey: 'existingAppEventKey' }
      await step
        .$query()
        .patch({ config: { stepName: 'some-step-name', templateConfig } })

      await run({ config: { stepName } })

      expect((await reloadStep()).config).toStrictEqual({
        stepName,
        templateConfig,
      })
    },
  )

  it('should update the flow last updated timestamp when updating a step', async () => {
    await shareWithFlow(connection.id)
    const before = await Flow.query().findById(testFlow.id).throwIfNotFound()

    await run({}, editor)

    const after = await Flow.query().findById(testFlow.id).throwIfNotFound()
    expect(new Date(after.updatedAt).getTime()).toBeGreaterThan(
      new Date(before.updatedAt).getTime(),
    )
    expect(after.updatedBy).toBe(editor.id)
  })

  it('should throw an error if the parameters are invalid', async () => {
    await expect(
      run({
        appKey: 'toolbox',
        key: 'forEach',
        parameters: { items: 'not a valid items variable' },
        connection: {},
      }),
    ).rejects.toThrow(BadUserInputError)
    expect((await reloadStep()).appKey).toBe('postman')
  })

  it('rejects a save that omits a saved Reply-To', async () => {
    await step
      .$query()
      .patch({ parameters: { replyTo: 'team@example.gov.sg' } })

    await expect(run({ parameters: { subject: 'Changed' } })).rejects.toThrow(
      'Reply-To email cannot be empty.',
    )
    const saved = await reloadStep()
    expect(saved.parameters.replyTo).toBe('team@example.gov.sg')
  })

  describe('access control', () => {
    it.each(['nonCollaborator', 'viewer'] as const)(
      'should throw error if user does not have necessary permissions: %s',
      async (role) => {
        const user = role === 'nonCollaborator' ? nonCollaborator : viewer

        await expect(run({}, user)).rejects.toStrictEqual(
          new BadUserInputError('Step not found'),
        )
        expect((await reloadStep()).updatedBy).toBeNull()
      },
    )

    it.each(['editor', 'owner'] as const)(
      'should allow updating of step if user has the permissions: %s',
      async (role) => {
        const user = role === 'editor' ? editor : owner
        // Editors only see connections shared with the pipe.
        await shareWithFlow(connection.id)

        await run({ parameters: { updatedParam: 'newValue' } }, user)

        await expect(reloadStep()).resolves.toMatchObject({
          connectionId: connection.id,
          parameters: { updatedParam: 'newValue' },
          status: 'completed',
          updatedBy: user.id,
        })
      },
    )
  })

  describe('version assignment', () => {
    const legacyLookup = { lookupColumn: 'Email', lookupValue: 'a@b.com' }

    const runLegacyLookup = async (dbVersion: number) => {
      const excel = await createConnection('m365-excel')
      await step.$query().patch({
        appKey: 'm365-excel',
        key: 'getTableRow',
        version: dbVersion,
        connectionId: excel.id,
      })

      await run({
        appKey: 'm365-excel',
        key: 'getTableRow',
        parameters: legacyLookup,
        connection: { id: excel.id },
      })
    }

    it('does not change version when app has no stepTransformer', async () => {
      await step.$query().patch({ appKey: 'telegram-bot', key: 'sendMessage' })
      const { version } = await reloadStep()

      await run({
        appKey: 'telegram-bot',
        key: 'sendMessage',
        connection: { id: null },
      })

      expect((await reloadStep()).version).toBe(version)
    })

    it('transforms parameters and sets latest version when app has a stepTransformer', async () => {
      await runLegacyLookup(1)

      await expect(reloadStep()).resolves.toMatchObject({
        parameters: transformLookupConditionsToFilters(legacyLookup),
        version: 2,
      })
    })

    it('uses step.version from DB (not frontend) when transforming — stale frontend fix', async () => {
      // The DB step is already at the latest version, so the payload is not
      // re-transformed even though it uses the legacy shape.
      await runLegacyLookup(2)

      await expect(reloadStep()).resolves.toMatchObject({
        parameters: legacyLookup,
        version: 2,
      })
    })

    it('does not run migrations when an empty step is given its app and event', async () => {
      // Steps created without an app, such as if-then branch placeholders,
      // sit at version 1 until the user picks an event for them.
      await step.$query().patch({
        appKey: null as unknown as string,
        key: null as unknown as string,
        version: 1,
      })

      await run({ parameters: {}, connection: { id: null } })

      const updated = await reloadStep()
      expect(updated.parameters).toStrictEqual({})
      expect(updated.version).toBe(2)
    })

    it('logs a send mode saved from the editor', async () => {
      await step.$query().patch({
        appKey: null as unknown as string,
        key: null as unknown as string,
        version: 1,
      })
      const infoSpy = vi.spyOn(logger, 'info').mockReturnValue(logger)

      await run({
        parameters: { sendMode: 'individual' },
        connection: { id: null },
      })

      await vi.waitFor(() => {
        expect(infoSpy).toHaveBeenCalledWith(
          'Postman step send mode changed',
          expect.objectContaining({
            from: 'combined',
            to: 'individual',
            source: 'editor',
            stepId: step.id,
          }),
        )
      })
    })
  })

  describe('FlowConnections integration', () => {
    let patchSpy: MockInstance
    let addSpy: MockInstance

    const observeFlowConnections = () => {
      patchSpy = vi.spyOn(FlowConnections, 'patchFlowConnectionMetadata')
      addSpy = vi.spyOn(FlowConnections, 'addFlowConnection')
    }

    it('should call patchFlowConnectionMetadata or addFlowConnection when its an excel app', async () => {
      const excel = await createConnection('m365-excel')
      observeFlowConnections()

      await run({
        appKey: 'm365-excel',
        key: 'createTableRow',
        parameters: { fileId: '1234567890' },
        connection: { id: excel.id },
      })

      expect(patchSpy).toHaveBeenCalledWith({
        flowId: testFlow.id,
        connectionId: excel.id,
        parameterKey: 'fileId',
        parameterValue: '1234567890',
        addedBy: owner.id,
        trx: expect.anything(),
      })
      expect(addSpy).toHaveBeenCalled()
    })

    it('should call addFlowConnection when app has connection fields and parameter exists', async () => {
      const slack = await createConnection('slack')
      observeFlowConnections()

      await run({
        appKey: 'slack',
        key: 'sendMessageToChannel',
        parameters: { channel: 'C1234567890' },
        connection: { id: slack.id },
      })

      expect(patchSpy).not.toHaveBeenCalled()
      expect(addSpy).toHaveBeenCalledWith({
        flowId: testFlow.id,
        connectionId: slack.id,
        addedBy: owner.id,
        connectionType: 'connection',
        trx: expect.anything(),
      })
    })

    it('should call addFlowConnection when app has connection fields but parameter does not exist', async () => {
      const slack = await createConnection('slack')
      observeFlowConnections()

      await run({
        appKey: 'slack',
        key: 'sendMessageToChannel',
        parameters: { message: 'Hello world' },
        connection: { id: slack.id },
      })

      expect(addSpy).toHaveBeenCalledWith({
        flowId: testFlow.id,
        connectionId: slack.id,
        addedBy: owner.id,
        connectionType: 'connection',
        trx: expect.anything(),
      })
      expect(patchSpy).not.toHaveBeenCalled()
    })

    it('should not call FlowConnections methods when step role is not owner', async () => {
      const slack = await createConnection('slack')
      await shareWithFlow(slack.id)
      observeFlowConnections()

      await run(
        {
          appKey: 'slack',
          key: 'sendMessageToChannel',
          parameters: { channel: 'C1234567890' },
          connection: { id: slack.id },
        },
        editor,
      )

      expect(patchSpy).not.toHaveBeenCalled()
      expect(addSpy).not.toHaveBeenCalled()
    })

    it('should not call FlowConnections methods when app does not have connection fields', async () => {
      observeFlowConnections()

      await run({ connection: {} })

      expect(patchSpy).not.toHaveBeenCalled()
      expect(addSpy).not.toHaveBeenCalled()
    })

    it('should call add to flow_connections and add table collaborator for tiles app with tableId parameter', async () => {
      const { table } = await generateMockTable({
        userId: owner.id,
        databaseType: 'pg',
      })

      observeFlowConnections()

      await run({
        appKey: 'tiles',
        key: 'createTileRow',
        connection: {},
        parameters: { tableId: table.id },
      })

      expect(patchSpy).not.toHaveBeenCalled()
      expect(addSpy).toHaveBeenCalledWith({
        flowId: testFlow.id,
        connectionId: table.id,
        addedBy: owner.id,
        connectionType: 'table',
        trx: expect.anything(),
      })

      // The pipe's collaborators become collaborators on the tile.
      const tileRoles = await TableCollaborator.query()
        .where({ table_id: table.id })
        .whereIn('user_id', [editor.id, viewer.id])

      expect(
        Object.fromEntries(tileRoles.map(({ userId, role }) => [userId, role])),
      ).toStrictEqual({ [editor.id]: 'editor', [viewer.id]: 'viewer' })
    })
  })
})

describe('updateStep endStepId config merge', () => {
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
    await testFlow.$relatedQuery('steps').insertAndFetch(
      specs.map((spec, index) => ({
        key: spec.key ?? undefined,
        appKey: spec.appKey ?? undefined,
        type: spec.type,
        position: index + 1,
        parameters: spec.parameters ?? {},
        config: spec.config ?? {},
      })),
    )

  const reload = async (id: string): Promise<Step> =>
    await Step.query().findById(id).throwIfNotFound()

  beforeEach(async () => {
    vi.restoreAllMocks()

    owner = (await User.query().findOne({ email: 'tester@open.gov.sg' }))!
    context = {
      req: null,
      currentUser: owner,
      res: null,
      isAdminOperation: false,
    } as unknown as Context

    testFlow = await owner.$relatedQuery('flows').insertAndFetch({
      name: 'endStep Update Flow',
      updatedBy: owner.id,
    })
    flowTimestamp = String(new Date(testFlow.updatedAt).getTime())
  })

  it('writes a self-referencing endStepId onto a new-style if-then', async () => {
    const [, ifThen] = await seedSteps([
      { key: 'newSubmission', appKey: 'formsg', type: 'trigger' },
      { key: 'ifThen', appKey: 'toolbox', type: 'action' },
    ])

    await updateStep(
      {},
      {
        input: {
          id: ifThen.id,
          flow: flowInput(),
          key: 'ifThen',
          appKey: 'toolbox',
          connection: {},
          parameters: {},
          config: { endStepId: ifThen.id },
        },
      },
      context,
    )

    expect((await reload(ifThen.id)).config.endStepId).toBe(ifThen.id)
  })

  it('preserves an existing marker through a condition edit (merge)', async () => {
    const [, ifThen, stepA] = await seedSteps([
      { key: 'newSubmission', appKey: 'formsg', type: 'trigger' },
      { key: 'ifThen', appKey: 'toolbox', type: 'action' },
      { key: 'sendTransactionalEmail', appKey: 'postman', type: 'action' },
    ])

    await ifThen.$query().patch({
      config: { endStepId: stepA.id, stepName: 'orig' },
    })

    await updateStep(
      {},
      {
        input: {
          id: ifThen.id,
          flow: flowInput(),
          key: 'ifThen',
          appKey: 'toolbox',
          connection: {},
          parameters: { conditions: [{ rows: [] }] },
        },
      },
      context,
    )

    expect((await reload(ifThen.id)).config.endStepId).toBe(stepA.id)
  })

  it('rolls back an endStepId write on a non-if-then step', async () => {
    const [, postmanStep] = await seedSteps([
      { key: 'newSubmission', appKey: 'formsg', type: 'trigger' },
      { key: 'sendTransactionalEmail', appKey: 'postman', type: 'action' },
    ])

    await expect(
      updateStep(
        {},
        {
          input: {
            id: postmanStep.id,
            flow: flowInput(),
            key: 'sendTransactionalEmail',
            appKey: 'postman',
            connection: {},
            parameters: {},
            config: { endStepId: postmanStep.id },
          },
        },
        context,
      ),
    ).rejects.toThrow()

    expect((await reload(postmanStep.id)).config.endStepId).toBeUndefined()
  })

  it('rolls back an endStepId write on an approval-bearing if-then', async () => {
    const [, ifThen, stepA] = await seedSteps([
      { key: 'newSubmission', appKey: 'formsg', type: 'trigger' },
      {
        key: 'ifThen',
        appKey: 'toolbox',
        type: 'action',
        config: { approval: { branch: 'reject', stepId: 'someApprovalStep' } },
      },
      { key: 'sendTransactionalEmail', appKey: 'postman', type: 'action' },
    ])

    await expect(
      updateStep(
        {},
        {
          input: {
            id: ifThen.id,
            flow: flowInput(),
            key: 'ifThen',
            appKey: 'toolbox',
            connection: {},
            parameters: {},
            config: { endStepId: stepA.id },
          },
        },
        context,
      ),
    ).rejects.toThrow()

    const reloaded = await reload(ifThen.id)
    expect(reloaded.config.endStepId).toBeUndefined()
    expect(reloaded.config.approval).toStrictEqual({
      branch: 'reject',
      stepId: 'someApprovalStep',
    })
  })
})
