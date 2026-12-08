/**
 * Business rule: createConnection, updateConnection and resetConnection must
 * reject apps whose auth.connectionType is 'system-added' (today: databricks
 * and m365-excel).
 */
import { randomUUID } from 'crypto'

import { beforeEach, describe, expect, it } from 'vitest'

import { ForbiddenError } from '@/errors/graphql-errors'
import createConnection from '@/graphql/mutations/create-connection'
import resetConnection from '@/graphql/mutations/reset-connection'
import updateConnection from '@/graphql/mutations/update-connection'
import Connection from '@/models/connection'
import Flow from '@/models/flow'
import FlowConnections from '@/models/flow-connections'
import User from '@/models/user'
import Context from '@/types/express/context'

import {
  generateMockCollaborator,
  generateMockFlow,
  generateMockUser,
} from './flow.mock'
import { generateMockContext } from './tiles/table.mock'

const SYSTEM_ADDED_APP_KEYS = ['databricks', 'm365-excel']

describe('system-added connections', () => {
  let context: Context
  let owner: User
  let editor: User
  let testFlow: Flow

  beforeEach(async () => {
    await FlowConnections.query().delete()
    await Connection.query().delete()
    await Flow.query().delete()

    context = await generateMockContext()
    owner = context.currentUser
    editor = await generateMockUser('editor')

    testFlow = await generateMockFlow(context, randomUUID())
    await generateMockCollaborator(testFlow.id, editor.id, owner.id, 'editor')
  })

  describe('createConnection', () => {
    it.each(SYSTEM_ADDED_APP_KEYS)('rejects %s', async (key) => {
      await expect(
        createConnection(
          {},
          {
            input: {
              key,
              formattedData: { screenName: 'victim_schema' },
              flowId: testFlow.id,
            },
          },
          context,
        ),
      ).rejects.toThrow(
        new ForbiddenError('Connections for this app cannot be added manually'),
      )

      expect(await Connection.query()).toHaveLength(0)
      expect(await FlowConnections.query()).toHaveLength(0)
    })
  })

  describe('updateConnection', () => {
    it.each(SYSTEM_ADDED_APP_KEYS)(
      "rejects the owner's own %s connection and keeps its data",
      async (key) => {
        const originalData = { screenName: 'owner_schema', env: 'prod' }

        const connection = await Connection.query().insertAndFetch({
          userId: owner.id,
          key,
          formattedData: originalData,
          verified: true,
        })

        await expect(
          updateConnection(
            {},
            {
              input: {
                id: connection.id,
                flowId: testFlow.id,
                formattedData: { screenName: 'victim_schema' },
              },
            },
            context,
          ),
        ).rejects.toThrow(
          new ForbiddenError('This connection cannot be edited'),
        )

        const stored = await Connection.query().findById(connection.id)
        expect(stored?.formattedData).toStrictEqual(originalData)
      },
    )

    it('rejects an editor updating a shared databricks connection and keeps its data', async () => {
      // Pipe transfer duplicates the connection with a null userId.
      const originalData = { screenName: 'owner_schema' }

      const connection = await Connection.query().insertAndFetch({
        userId: null,
        key: 'databricks',
        formattedData: originalData,
        verified: true,
      })

      await FlowConnections.query().insert({
        flowId: testFlow.id,
        connectionId: connection.id,
        connectionType: 'connection',
        addedBy: owner.id,
      })
      context.currentUser = editor

      await expect(
        updateConnection(
          {},
          {
            input: {
              id: connection.id,
              flowId: testFlow.id,
              formattedData: { screenName: 'victim_schema' },
            },
          },
          context,
        ),
      ).rejects.toThrow(new ForbiddenError('This connection cannot be edited'))

      const stored = await Connection.query().findById(connection.id)
      expect(stored?.formattedData).toStrictEqual(originalData)
    })
  })

  describe('resetConnection', () => {
    it("rejects the owner's own databricks connection and keeps its data", async () => {
      const originalData = {
        screenName: 'owner_schema',
        generation: 'new',
        env: JSON.stringify({ hostname: 'new.example', catalog: 'new' }),
      }

      const connection = await Connection.query().insertAndFetch({
        userId: owner.id,
        key: 'databricks',
        formattedData: originalData,
        verified: true,
      })

      await expect(
        resetConnection({}, { input: { id: connection.id } }, context),
      ).rejects.toThrow(new ForbiddenError('This connection cannot be reset'))

      const stored = await Connection.query().findById(connection.id)
      expect(stored?.formattedData).toStrictEqual(originalData)
    })

    it('resets a user-added connection to its screenName', async () => {
      const connection = await Connection.query().insertAndFetch({
        userId: owner.id,
        key: 'slack',
        formattedData: { screenName: 'my_slack', accessToken: 'token' },
        verified: true,
      })

      const result = await resetConnection(
        {},
        { input: { id: connection.id } },
        context,
      )

      expect(result?.id).toBe(connection.id)
      expect(result?.formattedData).toStrictEqual({ screenName: 'my_slack' })
      const stored = await Connection.query().findById(connection.id)
      expect(stored?.formattedData).toStrictEqual({ screenName: 'my_slack' })
    })
  })
})
