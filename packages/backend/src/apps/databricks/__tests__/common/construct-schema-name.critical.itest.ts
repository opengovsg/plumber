/**
 * Business rule: The Databricks schema comes from the connection owner's email,
 * never from editable connection data.
 */
import { randomBytes } from 'crypto'

import type { IGlobalVariable } from '@plumber/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import logger from '@/helpers/logger'
import Connection from '@/models/connection'
import User from '@/models/user'

import { checkSchemaExists } from '../../auth/check-schema-exists'
import { createSession } from '../../auth/create-client'
import isStillVerified from '../../auth/is-still-verified'

const mocks = vi.hoisted(() => ({
  openSession: vi.fn(),
  getSchemas: vi.fn(),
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

vi.mock('../../auth/token-persistence', () => ({
  getDatabricksToken: async () => 'token-value',
}))

async function createUser(): Promise<{ user: User; schemaName: string }> {
  const suffix = randomBytes(6).toString('hex')
  const user = await User.query().insertAndFetch({
    email: `Owner.${suffix}@Plumber.gov.sg`,
  })
  return { user, schemaName: `owner_${suffix}_plumber_gov_sg` }
}

async function insertConnection(
  userId: string | null,
  screenName: string,
  key = 'databricks',
): Promise<Connection> {
  return Connection.query().insertAndFetch({
    key,
    userId,
    formattedData: { screenName },
    verified: true,
  })
}

// $.auth.data holds a decoy, so reading in-memory data instead of the row fails.
function makeGlobalVariable(connection: Connection, runner: User) {
  return {
    auth: { connectionId: connection.id, data: { screenName: 'decoy_schema' } },
    user: runner,
    flow: { id: 'flow-id' },
    step: { id: 'step-id' },
  } as unknown as IGlobalVariable
}

describe('Databricks schema resolution', () => {
  let warn: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    warn = vi.spyOn(logger, 'warn')
    mocks.getSchemas.mockResolvedValue({ fetchAll: async () => [{}] })
    mocks.openSession.mockResolvedValue({
      getSchemas: mocks.getSchemas,
      close: async () => undefined,
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.clearAllMocks()
  })

  it("opens the owner's schema for a tampered screenName and logs the mismatch", async () => {
    const { user: owner, schemaName } = await createUser()
    const connection = await insertConnection(owner.id, 'victim_schema')

    const result = await createSession(makeGlobalVariable(connection, owner))

    expect(mocks.openSession).toHaveBeenCalledWith(
      expect.objectContaining({ initialSchema: schemaName }),
    )
    expect(result.schemaName).toBe(schemaName)
    expect(warn).toHaveBeenCalledWith(expect.any(String), {
      event: 'databricks-schema-mismatch',
      connectionId: connection.id,
      userId: owner.id,
      flowId: 'flow-id',
      stepId: 'step-id',
    })
    const logged = JSON.stringify(warn.mock.calls).toLowerCase()
    expect(logged).not.toContain(owner.email.toLowerCase())
    expect(logged).not.toContain(schemaName)
    expect(logged).not.toContain('victim_schema')
  })

  it('keeps the stored schema on a transferred connection', async () => {
    const { user: newOwner } = await createUser()
    const connection = await insertConnection(null, 'old_owner_schema')

    const result = await createSession(makeGlobalVariable(connection, newOwner))

    expect(mocks.openSession).toHaveBeenCalledWith(
      expect.objectContaining({ initialSchema: 'old_owner_schema' }),
    )
    expect(result.schemaName).toBe('old_owner_schema')
  })

  it("uses the owner's schema when a collaborator runs the step", async () => {
    const { user: owner, schemaName } = await createUser()
    const { user: collaborator } = await createUser()
    const connection = await insertConnection(owner.id, schemaName)

    const result = await createSession(
      makeGlobalVariable(connection, collaborator),
    )

    expect(mocks.openSession).toHaveBeenCalledWith(
      expect.objectContaining({ initialSchema: schemaName }),
    )
    expect(result.schemaName).toBe(schemaName)
  })

  it('refuses a connection of another app', async () => {
    const { user: collaborator } = await createUser()
    // Collaborator-added connections are ownerless with editable data.
    const connection = await insertConnection(null, 'victim_schema', 'slack')

    await expect(
      createSession(makeGlobalVariable(connection, collaborator)),
    ).rejects.toThrow('Not connected to databricks')
    expect(mocks.openSession).not.toHaveBeenCalled()
  })

  it('checks that the derived schema exists', async () => {
    const { user: owner, schemaName } = await createUser()
    const connection = await insertConnection(owner.id, 'victim_schema')

    await expect(
      checkSchemaExists(makeGlobalVariable(connection, owner)),
    ).resolves.toBe(true)

    expect(mocks.openSession).toHaveBeenCalledWith(
      expect.objectContaining({ initialSchema: undefined }),
    )
    expect(mocks.getSchemas).toHaveBeenCalledWith(
      expect.objectContaining({ schemaName }),
    )
  })

  it('rechecks a verified connection whose stored schema is not the derived one', async () => {
    const { user: owner, schemaName } = await createUser()
    const connection = await insertConnection(owner.id, 'victim_schema')
    mocks.getSchemas.mockResolvedValue({ fetchAll: async () => [] })

    await expect(
      isStillVerified(makeGlobalVariable(connection, owner)),
    ).resolves.toBe(false)
    expect(mocks.getSchemas).toHaveBeenCalledWith(
      expect.objectContaining({ schemaName }),
    )
  })
})
