import type IDBSQLSession from '@databricks/sql/dist/contracts/IDBSQLSession'
import type IOperation from '@databricks/sql/dist/contracts/IOperation'
import type { IGlobalVariable } from '@plumber/types'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import StepError from '@/errors/step'

import createRowAction from '../../actions/create-row'

const mocks = vi.hoisted(() => ({
  createSession:
    vi.fn<(typeof import('../../auth/create-client'))['createSession']>(),
  executeStatement: vi.fn<IDBSQLSession['executeStatement']>(),
  fetchAll: vi.fn<IOperation['fetchAll']>(),
  endSession:
    vi.fn<
      Awaited<
        ReturnType<(typeof import('../../auth/create-client'))['createSession']>
      >['endSession']
    >(),
}))

vi.mock('../../auth/create-client', () => ({
  createSession: mocks.createSession,
}))

// create-row only calls executeStatement and fetchAll, so any other SDK call fails the test.
const unusedSdkCall = (): never => {
  throw new Error('create-row made an unexpected Databricks SDK call')
}

const operation: IOperation = {
  id: 'operation-id',
  fetchChunk: unusedSdkCall,
  fetchAll: mocks.fetchAll,
  status: unusedSdkCall,
  cancel: unusedSdkCall,
  close: unusedSdkCall,
  finished: unusedSdkCall,
  hasMoreRows: unusedSdkCall,
  getSchema: unusedSdkCall,
  getResultMetadata: unusedSdkCall,
  iterateChunks: unusedSdkCall,
  iterateRows: unusedSdkCall,
  toNodeStream: unusedSdkCall,
}

const session: IDBSQLSession = {
  id: 'session-id',
  getInfo: unusedSdkCall,
  executeStatement: mocks.executeStatement,
  getTypeInfo: unusedSdkCall,
  getCatalogs: unusedSdkCall,
  getSchemas: unusedSdkCall,
  getTables: unusedSdkCall,
  getTableTypes: unusedSdkCall,
  getColumns: unusedSdkCall,
  getFunctions: unusedSdkCall,
  getPrimaryKeys: unusedSdkCall,
  getCrossReference: unusedSdkCall,
  close: unusedSdkCall,
}

describe('create row', () => {
  let $: IGlobalVariable

  beforeEach(() => {
    vi.clearAllMocks()
    mocks.fetchAll.mockResolvedValue([])
    mocks.executeStatement.mockResolvedValue(operation)
    mocks.endSession.mockResolvedValue(undefined)
    mocks.createSession.mockResolvedValue({
      session,
      endSession: mocks.endSession,
      credentials: {
        serverHostname: 'dbc-test.cloud.databricks.com',
        httpPath: '/sql/1.0/warehouses/test',
        catalog: 'test_catalog',
        clientId: 'test-client-id',
        clientSecret: 'test-client-secret',
      },
      schemaName: 'test_schema',
    })
    $ = {
      step: {
        id: 'step-id',
        appKey: 'databricks',
        key: 'createDatabricksTableRow',
        position: 2,
        parameters: {
          tableName: 'my_table',
          rowData: [{ columnName: 'name', columnValue: 'alice' }],
        },
      },
      flow: { id: 'flow-id' },
      execution: { id: 'execution-id', testRun: false },
      setActionItem: vi.fn<IGlobalVariable['setActionItem']>(),
    } as unknown as IGlobalVariable
  })

  it('inserts the row', async () => {
    await createRowAction.run!($)

    expect(mocks.executeStatement).toHaveBeenCalledWith(
      'INSERT INTO `my_table` (`name`) VALUES (:val0)',
      { namedParameters: { val0: 'alice' } },
    )
    expect($.setActionItem).toHaveBeenCalledWith({ raw: { success: true } })
    expect(mocks.endSession).toHaveBeenCalled()
  })

  it('throws a config StepError when parameters are invalid', async () => {
    $.step.parameters = { tableName: 'my_table', rowData: [] }

    await expect(createRowAction.run!($)).rejects.toMatchObject({
      kind: 'config',
      message: expect.stringContaining(
        '"name":"Ensure your values are correct"',
      ),
    })
    expect(mocks.createSession).not.toHaveBeenCalled()
  })

  it('throws a third-party StepError when the session cannot be created', async () => {
    mocks.createSession.mockRejectedValue(
      new Error('Failed to connect to Databricks'),
    )

    const error = await createRowAction.run!($).catch((error_) => error_)

    expect(error).toBeInstanceOf(StepError)
    expect(error).toMatchObject({
      kind: 'third-party',
      message: expect.stringContaining('"name":"Failed to create session"'),
    })
    expect(error.cause).toBeUndefined()
  })

  it('throws a third-party StepError when the statement fails', async () => {
    mocks.executeStatement.mockRejectedValue(
      new Error('[UNRESOLVED_COLUMN] column `name` cannot be resolved'),
    )

    const error = await createRowAction.run!($).catch((error_) => error_)

    expect(error).toBeInstanceOf(StepError)
    expect(error).toMatchObject({
      kind: 'third-party',
      message: expect.stringContaining('"name":"Failed to create row"'),
    })
    expect(error.cause).toBeUndefined()
    expect(mocks.endSession).toHaveBeenCalled()
  })

  it('throws a third-party StepError when fetching the result fails', async () => {
    mocks.fetchAll.mockRejectedValue(new Error('Operation timed out'))

    await expect(createRowAction.run!($)).rejects.toMatchObject({
      kind: 'third-party',
      message: expect.stringContaining('"name":"Failed to create row"'),
    })
    expect(mocks.endSession).toHaveBeenCalled()
  })
})
