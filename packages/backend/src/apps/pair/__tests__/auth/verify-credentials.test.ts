import type { IGlobalVariable } from '@plumber/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ConnectionVerificationError } from '@/errors/graphql-errors'

const mocks = vi.hoisted(() => ({
  getAssistant: vi.fn(),
  findById: vi.fn(),
  otherConnections: vi.fn(),
  whereNot: vi.fn(),
  logWarn: vi.fn(),
}))

vi.mock('@/helpers/logger', () => ({
  default: { warn: mocks.logWarn },
}))

vi.mock('@/apps/pair/common/assistants-api', () => ({
  getAssistant: mocks.getAssistant,
}))

vi.mock('@/models/connection', () => ({
  default: {
    query: () => ({
      findById: mocks.findById,
      where: () => {
        const builder = {
          whereNot: (...args: unknown[]) => {
            mocks.whereNot(...args)
            return builder
          },
          then: (resolve: (value: unknown) => unknown) =>
            resolve(mocks.otherConnections()),
        }
        return builder
      },
    }),
  },
}))

import { PAIR_CONNECTION_ERROR_CODES } from '../../auth/connection-errors'
import isStillVerified from '../../auth/is-still-verified'
import verifyCredentials from '../../auth/verify-credentials'

const ASSISTANT = {
  id: 'assistant_1',
  name: 'Leave assistant',
  outputFieldsLastModified: '2026-12-01T00:00:00.000Z',
}

const verifyAndCatch = async (
  $: IGlobalVariable,
): Promise<ConnectionVerificationError> => {
  try {
    await verifyCredentials($)
  } catch (error) {
    if (error instanceof ConnectionVerificationError) {
      return error
    }
    throw error
  }
  throw new Error('Expected verifyCredentials to throw')
}

describe('Pair connection auth', () => {
  let $: IGlobalVariable

  beforeEach(() => {
    $ = {
      app: { key: 'pair' },
      user: { id: 'user-id' },
      auth: {
        connectionId: 'connection-id',
        data: { apiKey: ' pair_sk_live_abc ' },
        set: vi.fn(),
      },
    } as unknown as IGlobalVariable

    mocks.findById.mockResolvedValue({ formattedData: { apiKey: 'old' } })
    mocks.otherConnections.mockReturnValue([])
    mocks.getAssistant.mockResolvedValue({ ok: true, data: ASSISTANT })
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  describe('verifyCredentials', () => {
    it('stores the assistant id and names the connection after the assistant', async () => {
      await verifyCredentials($)

      expect(mocks.getAssistant).toHaveBeenCalledWith($, 'pair_sk_live_abc')
      expect(mocks.whereNot).toHaveBeenCalledWith({ id: 'connection-id' })
      expect($.auth.set).toHaveBeenCalledWith({
        apiKey: 'pair_sk_live_abc',
        assistantId: 'assistant_1',
        outputFieldsLastModified: '2026-12-01T00:00:00.000Z',
        screenName: 'Leave assistant',
      })
    })

    it('accepts a new key for the same assistant', async () => {
      mocks.findById.mockResolvedValueOnce({
        formattedData: { assistantId: 'assistant_1' },
      })

      await verifyCredentials($)

      expect($.auth.set).toHaveBeenCalled()
    })

    it('rejects an empty key', async () => {
      $.auth.data = { apiKey: '  ' }

      const error = await verifyAndCatch($)

      expect(error.message).toBe('Enter the API key from Pair')
      expect(mocks.getAssistant).not.toHaveBeenCalled()
    })

    it.each([
      [
        { type: 'pair-error', code: 'UNAUTHORIZED' },
        'This API key is not valid.',
      ],
      [
        { type: 'pair-error', code: 'API_KEY_EXPIRED' },
        'This API key has expired.',
      ],
      [
        { type: 'pair-error', code: 'API_DISABLED' },
        'The Assistants API is turned off for this assistant.',
      ],
      [{ type: 'network-error' }, "Can't reach Pair right now."],
      [{ type: 'http-error', status: 403 }, "Can't reach Pair right now."],
      [
        { type: 'unexpected-body' },
        'Pair sent a response that Plumber could not read.',
      ],
    ])('shows %o as "%s"', async (failure, headline) => {
      mocks.getAssistant.mockResolvedValueOnce({ ok: false, failure })

      const error = await verifyAndCatch($)

      expect(error.message.split('\n')[0]).toBe(headline)
      expect(error.extensions.code).toBe(PAIR_CONNECTION_ERROR_CODES.failed)
      expect($.auth.set).not.toHaveBeenCalled()
    })

    it('rejects a key for a different assistant when editing a connection', async () => {
      mocks.findById.mockResolvedValueOnce({
        formattedData: { assistantId: 'assistant_2' },
      })

      const error = await verifyAndCatch($)

      expect(error.extensions.code).toBe(
        PAIR_CONNECTION_ERROR_CODES.differentAssistant,
      )
      expect(error.message).toContain('Leave assistant')
      expect($.auth.set).not.toHaveBeenCalled()
    })

    it('rejects an assistant the user has already added', async () => {
      mocks.otherConnections.mockReturnValueOnce([
        { formattedData: { assistantId: 'assistant_2' } },
        { formattedData: { assistantId: 'assistant_1' } },
      ])

      const error = await verifyAndCatch($)

      expect(error.extensions.code).toBe(
        PAIR_CONNECTION_ERROR_CODES.alreadyAdded,
      )
      expect($.auth.set).not.toHaveBeenCalled()
    })
  })

  describe('isStillVerified', () => {
    beforeEach(() => {
      $.auth.data = {
        apiKey: 'pair_sk_live_abc',
        assistantId: 'assistant_1',
        outputFieldsLastModified: null,
      }
    })

    it('follows an assistant rename', async () => {
      mocks.getAssistant.mockResolvedValueOnce({
        ok: true,
        data: { ...ASSISTANT, name: 'Leave and claims assistant' },
      })

      await expect(isStillVerified($)).resolves.toBe(true)
      expect($.auth.set).toHaveBeenCalledWith({
        screenName: 'Leave and claims assistant',
      })
    })

    it('throws the headline of the failure message', async () => {
      mocks.getAssistant.mockResolvedValueOnce({
        ok: false,
        failure: { type: 'pair-error', code: 'UNAUTHORIZED' },
      })

      await expect(isStillVerified($)).rejects.toThrow(
        /^This API key is not valid\.$/,
      )
    })
  })
})
