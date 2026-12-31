import type { IJSONObject, ITemplate, ITemplateStep } from '@plumber/types'
import type { Transaction } from 'objection'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import { tilesClient } from '@/config/tiles-database'
import { generateMockUser } from '@/graphql/__tests__/mutations/flow.mock'
import { createFlowFromTemplate } from '@/helpers/flow-templates'
import Flow from '@/models/flow'
import TableMetadata from '@/models/table-metadata'
import * as tableFunctions from '@/models/tiles/pg/table-functions'

const { TEST_TEMPLATES } = vi.hoisted(() => {
  // Postgres rejects NUL in text and jsonb values, so writes containing it fail.
  const NUL = '\u0000'

  const trigger: ITemplateStep = {
    position: 1,
    appKey: 'formsg',
    eventKey: 'newSubmission',
  }

  const tile = (
    position: number,
    rowData: IJSONObject[] = [{ Email: 'a@open.gov.sg' }],
  ): ITemplateStep => ({
    position,
    appKey: 'tiles',
    eventKey: 'createTileRow',
    templateData: { name: 'Table', columns: ['Email'], rowData },
  })

  const ifThen = (config: ITemplateStep['config']): ITemplateStep => ({
    position: 3,
    appKey: 'toolbox',
    eventKey: 'ifThen',
    config,
  })

  const email = (
    position: number,
    parameters: IJSONObject = {},
  ): ITemplateStep => ({
    position,
    appKey: 'postman',
    eventKey: 'sendTransactionalEmail',
    parameters,
  })

  const template = (
    id: string,
    steps: ITemplateStep[],
    name: string = id,
  ): ITemplate => ({
    id,
    name,
    description: '',
    steps,
  })

  return {
    TEST_TEMPLATES: {
      valid: template('00000000-0000-4000-8000-000000000001', [
        trigger,
        tile(2),
        ifThen({ endStepId: '<<step_id_4>>' }),
        email(4),
      ]),
      unknownStep: template('00000000-0000-4000-8000-000000000002', [
        trigger,
        tile(2),
        ifThen({ endStepId: '<<step_id_9>>' }),
        email(4),
      ]),
      boundaryBeforeBlock: template('00000000-0000-4000-8000-000000000003', [
        trigger,
        tile(2),
        ifThen({ endStepId: '<<step_id_1>>' }),
        email(4),
      ]),
      nonMrfApproval: template('00000000-0000-4000-8000-000000000004', [
        trigger,
        tile(2),
        {
          ...email(4),
          config: { approval: { branch: 'reject', stepId: '<<step_id_1>>' } },
        },
      ]),
      unknownColumn: template('00000000-0000-4000-8000-000000000005', [
        trigger,
        tile(2, [{ Missing: 'a@open.gov.sg' }]),
      ]),
      oneTile: template('00000000-0000-4000-8000-000000000006', [
        trigger,
        tile(2),
      ]),
      twoTiles: template('00000000-0000-4000-8000-000000000007', [
        trigger,
        tile(2),
        tile(3),
        email(4),
      ]),
      badRows: template('00000000-0000-4000-8000-000000000008', [
        trigger,
        tile(2, [{ Email: NUL }]),
      ]),
      laterTileBadRows: template('00000000-0000-4000-8000-000000000009', [
        trigger,
        tile(2),
        tile(3, [{ Email: NUL }]),
      ]),
      laterTileUnknownColumn: template('00000000-0000-4000-8000-00000000000a', [
        trigger,
        tile(2),
        tile(3, [{ Missing: 'a@open.gov.sg' }]),
      ]),
      badStepAfterTiles: template('00000000-0000-4000-8000-00000000000b', [
        trigger,
        tile(2),
        tile(3),
        email(4, { body: NUL }),
      ]),
      // flows.name is varchar(255).
      longNameWithTiles: template(
        '00000000-0000-4000-8000-00000000000c',
        [trigger, tile(2), tile(3)],
        'x'.repeat(256),
      ),
      noTile: template('00000000-0000-4000-8000-00000000000d', [
        trigger,
        email(2),
      ]),
      noTileBadStep: template('00000000-0000-4000-8000-00000000000e', [
        trigger,
        email(2, { body: NUL }),
      ]),
    },
  }
})

vi.mock('@/db/storage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/db/storage')>()

  return {
    ...actual,
    TEMPLATES: [...actual.TEMPLATES, ...Object.values(TEST_TEMPLATES)],
  }
})

vi.mock('@/models/tiles/pg/table-functions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/models/tiles/pg/table-functions')>()),
}))

const realCreateTable = tableFunctions.createTable

// A deferred unique check fails at COMMIT, so Postgres rejects the commit itself.
const COMMIT_GUARD_TABLE = 'template_commit_guard'

type TransactionCallback = (trx: Transaction) => Promise<Flow>

const wrapNextTransaction = (
  wrap: (callback: TransactionCallback) => Promise<Flow>,
): void => {
  vi.spyOn(Flow, 'transaction').mockImplementationOnce(
    wrap as unknown as typeof Flow.transaction,
  )
}

const listTileTables = async (): Promise<string[]> =>
  await tilesClient('information_schema.tables')
    .where({ table_schema: 'public' })
    .pluck('table_name')

const listNewTileTables = async (before: string[]): Promise<string[]> =>
  (await listTileTables()).filter((table) => !before.includes(table))

const countTableMetadata = async (): Promise<number> =>
  await TableMetadata.query().withSoftDeleted().resultSize()

const countFlows = async (): Promise<number> =>
  await Flow.query().withSoftDeleted().resultSize()

const expectNothingCreated = async (before: string[]): Promise<void> => {
  expect(await listNewTileTables(before)).toEqual([])
  expect(await countTableMetadata()).toBe(0)
  expect(await countFlows()).toBe(0)
}

beforeAll(async () => {
  await Flow.knex().raw(
    `CREATE TABLE IF NOT EXISTS ${COMMIT_GUARD_TABLE} (id integer, CONSTRAINT ${COMMIT_GUARD_TABLE}_id_key UNIQUE (id) DEFERRABLE INITIALLY DEFERRED)`,
  )
})

afterAll(async () => {
  await Flow.knex().schema.dropTableIfExists(COMMIT_GUARD_TABLE)
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('createFlowFromTemplate tile cleanup', () => {
  it('creates one tile table for a valid template', async () => {
    const user = await generateMockUser('owner')
    const before = await listTileTables()

    await createFlowFromTemplate(TEST_TEMPLATES.valid.id, user)

    expect(await listNewTileTables(before)).toHaveLength(1)
  })

  it('keeps every tile table of a successful multi-tile template', async () => {
    const user = await generateMockUser('owner')
    const before = await listTileTables()

    await createFlowFromTemplate(TEST_TEMPLATES.twoTiles.id, user)

    const tableIds = await TableMetadata.query().pluck('id')

    expect(tableIds).toHaveLength(2)
    expect((await listNewTileTables(before)).sort()).toEqual(tableIds.sort())
  })

  it('creates a flow without a tile table for a template without tiles', async () => {
    const user = await generateMockUser('owner')
    const before = await listTileTables()

    const flow = await createFlowFromTemplate(TEST_TEMPLATES.noTile.id, user)

    expect(flow.config?.templateConfig?.tileId).toBeUndefined()
    expect(await listNewTileTables(before)).toEqual([])
  })

  it.each([
    ['an unknown step reference', TEST_TEMPLATES.unknownStep],
    ['a boundary before its block', TEST_TEMPLATES.boundaryBeforeBlock],
    ['a rejection branch without an MRF step', TEST_TEMPLATES.nonMrfApproval],
    ['a row key that is not a column', TEST_TEMPLATES.unknownColumn],
    ['a failed step write without tiles', TEST_TEMPLATES.noTileBadStep],
  ])('leaves no tile table for %s', async (_name, template) => {
    const user = await generateMockUser('owner')
    const before = await listTileTables()

    await expect(createFlowFromTemplate(template.id, user)).rejects.toThrow()

    await expectNothingCreated(before)
  })

  it.each([
    ['the sample rows cannot be written', TEST_TEMPLATES.badRows],
    ['a later tile cannot write its rows', TEST_TEMPLATES.laterTileBadRows],
    [
      'a later tile has a row key that is not a column',
      TEST_TEMPLATES.laterTileUnknownColumn,
    ],
  ])('drops the tile tables when %s', async (_name, template) => {
    const user = await generateMockUser('owner')
    const before = await listTileTables()

    await expect(createFlowFromTemplate(template.id, user)).rejects.toThrow(
      'Creation of tile ran into an issue',
    )

    await expectNothingCreated(before)
  })

  it('drops the tile tables when a step write fails', async () => {
    const user = await generateMockUser('owner')
    const before = await listTileTables()

    await expect(
      createFlowFromTemplate(TEST_TEMPLATES.badStepAfterTiles.id, user),
    ).rejects.toThrow(/unsupported Unicode escape sequence/)

    await expectNothingCreated(before)
  })

  it('drops the tile tables when the flow write fails', async () => {
    const user = await generateMockUser('owner')
    const before = await listTileTables()

    await expect(
      createFlowFromTemplate(TEST_TEMPLATES.longNameWithTiles.id, user),
    ).rejects.toThrow(/value too long/)

    await expectNothingCreated(before)
  })

  it('drops the tile table when table creation fails after creating it', async () => {
    const user = await generateMockUser('owner')
    const before = await listTileTables()
    const createTableThenLoseReply = (async (
      tableId: string,
      columnIds: string[],
    ) => {
      await realCreateTable(tableId, columnIds)
      throw new Error('Connection terminated unexpectedly')
    }) as unknown as typeof realCreateTable

    vi.spyOn(tableFunctions, 'createTable').mockImplementationOnce(
      createTableThenLoseReply,
    )

    await expect(
      createFlowFromTemplate(TEST_TEMPLATES.oneTile.id, user),
    ).rejects.toThrow('Creation of tile ran into an issue')

    await expectNothingCreated(before)
  })

  it('keeps a table that already used the new tile id', async () => {
    const user = await generateMockUser('owner')
    const before = await listTileTables()
    // The first call stands in for a table that already used this id.
    const createExistingTableFirst = (async (
      tableId: string,
      columnIds: string[],
    ) => {
      await realCreateTable(tableId, columnIds)
      await realCreateTable(tableId, columnIds)
    }) as unknown as typeof realCreateTable

    const createTable = vi
      .spyOn(tableFunctions, 'createTable')
      .mockImplementationOnce(realCreateTable)
      .mockImplementationOnce(createExistingTableFirst)
    const deleteTable = vi.spyOn(tableFunctions, 'deleteTable')

    await expect(
      createFlowFromTemplate(TEST_TEMPLATES.twoTiles.id, user),
    ).rejects.toThrow('Creation of tile ran into an issue')

    const [[createdTableId], [existingTableId]] = createTable.mock.calls

    expect(deleteTable).toHaveBeenCalledTimes(1)
    expect(deleteTable).toHaveBeenCalledWith(createdTableId)
    expect(await listNewTileTables(before)).toEqual([existingTableId])
  })

  it('keeps tile tables created before the failed attempt', async () => {
    const user = await generateMockUser('owner')
    const existingFlow = await createFlowFromTemplate(
      TEST_TEMPLATES.oneTile.id,
      user,
    )
    const existingTableId = existingFlow.config?.templateConfig?.tileId
    const before = await listTileTables()

    await expect(
      createFlowFromTemplate(TEST_TEMPLATES.badStepAfterTiles.id, user),
    ).rejects.toThrow(/unsupported Unicode escape sequence/)

    expect(before).toContain(existingTableId)
    expect(await listNewTileTables(before)).toEqual([])
    expect(await listTileTables()).toContain(existingTableId)
    expect(await TableMetadata.query().pluck('id')).toEqual([existingTableId])
  })

  it('keeps the original error and drops the other tables when one drop fails', async () => {
    const user = await generateMockUser('owner')
    const before = await listTileTables()
    const deleteTable = vi
      .spyOn(tableFunctions, 'deleteTable')
      .mockRejectedValueOnce(new Error('drop table failed'))

    await expect(
      createFlowFromTemplate(TEST_TEMPLATES.badStepAfterTiles.id, user),
    ).rejects.toThrow(/unsupported Unicode escape sequence/)

    // The rejected drop is the first call, whichever table it targets.
    const [[failedTableId], [droppedTableId]] = deleteTable.mock.calls

    expect(deleteTable).toHaveBeenCalledTimes(2)
    expect(await listNewTileTables(before)).toEqual([failedTableId])
    expect(await listTileTables()).not.toContain(droppedTableId)
  })

  it('drops the tile tables when Postgres rejects the commit', async () => {
    const user = await generateMockUser('owner')
    const before = await listTileTables()

    wrapNextTransaction((callback) =>
      Flow.transaction(async (trx) => {
        const flow = await callback(trx)
        await trx(COMMIT_GUARD_TABLE).insert([{ id: 1 }, { id: 1 }])

        return flow
      }),
    )

    await expect(
      createFlowFromTemplate(TEST_TEMPLATES.twoTiles.id, user),
    ).rejects.toMatchObject({ code: '23505', severity: 'ERROR' })

    await expectNothingCreated(before)
  })

  it('keeps the tile tables when the commit reply is lost', async () => {
    const user = await generateMockUser('owner')
    const before = await listTileTables()

    wrapNextTransaction(async (callback) => {
      await Flow.transaction(callback)
      throw new Error('Connection terminated unexpectedly')
    })

    await expect(
      createFlowFromTemplate(TEST_TEMPLATES.twoTiles.id, user),
    ).rejects.toThrow('Connection terminated unexpectedly')

    expect(await listNewTileTables(before)).toHaveLength(2)
    expect(await countTableMetadata()).toBe(2)
    expect(await countFlows()).toBe(1)
  })

  it('keeps tile tables whose metadata committed despite a commit error', async () => {
    const user = await generateMockUser('owner')
    const before = await listTileTables()
    const deleteTable = vi.spyOn(tableFunctions, 'deleteTable')

    wrapNextTransaction(async (callback) => {
      await Flow.transaction(callback)
      throw Object.assign(new Error('commit failed'), { severity: 'ERROR' })
    })

    await expect(
      createFlowFromTemplate(TEST_TEMPLATES.twoTiles.id, user),
    ).rejects.toThrow('commit failed')

    expect(deleteTable).not.toHaveBeenCalled()
    expect(await listNewTileTables(before)).toHaveLength(2)
    expect(await countTableMetadata()).toBe(2)
  })
})
