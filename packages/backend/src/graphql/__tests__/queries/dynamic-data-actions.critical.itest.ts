/**
 * Business rule: Viewers cannot run dynamic actions. Dynamic data queries never
 * run action entries.
 */
import { randomUUID } from 'crypto'

import { beforeEach, describe, expect, it, vi } from 'vitest'

import { constructSchemaNameFromEmail } from '@/apps/databricks/common/construct-schema-name'
import { BadUserInputError } from '@/errors/graphql-errors'
import { NotFoundError } from '@/errors/graphql-errors/not-found'
import { UserFacingError } from '@/errors/user-facing-error'
import dynamicAction from '@/graphql/mutations/dynamic-action'
import getDynamicData from '@/graphql/queries/get-dynamic-data'
import Connection from '@/models/connection'
import Flow from '@/models/flow'
import FlowCollaborator from '@/models/flow-collaborators'
import Step from '@/models/step'
import User from '@/models/user'
import { getDynamicDataService } from '@/services/mcp/get-dynamic-data'
import Context from '@/types/express/context'

const mocks = vi.hoisted(() => ({
  openSession: vi.fn(),
  executeStatement: vi.fn(),
  getTables: vi.fn(),
}))

vi.mock('@databricks/sql', () => ({
  DBSQLClient: vi.fn(function () {
    return {
      connect: async () => ({
        openSession: mocks.openSession,
        close: async () => undefined,
      }),
    }
  }),
}))

vi.mock('@/apps/databricks/auth/token-persistence', () => ({
  getDatabricksToken: async () => 'token-value',
}))

const createUser = async (): Promise<User> =>
  User.query().insertAndFetch({
    email: `user-${randomUUID()}@plumber.gov.sg`,
  })

const contextFor = (user: User): Context =>
  ({ currentUser: user, isAdminOperation: false }) as unknown as Context

describe('dynamic data action entries', () => {
  let viewer: User
  let editor: User
  let stepId: string

  beforeEach(async () => {
    vi.clearAllMocks()
    mocks.executeStatement.mockResolvedValue({ fetchAll: async () => [] })
    mocks.getTables.mockResolvedValue({
      fetchAll: async () => [{ TABLE_NAME: 'existing_table' }],
    })
    mocks.openSession.mockResolvedValue({
      executeStatement: mocks.executeStatement,
      getTables: mocks.getTables,
      close: async () => undefined,
    })

    const owner = await createUser()
    viewer = await createUser()
    editor = await createUser()

    const connection = await Connection.query().insertAndFetch({
      key: 'databricks',
      userId: owner.id,
      formattedData: { screenName: constructSchemaNameFromEmail(owner.email) },
      verified: true,
    })

    const flow = await Flow.query().insertAndFetch({
      name: 'Databricks flow',
      userId: owner.id,
    })

    await Step.query().insert({
      flowId: flow.id,
      type: 'trigger',
      position: 1,
      parameters: {},
      status: 'incomplete',
    })

    const step = await Step.query().insertAndFetch({
      flowId: flow.id,
      type: 'action',
      appKey: 'databricks',
      key: 'createDatabricksTableRow',
      connectionId: connection.id,
      position: 2,
      parameters: {},
      status: 'incomplete',
    })

    stepId = step.id
    await FlowCollaborator.query().insert([
      {
        flowId: flow.id,
        userId: viewer.id,
        role: 'viewer',
        updatedBy: owner.id,
      },
      {
        flowId: flow.id,
        userId: editor.id,
        role: 'editor',
        updatedBy: owner.id,
      },
    ])
  })

  it('refuses databricks-createTable through GraphQL getDynamicData', async () => {
    await expect(
      getDynamicData(
        {},
        {
          stepId,
          key: 'databricks-createTable',
          parameters: { tableName: 'new_table' },
        },
        contextFor(viewer),
      ),
    ).rejects.toThrow(
      new BadUserInputError('Dynamic data databricks-createTable not found'),
    )
    expect(mocks.openSession).not.toHaveBeenCalled()
  })

  it('refuses databricks-createTable through MCP get-dynamic-data', async () => {
    await expect(
      getDynamicDataService({
        user: viewer,
        stepId,
        key: 'databricks-createTable',
        parameters: { tableName: 'new_table' },
      }),
    ).rejects.toThrow(
      new UserFacingError(
        "Dynamic data key 'databricks-createTable' not found for app 'databricks'",
      ),
    )
    expect(mocks.openSession).not.toHaveBeenCalled()
  })

  it('refuses databricks-createTable through dynamicAction for a viewer', async () => {
    await expect(
      dynamicAction(
        {},
        {
          input: {
            stepId,
            key: 'databricks-createTable',
            parameters: { tableName: 'new_table' },
          },
        },
        contextFor(viewer),
      ),
    ).rejects.toThrow(new NotFoundError('Step not found'))
    expect(mocks.openSession).not.toHaveBeenCalled()
  })

  it('runs databricks-createTable through dynamicAction for an editor', async () => {
    const result = await dynamicAction(
      {},
      {
        input: {
          stepId,
          key: 'databricks-createTable',
          parameters: { tableName: 'new_table' },
        },
      },
      contextFor(editor),
    )

    expect(result).toStrictEqual({ newValue: 'new_table' })
    expect(mocks.executeStatement).toHaveBeenCalledWith(
      'CREATE TABLE `new_table`;',
    )
  })

  it('still lists tables for a viewer through GraphQL getDynamicData', async () => {
    const result = await getDynamicData(
      {},
      { stepId, key: 'databricks-list-table-names' },
      contextFor(viewer),
    )

    expect(result).toStrictEqual([
      { name: 'existing_table', value: 'existing_table' },
    ])
  })
})
