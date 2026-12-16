import type { IApp, IJSONObject } from '@plumber/types'
import { afterEach, describe, expect, it } from 'vitest'

import globalVariable from '@/helpers/global-variable'
import Connection from '@/models/connection'
import type Execution from '@/models/execution'
import { recordModelQueries } from '@/test/record-queries'
import type { QueryRecording } from '@/test/record-queries'

const CONNECTION_ID = 'connection-id'

const UPDATE_CONNECTION =
  'update connections set updated_at = $1, data = $2 where connections.deleted_at is null and connections.id = $3'

describe('globalVariable auth persistence', () => {
  const app = {
    apiBaseUrl: '',
    beforeRequest: [],
  } as unknown as IApp

  let modelQueries: QueryRecording | undefined

  afterEach(() => {
    modelQueries?.restore()
    modelQueries = undefined
  })

  // A stored connection, answering its update and re-fetch so patchAndFetch runs for real.
  const storedConnection = (formattedData: IJSONObject) => {
    modelQueries = recordModelQueries(({ statement }) => {
      if (statement.startsWith(UPDATE_CONNECTION)) {
        return { rowCount: 1 }
      }

      if (statement.startsWith('select connections.* from connections')) {
        return { rows: [{ id: CONNECTION_ID }] }
      }
    })

    return Connection.fromJson(
      { id: CONNECTION_ID, formattedData },
      { skipValidation: true },
    )
  }

  // The auth data each connection update stored, decrypted as the model reads it back.
  const storedAuthUpdates = () =>
    (modelQueries?.queries ?? [])
      .filter(({ statement }) => statement.startsWith(UPDATE_CONNECTION))
      .map(({ bindings }) => {
        const stored = Connection.fromJson(
          { data: bindings[1] },
          { skipValidation: true },
        )

        stored.decryptData()

        return { formattedData: stored.formattedData, bindings }
      })

  it('does not persist auth updates when no connection is passed', async () => {
    const candidate: IJSONObject = { token: 'candidate-token' }

    const $ = await globalVariable({
      app,
    })

    await $.auth.set(candidate)
    await $.auth.set({ screenName: 'Candidate bot' })

    expect($.auth.data).toStrictEqual({
      token: 'candidate-token',
      screenName: 'Candidate bot',
    })
    expect($.auth.connectionId).toBeUndefined()
  })

  it('continues to persist auth updates by default', async () => {
    const connection = storedConnection({ token: 'stored-token' })

    const $ = await globalVariable({ app, connection })
    await $.auth.set({ screenName: 'Stored bot' })

    expect(storedAuthUpdates()).toStrictEqual([
      {
        formattedData: {
          token: 'stored-token',
          screenName: 'Stored bot',
        },
        bindings: [expect.any(String), expect.any(String), CONNECTION_ID],
      },
    ])
  })

  it('does not persist auth updates when merged data is unchanged', async () => {
    const connection = storedConnection({
      token: 'stored-token',
      screenName: 'Stored bot',
    })

    const $ = await globalVariable({ app, connection })
    await $.auth.set({ screenName: 'Stored bot' })

    expect(storedAuthUpdates()).toStrictEqual([])
    expect($.auth.data).toStrictEqual({
      token: 'stored-token',
      screenName: 'Stored bot',
    })
  })
})

describe('globalVariable execution', () => {
  const app = {
    apiBaseUrl: '',
    beforeRequest: [],
  } as unknown as IApp

  it('exposes the execution start time as an ISO string', async () => {
    const execution = {
      id: 'execution-id',
      createdAt: new Date('2026-01-02T03:04:05.000Z'),
    } as unknown as Execution

    const $ = await globalVariable({ app, execution })

    expect($.execution.createdAt).toBe('2026-01-02T03:04:05.000Z')
  })

  it('leaves the execution start time undefined without an execution', async () => {
    const $ = await globalVariable({ app })

    expect($.execution.createdAt).toBeUndefined()
  })
})
