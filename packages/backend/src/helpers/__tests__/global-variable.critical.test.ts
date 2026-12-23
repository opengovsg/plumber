/**
 * Business rule: globalVariable must refuse a connection whose key differs
 * from the app's key when the app's auth.connectionType is 'system-added'.
 */
import type { IApp, IJSONObject } from '@plumber/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import StepError from '@/errors/step'
import { UserFacingError } from '@/errors/user-facing-error'
import globalVariable from '@/helpers/global-variable'
import logger from '@/helpers/logger'
import type Connection from '@/models/connection'
import type Execution from '@/models/execution'
import type Flow from '@/models/flow'
import type Step from '@/models/step'
import type User from '@/models/user'

const GUARD_NAME = "This step's connection belongs to a different app."
const GUARD_SOLUTION = 'Choose a connection for this app.'

function makeApp(key: string, connectionType?: string): IApp {
  return {
    key,
    apiBaseUrl: '',
    beforeRequest: [],
    ...(connectionType && { auth: { connectionType } }),
  } as unknown as IApp
}

function makeConnection(key: string) {
  const data: IJSONObject = { screenName: 'victim_schema' }
  const readFormattedData = vi.fn(() => data)

  const connection = {
    id: 'connection-id',
    key,
    userId: 'owner-id',
    get formattedData() {
      return readFormattedData()
    },
  } as unknown as Connection

  return { connection, readFormattedData, data }
}

const databricks = makeApp('databricks', 'system-added')
const m365Excel = makeApp('m365-excel', 'system-added')
const slack = makeApp('slack', 'user-added')

describe('globalVariable system-added connection guard', () => {
  let logError: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    logError = vi.spyOn(logger, 'error').mockImplementation(() => logger)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  function refusalLogs() {
    return logError.mock.calls.filter(
      ([, meta]: unknown[]) =>
        (meta as { event?: string })?.event ===
        'system-added-connection-mismatch',
    )
  }

  it.each([
    ['databricks app with a slack connection', databricks, 'slack'],
    ['m365-excel app with a databricks connection', m365Excel, 'databricks'],
  ])(
    'refuses a %s without reading its data',
    async (_label, app, connectionKey) => {
      const { connection, readFormattedData } = makeConnection(connectionKey)

      await expect(globalVariable({ app, connection })).rejects.toThrow(
        new UserFacingError(`${GUARD_NAME} ${GUARD_SOLUTION}`),
      )
      expect(readFormattedData).not.toHaveBeenCalled()
    },
  )

  it.each([
    ['databricks', databricks],
    ['m365-excel', m365Excel],
  ])('allows a matching %s connection', async (key, app) => {
    const { connection, data } = makeConnection(key)

    const $ = await globalVariable({ app, connection })

    expect($.auth.data).toEqual(data)
    expect(refusalLogs()).toHaveLength(0)
  })

  it('allows a foreign connection on a user-added app', async () => {
    const { connection, data } = makeConnection('postman')

    const $ = await globalVariable({ app: slack, connection })

    expect($.auth.data).toEqual(data)
  })

  it('allows a system-added app without a connection', async () => {
    const $ = await globalVariable({ app: databricks })

    expect($.auth.data).toBeUndefined()
  })

  it('throws UserFacingError when only a step is passed', async () => {
    const { connection } = makeConnection('slack')
    const step = { id: 'step-id' } as unknown as Step

    await expect(
      globalVariable({ app: databricks, connection, step }),
    ).rejects.toBeInstanceOf(UserFacingError)
  })

  it('throws an internal StepError inside a step run', async () => {
    const { connection, readFormattedData } = makeConnection('slack')
    const execution = { id: 'execution-id' } as unknown as Execution

    const error = await globalVariable({
      app: databricks,
      connection,
      execution,
    }).catch((err: unknown) => err)

    expect(error).toBeInstanceOf(StepError)
    expect(error).toMatchObject({ kind: 'internal' })
    expect(JSON.parse((error as StepError).message)).toMatchObject({
      name: GUARD_NAME,
      solution: GUARD_SOLUTION,
      kind: 'internal',
    })
    expect(readFormattedData).not.toHaveBeenCalled()
  })

  it('throws UserFacingError inside a test run', async () => {
    const { connection } = makeConnection('slack')
    const execution = { id: 'execution-id' } as unknown as Execution

    await expect(
      globalVariable({ app: databricks, connection, execution, testRun: true }),
    ).rejects.toThrow(new UserFacingError(`${GUARD_NAME} ${GUARD_SOLUTION}`))
  })

  describe('refusal log', () => {
    const step = { id: 'step-id' } as unknown as Step
    const flow = { id: 'flow-id' } as unknown as Flow
    const execution = { id: 'execution-id' } as unknown as Execution
    const user = { id: 'user-id' } as unknown as User
    const loggedInUser = { id: 'editor-id' } as unknown as User

    it('logs the allowlisted fields inside a step run', async () => {
      const { connection, readFormattedData } = makeConnection('slack')

      await globalVariable({
        app: databricks,
        connection,
        step,
        flow,
        execution,
        user,
        loggedInUser,
      }).catch(() => undefined)

      expect(refusalLogs()).toEqual([
        [
          'System-added app received a connection from another app',
          {
            event: 'system-added-connection-mismatch',
            appKey: 'databricks',
            connectionKey: 'slack',
            connectionId: 'connection-id',
            connectionUserId: 'owner-id',
            stepId: 'step-id',
            flowId: 'flow-id',
            executionId: 'execution-id',
            userId: 'editor-id',
          },
        ],
      ])
      expect(JSON.stringify(logError.mock.calls)).not.toContain('victim_schema')
      expect(readFormattedData).not.toHaveBeenCalled()
    })

    it('logs the allowlisted fields outside a step run', async () => {
      const { connection } = makeConnection('slack')

      await globalVariable({
        app: m365Excel,
        connection,
        flow,
        user,
      }).catch(() => undefined)

      expect(refusalLogs()).toEqual([
        [
          'System-added app received a connection from another app',
          {
            event: 'system-added-connection-mismatch',
            appKey: 'm365-excel',
            connectionKey: 'slack',
            connectionId: 'connection-id',
            connectionUserId: 'owner-id',
            stepId: undefined,
            flowId: 'flow-id',
            executionId: undefined,
            userId: 'user-id',
          },
        ],
      ])
      expect(JSON.stringify(logError.mock.calls)).not.toContain('victim_schema')
    })
  })
})
