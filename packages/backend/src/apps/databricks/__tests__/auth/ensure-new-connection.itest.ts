import { randomUUID } from 'crypto'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { getLdFlagValue } from '@/helpers/launch-darkly'
import Connection from '@/models/connection'
import User from '@/models/user'

import { ensureDatabricksConnection } from '../../auth/ensure-new-connection'
import getSystemAddedConnections from '../../auth/get-system-added-connections'
import { listDatabricksConnectionsForNewStep } from '../../auth/list-for-new-step'
import { resolveDatabricksCredentials } from '../../auth/resolve-credentials'
import { APP_KEY } from '../../common/constants'
import { constructSchemaNameFromEmail } from '../../common/construct-schema-name'

vi.mock('@/helpers/launch-darkly', () => ({
  getLdFlagValue: vi.fn(),
}))

const NEW_ENV = {
  DATABRICKS_NEW_SERVER_HOSTNAME: 'new.example',
  DATABRICKS_NEW_HTTP_PATH: '/sql/new',
  DATABRICKS_NEW_CATALOG: 'new_catalog',
  DATABRICKS_NEW_CLIENT_ID: 'new-client',
  DATABRICKS_NEW_CLIENT_SECRET: 'new-client-value',
} as const

const stubNewEnv = () => {
  for (const [key, value] of Object.entries(NEW_ENV)) {
    vi.stubEnv(key, value)
  }
}

const stubGate = (enabled: boolean) => {
  vi.mocked(getLdFlagValue).mockResolvedValue(enabled)
}

const storesCredentials = (connection: Connection): boolean => {
  const blob = JSON.stringify(connection.formattedData ?? {})

  return blob.includes('clientId') || blob.includes('clientSecret')
}

const pointerMatches = (
  connection: Connection,
  generation: 'legacy' | 'new',
): boolean => {
  const raw = connection.formattedData?.env

  if (typeof raw !== 'string') {
    return false
  }

  let parsed: unknown

  try {
    parsed = JSON.parse(raw)
  } catch {
    return false
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return false
  }

  const record = parsed as Record<string, unknown>
  const keys = Object.keys(record).sort()

  if (keys.length !== 2 || keys[0] !== 'catalog' || keys[1] !== 'hostname') {
    return false
  }

  if (
    typeof record.hostname !== 'string' ||
    typeof record.catalog !== 'string'
  ) {
    return false
  }

  const credentials = resolveDatabricksCredentials(generation)

  return (
    record.hostname === credentials.serverHostname &&
    record.catalog === credentials.catalog
  )
}

const expectFreshRow = (
  row: Connection,
  generation: 'legacy' | 'new',
  email: string,
) => {
  const other = generation === 'new' ? 'legacy' : 'new'
  expect(row.formattedData?.generation).toBe(generation)
  expect(row.verified).toBe(false)
  expect(row.draft).toBe(false)
  expect(row.formattedData?.screenName).toBe(
    constructSchemaNameFromEmail(email),
  )
  expect(pointerMatches(row, generation)).toBe(true)
  expect(pointerMatches(row, other)).toBe(false)
  expect(storesCredentials(row)).toBe(false)
}

const createUser = async (): Promise<User> =>
  User.query().insertAndFetch({
    id: randomUUID(),
    email: `owner-${randomUUID()}@plumber.gov.sg`,
  })

const insertLegacyRow = async (
  user: User,
  generation?: 'legacy',
): Promise<void> => {
  await user.$relatedQuery('connections').insert({
    key: APP_KEY,
    formattedData: {
      screenName: constructSchemaNameFromEmail(user.email),
      ...(generation ? { generation } : {}),
      env: JSON.stringify({ hostname: 'kept', catalog: 'kept' }),
    },
    verified: true,
    draft: false,
  })
}

const insertNewRow = async (user: User): Promise<void> => {
  await user.$relatedQuery('connections').insert({
    key: APP_KEY,
    formattedData: {
      screenName: constructSchemaNameFromEmail(user.email),
      generation: 'new',
      env: JSON.stringify({ hostname: 'kept-new', catalog: 'kept-new' }),
    },
    verified: true,
    draft: false,
  })
}

const generationOf = (connection: Connection): string =>
  (connection.formattedData?.generation as string | undefined) ?? 'legacy'

const rowsFor = async (user: User): Promise<Connection[]> =>
  user
    .$relatedQuery('connections')
    .where({ key: APP_KEY })
    .orderBy('created_at', 'asc')

describe('ensureDatabricksConnection', () => {
  beforeEach(async () => {
    await Connection.query().delete()
    stubNewEnv()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.mocked(getLdFlagValue).mockReset()
  })

  it('inserts one new row when the user has zero rows and the gate is on', async () => {
    stubGate(true)
    const user = await createUser()

    const listed = await getSystemAddedConnections(user)
    const rows = await rowsFor(user)

    expect(listed).toHaveLength(1)
    expect(listed[0].formattedData?.generation).toBe('new')
    expect(rows).toHaveLength(1)
    expectFreshRow(rows[0], 'new', user.email)
  })

  it('inserts one legacy row when the gate is off even if ensure is requested', async () => {
    stubGate(false)
    const user = await createUser()

    await ensureDatabricksConnection(user, true)

    const rows = await rowsFor(user)
    expect(rows).toHaveLength(1)
    expectFreshRow(rows[0], 'legacy', user.email)
  })

  it('adds one new row beside an existing legacy row when the gate is on', async () => {
    stubGate(true)
    const user = await createUser()
    await insertLegacyRow(user)

    await ensureDatabricksConnection(user, true)

    const rows = await rowsFor(user)
    expect(rows).toHaveLength(2)
    const legacy = rows.find((row) => row.verified === true)
    const created = rows.find((row) => row.formattedData?.generation === 'new')

    if (!legacy || !created) {
      throw new Error('expected a legacy row and a new row')
    }

    expect(legacy.formattedData?.generation).toBeUndefined()
    expect(legacy.formattedData?.env).toBe(
      JSON.stringify({ hostname: 'kept', catalog: 'kept' }),
    )
    expectFreshRow(created, 'new', user.email)
  })

  it('lists nothing new from My Apps when a legacy row already exists', async () => {
    stubGate(true)
    const user = await createUser()
    await insertLegacyRow(user, 'legacy')

    const listed = await getSystemAddedConnections(user)
    const rows = await rowsFor(user)

    expect(listed).toHaveLength(1)
    expect(rows).toHaveLength(1)
    expect(rows[0].formattedData?.generation).toBe('legacy')
    expect(rows[0].verified).toBe(true)
    expect(listed[0].id).toBe(rows[0].id)
  })

  it('returns one new row for a new step when a legacy row already exists', async () => {
    stubGate(true)
    const user = await createUser()
    await insertLegacyRow(user, 'legacy')

    const first = await listDatabricksConnectionsForNewStep(user)
    const second = await listDatabricksConnectionsForNewStep(user)
    const rows = await rowsFor(user)
    const created = rows.find((row) => row.formattedData?.generation === 'new')

    const legacy = rows.find(
      (row) => row.formattedData?.generation === 'legacy',
    )

    expect(first).toHaveLength(1)
    expect(second).toHaveLength(1)
    expect(rows).toHaveLength(2)

    if (!created || !legacy) {
      throw new Error('expected a legacy row and a new row')
    }

    expect(first[0].id).toBe(created.id)
    expect(second[0].id).toBe(created.id)
    expect(legacy.verified).toBe(true)
    expect(created.verified).toBe(false)
  })

  it('keeps an existing new row when the gate turns off', async () => {
    stubGate(true)
    const user = await createUser()
    await ensureDatabricksConnection(user, true)
    stubGate(false)

    await ensureDatabricksConnection(user, true)
    const listed = await listDatabricksConnectionsForNewStep(user)
    const rows = await rowsFor(user)

    expect(rows).toHaveLength(1)
    expect(rows[0].formattedData?.generation).toBe('new')
    expect(listed).toHaveLength(1)
    expect(listed[0].id).toBe(rows[0].id)
  })

  it('inserts one new row when two ensures run together', async () => {
    stubGate(true)
    const user = await createUser()

    await Promise.all([
      ensureDatabricksConnection(user, true),
      ensureDatabricksConnection(user, true),
    ])

    const rows = await rowsFor(user)
    expect(rows).toHaveLength(1)
    expect(rows[0].formattedData?.generation).toBe('new')
  })

  type Scenario = 'legacy only' | 'no rows' | 'legacy and new'

  type Caller = 'My Apps' | 'step config' | 'new-step list'

  const SETUP: Record<Scenario, (user: User) => Promise<void>> = {
    'legacy only': (user) => insertLegacyRow(user, 'legacy'),
    'no rows': async () => undefined,
    'legacy and new': async (user) => {
      await insertLegacyRow(user, 'legacy')
      await insertNewRow(user)
    },
  }

  // [scenario, gate, caller, stored generations after, generations listed for a new step]
  const MATRIX: [Scenario, boolean, Caller, string[], string[] | null][] = [
    ['legacy only', false, 'My Apps', ['legacy'], null],
    ['legacy only', false, 'step config', ['legacy'], null],
    ['legacy only', false, 'new-step list', ['legacy'], ['legacy']],
    ['legacy only', true, 'My Apps', ['legacy'], null],
    ['legacy only', true, 'step config', ['legacy', 'new'], null],
    ['legacy only', true, 'new-step list', ['legacy', 'new'], ['new']],
    ['no rows', false, 'My Apps', ['legacy'], null],
    ['no rows', false, 'step config', ['legacy'], null],
    ['no rows', false, 'new-step list', ['legacy'], ['legacy']],
    ['no rows', true, 'My Apps', ['new'], null],
    ['no rows', true, 'step config', ['new'], null],
    ['no rows', true, 'new-step list', ['new'], ['new']],
    ['legacy and new', false, 'My Apps', ['legacy', 'new'], null],
    ['legacy and new', false, 'step config', ['legacy', 'new'], null],
    [
      'legacy and new',
      false,
      'new-step list',
      ['legacy', 'new'],
      ['legacy', 'new'],
    ],
    ['legacy and new', true, 'My Apps', ['legacy', 'new'], null],
    ['legacy and new', true, 'step config', ['legacy', 'new'], null],
    ['legacy and new', true, 'new-step list', ['legacy', 'new'], ['new']],
  ]

  it.each(MATRIX)(
    '%s, gate %s, %s: stores %j and lists %j',
    async (scenario, gate, caller, stored, listedForNewStep) => {
      stubGate(gate)
      const user = await createUser()
      await SETUP[scenario](user)

      let listed: { id: string }[] | null = null

      if (caller === 'My Apps') {
        await getSystemAddedConnections(user)
      } else if (caller === 'step config') {
        await ensureDatabricksConnection(user, true)
      } else {
        listed = await listDatabricksConnectionsForNewStep(user)
      }

      const rows = await rowsFor(user)
      expect(rows.map(generationOf).sort()).toStrictEqual(stored)

      const byId = new Map(rows.map((row) => [row.id, generationOf(row)]))

      const listedGenerations =
        listed === null
          ? null
          : listed.map((connection) => byId.get(connection.id)).sort()

      expect(listedGenerations).toStrictEqual(listedForNewStep)
    },
  )
})
