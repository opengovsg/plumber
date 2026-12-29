import { describe, expect, it } from 'vitest'

import { getConnectionToCopy } from '../duplicate-step-connection'

describe('getConnectionToCopy', () => {
  it('copies a connection of the same app', () => {
    expect(
      getConnectionToCopy({
        appKey: 'slack',
        connection: { id: 'connection-id', key: 'slack' },
      }),
    ).toEqual({ id: 'connection-id' })
  })

  it('drops a legacy connection of another app', () => {
    expect(
      getConnectionToCopy({
        appKey: 'telegram-bot',
        connection: { id: 'connection-id', key: 'slack' },
      }),
    ).toBeUndefined()
  })

  it('keeps a connection whose app is unknown', () => {
    expect(
      getConnectionToCopy({
        appKey: 'slack',
        connection: { id: 'connection-id' },
      }),
    ).toEqual({ id: 'connection-id' })
  })

  it('returns nothing without a connection', () => {
    expect(getConnectionToCopy({ appKey: 'slack' })).toBeUndefined()
  })
})
