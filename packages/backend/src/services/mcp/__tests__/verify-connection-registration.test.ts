import type { IApp } from '@plumber/types'
import type { QueryResultRow } from 'pg'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { FORMSG_WEBHOOK_VERIFICATION_MESSAGE } from '@/apps/formsg/common/webhook-settings'
import User from '@/models/user'
import { recordModelQueries } from '@/test/record-queries'
import type { QueryRecording } from '@/test/record-queries'

import { verifyConnectionRegistrationService } from '../verify-connection-registration'

const mocks = vi.hoisted(() => ({
  verifyConnectionRegistration:
    vi.fn<
      NonNullable<NonNullable<IApp['auth']>['verifyConnectionRegistration']>
    >(),
}))

vi.mock(import('@/apps'), () => ({
  default: {
    formsg: {
      key: 'formsg',
      auth: {
        connectionRegistrationType: 'per-step' as const,
        verifyConnectionRegistration: mocks.verifyConnectionRegistration,
      },
    },
  },
}))

describe(verifyConnectionRegistrationService, () => {
  const user = User.fromDatabaseJson({
    id: 'user-1',
    email: 'test@example.com',
  })

  let modelQueries: QueryRecording
  // The rows the user's access-checked lookups find. Undefined when none matches.
  let stepRow: QueryResultRow | undefined
  let connectionRow: QueryResultRow | undefined
  let flowRow: QueryResultRow | undefined

  beforeEach(() => {
    vi.clearAllMocks()
    stepRow = { id: 'step-1', app_key: 'formsg', flow_id: 'flow-1' }
    connectionRow = { id: 'conn-1', key: 'formsg', user_id: 'user-1' }
    flowRow = { id: 'flow-1', name: 'Test' }

    // The step and connection lookups are only answered when they check access for user-1.
    modelQueries = recordModelQueries(({ statement, bindings }) => {
      const isUsersLookup = (id: string) =>
        bindings.includes(id) && bindings.includes('user-1')

      if (statement.startsWith('select steps.* from steps')) {
        return { rows: stepRow && isUsersLookup('step-1') ? [stepRow] : [] }
      }

      if (statement.startsWith('select connections.* from connections')) {
        return {
          rows: connectionRow && isUsersLookup('conn-1') ? [connectionRow] : [],
        }
      }

      if (statement.startsWith('select flows.*')) {
        return { rows: flowRow && bindings.includes('flow-1') ? [flowRow] : [] }
      }
    })
  })

  afterEach(() => {
    modelQueries.restore()
  })

  it('returns VERIFIED when registrationVerified is true', async () => {
    mocks.verifyConnectionRegistration.mockResolvedValue({
      registrationVerified: true,
      message: FORMSG_WEBHOOK_VERIFICATION_MESSAGE.VERIFIED,
    })

    const result = await verifyConnectionRegistrationService(
      user,
      'step-1',
      'conn-1',
    )

    expect(result.status).toBe('VERIFIED')
  })

  it('returns ANOTHER_ENDPOINT when message matches that constant', async () => {
    mocks.verifyConnectionRegistration.mockResolvedValue({
      registrationVerified: false,
      message: FORMSG_WEBHOOK_VERIFICATION_MESSAGE.ANOTHER_ENDPOINT,
    })

    const result = await verifyConnectionRegistrationService(
      user,
      'step-1',
      'conn-1',
    )

    expect(result.status).toBe('ANOTHER_ENDPOINT')
    expect(result.message).toBe(
      FORMSG_WEBHOOK_VERIFICATION_MESSAGE.ANOTHER_ENDPOINT,
    )
  })

  it('returns ANOTHER_PIPE when message matches that constant', async () => {
    mocks.verifyConnectionRegistration.mockResolvedValue({
      registrationVerified: false,
      message: FORMSG_WEBHOOK_VERIFICATION_MESSAGE.ANOTHER_PIPE,
    })

    const result = await verifyConnectionRegistrationService(
      user,
      'step-1',
      'conn-1',
    )

    expect(result.status).toBe('ANOTHER_PIPE')
    expect(result.message).toBe(
      FORMSG_WEBHOOK_VERIFICATION_MESSAGE.ANOTHER_PIPE,
    )
  })

  it('returns UNREGISTERED when registrationVerified is false and message is undefined', async () => {
    mocks.verifyConnectionRegistration.mockResolvedValue({
      registrationVerified: false,
      message: undefined,
    })

    const result = await verifyConnectionRegistrationService(
      user,
      'step-1',
      'conn-1',
    )

    expect(result.status).toBe('UNREGISTERED')
  })

  it('throws when message is an auth/network error (UNAUTHORIZED)', async () => {
    mocks.verifyConnectionRegistration.mockResolvedValue({
      registrationVerified: false,
      message: FORMSG_WEBHOOK_VERIFICATION_MESSAGE.UNAUTHORIZED,
    })

    await expect(
      verifyConnectionRegistrationService(user, 'step-1', 'conn-1'),
    ).rejects.toThrow(FORMSG_WEBHOOK_VERIFICATION_MESSAGE.UNAUTHORIZED)
  })

  describe('guard branches', () => {
    it('throws when step is not found', async () => {
      stepRow = undefined

      await expect(
        verifyConnectionRegistrationService(user, 'step-1', 'conn-1'),
      ).rejects.toThrow('Step not found')
    })

    it('throws when connection is not found', async () => {
      connectionRow = undefined

      await expect(
        verifyConnectionRegistrationService(user, 'step-1', 'conn-1'),
      ).rejects.toThrow('Connection not found')
    })

    it('throws when connection belongs to another user', async () => {
      connectionRow = { id: 'conn-1', key: 'formsg', user_id: 'other-user' }

      await expect(
        verifyConnectionRegistrationService(user, 'step-1', 'conn-1'),
      ).rejects.toThrow(
        'You cannot use a personal connection that you do not own',
      )
    })

    it('throws when connection app does not match step app', async () => {
      connectionRow = { id: 'conn-1', key: 'slack', user_id: 'user-1' }

      await expect(
        verifyConnectionRegistrationService(user, 'step-1', 'conn-1'),
      ).rejects.toThrow('Connection app does not match step app')
    })

    it('throws when app does not support connection registration verification', async () => {
      // Use an appKey not present in the mocked apps registry
      stepRow = { id: 'step-1', app_key: 'slack', flow_id: 'flow-1' }
      connectionRow = { id: 'conn-1', key: 'slack', user_id: 'user-1' }

      await expect(
        verifyConnectionRegistrationService(user, 'step-1', 'conn-1'),
      ).rejects.toThrow(
        'App does not support connection registration verification',
      )
    })

    it('throws when flow is not found', async () => {
      flowRow = undefined

      await expect(
        verifyConnectionRegistrationService(user, 'step-1', 'conn-1'),
      ).rejects.toThrow('Flow not found')
    })
  })
})
