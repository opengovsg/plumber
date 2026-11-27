import type { IGlobalVariable, IJSONObject } from '@plumber/types'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import replaceConnectionCredentials from '@/graphql/mutations/replace-connection-credentials'
import globalVariable from '@/helpers/global-variable'
import Connection from '@/models/connection'
import type User from '@/models/user'
import type Context from '@/types/express/context'

import { generateMockUser } from './flow.mock'
import { generateMockContext } from './tiles/table.mock'

const mocks = vi.hoisted(() => ({
  verifyCredentials: vi.fn(),
}))

vi.mock(import('@/helpers/global-variable'), () => ({
  default: vi.fn(async (): Promise<IGlobalVariable> => {
    // Vitest hoists vi.mock above the imports, so shoehorn loads here.
    const { fromPartial } = await import('@total-typescript/shoehorn')

    const auth: IGlobalVariable['auth'] = {
      data: {},
      set: async (updates: IJSONObject): Promise<null> => {
        auth.data = { ...auth.data, ...updates }

        return null
      },
    }

    return fromPartial<IGlobalVariable>({ auth })
  }),
}))

vi.mock(import('@/models/app'), () => ({
  default: {
    findOneByKey: vi.fn().mockResolvedValue({
      key: 'telegram-bot',
      auth: {
        connectionType: 'user-added',
        supportsConnectionEdit: true,
        fields: [
          {
            key: 'token',
            label: 'Bot token',
            type: 'string',
            required: true,
          },
        ],
        verifyCredentials: mocks.verifyCredentials,
      },
    }),
  },
}))

describe(replaceConnectionCredentials, () => {
  let context: Context
  let owner: User
  let otherUser: User
  let connection: Connection

  beforeEach(async () => {
    vi.clearAllMocks()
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
    mocks.verifyCredentials.mockImplementationOnce(
      async ($: IGlobalVariable) => {
        expect($.auth.data).toStrictEqual({ token: 'new-token' })
        await $.auth.set({ screenName: 'New bot' })
      },
    )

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

    expect(vi.mocked(globalVariable)).toHaveBeenCalledWith({
      app: expect.objectContaining({ key: 'telegram-bot' }),
      user: owner,
    })

    const updated = await Connection.query().findById(connection.id)
    expect(updated!.formattedData).toStrictEqual({
      token: 'new-token',
      screenName: 'New bot',
    })
    expect(updated!.verified).toBe(true)
  })

  it('leaves the stored connection unchanged when verification fails', async () => {
    mocks.verifyCredentials.mockRejectedValueOnce(new Error('Invalid token'))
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
    ).rejects.toThrow('Invalid token')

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

    expect(mocks.verifyCredentials).not.toHaveBeenCalled()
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
    expect(mocks.verifyCredentials).not.toHaveBeenCalled()
  })
})
