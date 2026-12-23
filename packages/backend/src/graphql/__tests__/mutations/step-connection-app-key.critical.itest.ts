/**
 * Business rule: createStep and duplicateBranch must reject a connection whose
 * app key differs from the step's app key, for apps with auth.
 */
import { randomUUID } from 'crypto'

import { fromPartial } from '@total-typescript/shoehorn'
import type { Request, Response } from 'express'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { BadUserInputError } from '@/errors/graphql-errors'
import createStep from '@/graphql/mutations/create-step'
import duplicateBranch from '@/graphql/mutations/duplicate-branch'
import Connection from '@/models/connection'
import Flow from '@/models/flow'
import FlowConnections from '@/models/flow-connections'
import Step from '@/models/step'
import User from '@/models/user'
import Context from '@/types/express/context'

import { generateMockCollaborator, generateMockUser } from './flow.mock'

const CONNECTION_NOT_FOUND = new BadUserInputError('Connection not found')

describe('step connection app key', () => {
  let owner: User
  let editor: User
  let context: Context
  let testFlow: Flow
  let trigger: Step
  let slackConnection: Connection

  const flowInput = () => ({
    id: testFlow.id,
    updatedAt: String(new Date(testFlow.updatedAt).getTime()),
  })

  const stepSnapshot = async () =>
    (await testFlow.$relatedQuery('steps').orderBy('position')).map((step) => ({
      id: step.id,
      position: step.position,
    }))

  beforeEach(async () => {
    await FlowConnections.query().delete()
    await Step.query().delete()
    await Flow.query().delete()

    owner = (await User.query().findOne({ email: 'tester@open.gov.sg' }))!
    editor = await generateMockUser('editor')
    context = {
      req: null as unknown as Request,
      res: null as unknown as Response,
      currentUser: owner,
      isAdminOperation: false,
    }

    // A user-added connection forging another officer's Databricks schema.
    slackConnection = await owner.$relatedQuery('connections').insertAndFetch({
      key: 'slack',
      formattedData: { screenName: 'victim_schema' },
      verified: true,
      draft: false,
    })

    testFlow = await owner.$relatedQuery('flows').insertAndFetch({
      name: 'Test Flow',
      updatedBy: owner.id,
    })
    await generateMockCollaborator(testFlow.id, editor.id, owner.id, 'editor')
    await FlowConnections.addFlowConnection({
      flowId: testFlow.id,
      connectionId: slackConnection.id,
      addedBy: owner.id,
      connectionType: 'connection',
    })

    trigger = await testFlow.$relatedQuery('steps').insertAndFetch({
      key: 'newSubmission',
      appKey: 'formsg',
      type: 'trigger',
      position: 1,
      parameters: {},
    })

    vi.spyOn(Flow.prototype, 'patchLastUpdated').mockResolvedValue(
      fromPartial<Flow>({
        ...testFlow,
        updatedAt: testFlow.updatedAt,
      }),
    )
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe('createStep', () => {
    it.each([
      ['owner', () => owner],
      ['editor', () => editor],
    ])(
      'rejects a slack connection on a databricks step (%s)',
      async (_role, getUser) => {
        context.currentUser = getUser()
        const before = await stepSnapshot()

        await expect(
          createStep(
            {},
            {
              input: {
                flow: flowInput(),
                previousStep: { id: trigger.id },
                appKey: 'databricks',
                key: 'createDatabricksTableRow',
                connection: { id: slackConnection.id },
                parameters: {},
              },
            },
            context,
          ),
        ).rejects.toThrow(CONNECTION_NOT_FOUND)

        expect(await stepSnapshot()).toEqual(before)
      },
    )
  })

  describe('duplicateBranch', () => {
    it('rejects a slack connection on a databricks step and rolls back the branch', async () => {
      const before = await stepSnapshot()

      await expect(
        duplicateBranch(
          {},
          {
            input: {
              flow: flowInput(),
              previousStep: { id: trigger.id },
              steps: [
                {
                  appKey: 'slack',
                  key: 'sendMessageToChannel',
                  connection: { id: slackConnection.id },
                  parameters: {},
                },
                {
                  appKey: 'databricks',
                  key: 'createDatabricksTableRow',
                  connection: { id: slackConnection.id },
                  parameters: {},
                },
              ],
            },
          },
          context,
        ),
      ).rejects.toThrow(CONNECTION_NOT_FOUND)

      expect(await stepSnapshot()).toEqual(before)
    })
  })

  describe('flow entry without a connection row', () => {
    it('rejects a tile id used as a databricks connection', async () => {
      // A Tile shared to the flow has a flow_connections row but no connection.
      const tileId = randomUUID()
      await FlowConnections.addFlowConnection({
        flowId: testFlow.id,
        connectionId: tileId,
        addedBy: owner.id,
        connectionType: 'table',
      })
      context.currentUser = editor
      const before = await stepSnapshot()

      const databricksStep = {
        appKey: 'databricks',
        key: 'createDatabricksTableRow',
        connection: { id: tileId },
        parameters: {},
      }

      await expect(
        createStep(
          {},
          {
            input: {
              flow: flowInput(),
              previousStep: { id: trigger.id },
              ...databricksStep,
            },
          },
          context,
        ),
      ).rejects.toThrow(CONNECTION_NOT_FOUND)
      await expect(
        duplicateBranch(
          {},
          {
            input: {
              flow: flowInput(),
              previousStep: { id: trigger.id },
              steps: [databricksStep],
            },
          },
          context,
        ),
      ).rejects.toThrow(CONNECTION_NOT_FOUND)

      expect(await stepSnapshot()).toEqual(before)
    })
  })
})
