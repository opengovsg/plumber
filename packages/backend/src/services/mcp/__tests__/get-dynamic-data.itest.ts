import { randomUUID } from 'node:crypto'

import type { IJSONObject } from '@plumber/types'
import { http, HttpResponse } from 'msw'
import { afterEach, describe, expect, it, vi } from 'vitest'

import apps from '@/apps'
import Connection from '@/models/connection'
import Flow from '@/models/flow'
import Step from '@/models/step'
import TableColumnMetadata from '@/models/table-column-metadata'
import User from '@/models/user'
import { server } from '@/test/msw/server'

import { getDynamicDataService } from '../get-dynamic-data'

const newUser = (label: string) =>
  User.query().insertAndFetch({
    id: randomUUID(),
    email: `get-dynamic-data-${label}-${randomUUID()}@example.com`,
  })

const createTile = async (user: User, name: string, columnNames: string[]) => {
  const table = await user.$relatedQuery('tables').insert({
    name,
    role: 'owner',
    db: 'pg',
  })

  const columns = await Promise.all(
    columnNames.map((columnName, position) =>
      TableColumnMetadata.query().insertAndFetch({
        name: columnName,
        tableId: table.id,
        position,
      }),
    ),
  )

  return { table, columns }
}

const setupFlowAndStep = async ({
  userId,
  appKey,
  key,
  parameters,
  connectionId,
}: {
  userId: string
  appKey: string
  key: string
  parameters: IJSONObject
  connectionId?: string
}) => {
  const flow = await Flow.query().insertAndFetch({
    id: randomUUID(),
    userId,
    name: 'Test Dynamic Flow',
    active: false,
  })

  // Insert a placeholder trigger so the flow has a valid trigger at position 1
  await Step.query().insertAndFetch({
    id: randomUUID(),
    flowId: flow.id,
    appKey: undefined,
    key: undefined,
    type: 'trigger',
    position: 1,
    parameters: {},
    status: 'incomplete',
  })

  const step = await Step.query().insertAndFetch({
    id: randomUUID(),
    flowId: flow.id,
    appKey,
    key,
    connectionId,
    type: 'action',
    position: 2,
    parameters,
    status: 'incomplete',
  })

  return { flow, step }
}

const findTilesDynamicData = (key: string) => {
  const command = apps.tiles.dynamicData?.find((data) => data.key === key)

  if (!command) {
    throw new Error(`Tiles has no dynamic data '${key}'`)
  }

  return command
}

describe(getDynamicDataService, () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('returns dynamic data for a valid step and key', async () => {
    const user = await newUser('basic')
    const { table } = await createTile(user, 'Thing One', [])

    const { step } = await setupFlowAndStep({
      userId: user.id,
      appKey: 'tiles',
      key: 'createTileRow',
      parameters: { tableId: table.id, rowData: [] },
    })

    const result = await getDynamicDataService({
      user,
      stepId: step.id,
      key: 'listTables',
    })

    expect(result).toStrictEqual([{ name: 'Thing One', value: table.id }])
  })

  it('merges parameters overrides into $.step.parameters before calling run()', async () => {
    const user = await newUser('params')
    const savedTile = await createTile(user, 'Saved Tile', ['Saved Column'])

    const overrideTile = await createTile(user, 'Override Tile', [
      'Override Column',
    ])

    const { step } = await setupFlowAndStep({
      userId: user.id,
      appKey: 'tiles',
      key: 'createTileRow',
      parameters: {
        tableId: savedTile.table.id,
        rowData: [],
        existingParam: 'existing-value',
      },
    })

    const listColumnsRun = vi.spyOn(findTilesDynamicData('listColumns'), 'run')

    const result = await getDynamicDataService({
      user,
      stepId: step.id,
      key: 'listColumns',
      parameters: {
        tableId: overrideTile.table.id,
        newParam: 'xyz',
        existingParam: 'overridden',
      },
    })

    expect(result).toStrictEqual([
      { name: 'Override Column', value: overrideTile.columns[0].id },
    ])
    const [[receivedGlobal]] = listColumnsRun.mock.calls
    expect(receivedGlobal.step.parameters.newParam).toBe('xyz')
    expect(receivedGlobal.step.parameters.existingParam).toBe('overridden')
  })

  it('throws if the dynamic data key does not exist on the app', async () => {
    const user = await newUser('bad-key')
    const { table } = await createTile(user, 'Tile', [])

    const { step } = await setupFlowAndStep({
      userId: user.id,
      appKey: 'tiles',
      key: 'createTileRow',
      parameters: { tableId: table.id, rowData: [] },
    })

    await expect(
      getDynamicDataService({
        user,
        stepId: step.id,
        key: 'nonExistentKey',
      }),
    ).rejects.toThrow(
      "Dynamic data key 'nonExistentKey' not found for app 'tiles'",
    )
  })

  it('throws if the dynamic data handler returns an error', async () => {
    const user = await newUser('error')

    // LetterSG's getTemplateFields returns a failed request as an error, not a throw.
    server.use(
      http.get(
        'https://staging.letters.gov.sg/api/v1/templates/:templateId',
        () =>
          HttpResponse.json({ message: 'Template not found' }, { status: 404 }),
      ),
    )

    const connection = await Connection.query().insertAndFetch({
      id: randomUUID(),
      key: 'lettersg',
      userId: user.id,
      verified: true,
      draft: false,
      formattedData: { apiKey: `test_${randomUUID()}` },
    })

    const { step } = await setupFlowAndStep({
      userId: user.id,
      appKey: 'lettersg',
      key: 'createLetter',
      parameters: { templateId: 'template-1', letterParams: [] },
      connectionId: connection.id,
    })

    await expect(
      getDynamicDataService({
        user,
        stepId: step.id,
        key: 'getTemplateFields',
      }),
    ).rejects.toThrow('Template not found')
  })

  it('throws if the user does not have access to the step', async () => {
    const owner = await newUser('owner')
    const intruder = await newUser('intruder')
    const { table } = await createTile(owner, 'Tile', [])

    const { step } = await setupFlowAndStep({
      userId: owner.id,
      appKey: 'tiles',
      key: 'createTileRow',
      parameters: { tableId: table.id, rowData: [] },
    })

    await expect(
      getDynamicDataService({
        user: intruder,
        stepId: step.id,
        key: 'listTables',
      }),
    ).rejects.toThrow('Step not found')
  })
})
