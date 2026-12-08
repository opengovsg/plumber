import { http, HttpResponse } from 'msw'
import { beforeEach, describe, expect, it } from 'vitest'

import HttpError from '@/errors/http'
import replaceConnectionCredentials from '@/graphql/mutations/replace-connection-credentials'
import Connection from '@/models/connection'
import type User from '@/models/user'
import { server } from '@/test/msw/server'
import type Context from '@/types/express/context'

import { generateMockUser } from './flow.mock'
import { generateMockContext } from './tiles/table.mock'

const VALID_BOT_PATH = 'botnew-token'

describe(replaceConnectionCredentials, () => {
  let context: Context
  let owner: User
  let otherUser: User
  let connection: Connection
  let getMeBotPaths: string[]

  beforeEach(async () => {
    getMeBotPaths = []
    server.use(
      http.get('https://api.telegram.org/:botPath/getMe', ({ params }) => {
        getMeBotPaths.push(String(params.botPath))

        if (params.botPath !== VALID_BOT_PATH) {
          return HttpResponse.json(
            { ok: false, error_code: 401, description: 'Unauthorized' },
            { status: 401 },
          )
        }

        return HttpResponse.json({
          ok: true,
          result: { first_name: 'New bot' },
        })
      }),
    )
    await Connection.query().delete()

    context = await generateMockContext()
    owner = context.currentUser
    otherUser = await generateMockUser('editor')
    connection = await Connection.query().insertAndFetch({
      userId: owner.id,
      key: 'telegram-bot',
      formattedData: {
        token: 'old-token',
        screenName: 'Old bot',
        legacyField: 'remove-me',
      },
      verified: true,
      draft: false,
    })
  })

  it('replaces credentials only after verification succeeds', async () => {
    await replaceConnectionCredentials(
      {},
      {
        input: {
          id: connection.id,
          formattedData: { token: 'new-token' },
        },
      },
      context,
    )

    expect(getMeBotPaths).toStrictEqual([VALID_BOT_PATH])

    const updated = await Connection.query().findById(connection.id)
    expect(updated!.formattedData).toStrictEqual({
      token: 'new-token',
      screenName: 'New bot',
    })
    expect(updated!.verified).toBe(true)
  })

  it('leaves the stored connection unchanged when verification fails', async () => {
    const before = await Connection.query().findById(connection.id)

    await expect(
      replaceConnectionCredentials(
        {},
        {
          input: {
            id: connection.id,
            formattedData: { token: 'invalid-token' },
          },
        },
        context,
      ),
    ).rejects.toThrow(HttpError)
    expect(getMeBotPaths).toStrictEqual(['botinvalid-token'])

    const after = await Connection.query().findById(connection.id)
    expect(after!.formattedData).toStrictEqual(before!.formattedData)
    expect(after!.verified).toBe(before!.verified)
    expect(after!.updatedAt).toStrictEqual(before!.updatedAt)
  })

  it('rejects blank required credentials before verification', async () => {
    await expect(
      replaceConnectionCredentials(
        {},
        {
          input: {
            id: connection.id,
            formattedData: { token: '' },
          },
        },
        context,
      ),
    ).rejects.toThrow('Bot token is required')

    expect(getMeBotPaths).toStrictEqual([])
  })

  it('does not allow a user to edit another user connection', async () => {
    context.currentUser = otherUser

    await expect(
      replaceConnectionCredentials(
        {},
        {
          input: {
            id: connection.id,
            formattedData: { token: 'new-token' },
          },
        },
        context,
      ),
    ).rejects.toThrow('Connection not found')
    expect(getMeBotPaths).toStrictEqual([])
  })
})
