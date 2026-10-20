// Avoid cyclic imports when importing m365ExcelApp
import '@/apps'
import type { IGlobalVariable } from '@plumber/types'
import type { QueryResultRow } from 'pg'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { recordModelQueries } from '@/test/record-queries'
import type { QueryRecording } from '@/test/record-queries'

import tilesApp from '..'

let stepQueries: QueryRecording | undefined

const mocks = vi.hoisted(() => ({
  tableFindById: vi.fn(),
}))

vi.mock('@/models/table-metadata', () => ({
  default: {
    query: vi.fn(() => ({
      findById: mocks.tableFindById,
    })),
  },
}))

// Answers the job's Step.query().findById() with the stored step row (snake_case, as Postgres returns it).
const answerStep = (row: QueryResultRow) => {
  stepQueries = recordModelQueries(({ statement, bindings }) =>
    statement.startsWith('select steps.* from steps') &&
    bindings.includes('test-step-id')
      ? { rows: [{ id: 'test-step-id', ...row }] }
      : undefined,
  )
}

describe('Queue config', () => {
  afterEach(() => {
    stepQueries?.restore()
    stepQueries = undefined
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  it('sets group ID to the file ID', async () => {
    answerStep({
      parameters: {
        tableId: 'mock-table-id',
      },
      key: 'findSingleRow',
      app_key: 'tiles',
    })

    const groupConfig = await tilesApp.queue!.getGroupConfigForJob!({
      flowId: 'test-flow-id',
      stepId: 'test-step-id',
      executionId: 'test-step-id',
    })

    expect(groupConfig).toStrictEqual({
      id: 'mock-table-id-findSingleRow',
    })
  })

  it('sets group ID to undefined', async () => {
    answerStep({
      parameters: {
        tableId: 'mock-table-id',
      },
      key: 'createRow',
      app_key: 'tiles',
    })

    const groupConfig = await tilesApp.queue!.getGroupConfigForJob!({
      flowId: 'test-flow-id',
      stepId: 'test-step-id',
      executionId: 'test-step-id',
    })

    expect(groupConfig).toStrictEqual(undefined)
  })

  it('sets group concurrency to 1', () => {
    expect(tilesApp.queue!.groupLimits).toStrictEqual({
      type: 'concurrency',
      concurrency: 1,
    })
  })

  describe('getRequeueDelayMs', () => {
    const makeGlobalVariable = (key: string) =>
      ({
        step: { key, parameters: { tableId: 'mock-table-id' } },
      }) as unknown as IGlobalVariable

    it.each(['createTileRow', 'updateSingleRow'])(
      'returns a 60 to 90 s delay for %s on a frozen tile',
      async (key) => {
        mocks.tableFindById.mockResolvedValueOnce({
          db: 'ddb',
          config: { migrationStartedAt: new Date().toISOString() },
        })
        const delay = await tilesApp.queue!.getRequeueDelayMs!(
          makeGlobalVariable(key),
        )
        expect(delay).toBeGreaterThanOrEqual(60_000)
        expect(delay).toBeLessThan(90_000)
      },
    )

    it.each(['findSingleRow', 'findMultipleRows'])(
      'returns null for %s without loading the tile',
      async (key) => {
        await expect(
          tilesApp.queue!.getRequeueDelayMs!(makeGlobalVariable(key)),
        ).resolves.toBeNull()
        expect(mocks.tableFindById).not.toHaveBeenCalled()
      },
    )

    it.each([
      ['not frozen', { db: 'ddb', config: {} }],
      [
        'past the lease',
        {
          db: 'ddb',
          config: {
            migrationStartedAt: new Date(
              Date.now() - 31 * 60_000,
            ).toISOString(),
          },
        },
      ],
      [
        'already on Postgres',
        { db: 'pg', config: { migrationStartedAt: new Date().toISOString() } },
      ],
      ['deleted', undefined],
    ])('returns null when the tile is %s', async (_label, table) => {
      mocks.tableFindById.mockResolvedValueOnce(table)
      await expect(
        tilesApp.queue!.getRequeueDelayMs!(makeGlobalVariable('createTileRow')),
      ).resolves.toBeNull()
    })
  })
})
