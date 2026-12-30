import { randomUUID } from 'node:crypto'

import type { ITemplate, ITemplateStep } from '@plumber/types'
import fc from 'fast-check'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { tilesClient } from '@/config/tiles-database'
import { generateMockUser } from '@/graphql/__tests__/mutations/flow.mock'
import { createFlowFromTemplate } from '@/helpers/flow-templates'
import Flow from '@/models/flow'
import TableMetadata from '@/models/table-metadata'
import Template from '@/models/template'

// Postgres rejects NUL in text and jsonb values, so writes containing it fail.
const NUL = '\u0000'

type Failure = { kind: 'rows'; tileIndex: number } | { kind: 'step' }

const failingTemplateArbitrary = fc
  .integer({ min: 1, max: 3 })
  .chain((tileCount) =>
    fc.record({
      tileCount: fc.constant(tileCount),
      failure: fc.oneof(
        fc.record({
          kind: fc.constant('rows' as const),
          tileIndex: fc.integer({ min: 0, max: tileCount - 1 }),
        }),
        fc.record({ kind: fc.constant('step' as const) }),
      ) as fc.Arbitrary<Failure>,
    }),
  )

const buildTemplate = ({
  tileCount,
  failure,
}: {
  tileCount: number
  failure: Failure
}): ITemplate => {
  const tiles: ITemplateStep[] = Array.from(
    { length: tileCount },
    (_, index) => ({
      position: index + 2,
      appKey: 'tiles',
      eventKey: 'createTileRow',
      templateData: {
        name: `Table ${index}`,
        columns: ['Email'],
        rowData: [
          {
            Email:
              failure.kind === 'rows' && failure.tileIndex === index
                ? NUL
                : 'a@open.gov.sg',
          },
        ],
      },
    }),
  )

  const failingStep: ITemplateStep[] =
    failure.kind === 'step'
      ? [
          {
            position: tileCount + 2,
            appKey: 'postman',
            eventKey: 'sendTransactionalEmail',
            parameters: { body: NUL },
          },
        ]
      : []

  return {
    id: randomUUID(),
    name: 'Stored template',
    description: '',
    steps: [
      { position: 1, appKey: 'formsg', eventKey: 'newSubmission' },
      ...tiles,
      ...failingStep,
    ],
  }
}

const listTileTables = async (): Promise<string[]> =>
  await tilesClient('information_schema.tables')
    .where({ table_schema: 'public' })
    .pluck('table_name')

afterEach(() => {
  vi.restoreAllMocks()
})

describe('createFlowFromTemplate tile cleanup', () => {
  it('leaves no tile table, metadata or flow behind for any failed stored template', async () => {
    const user = await generateMockUser('owner')

    await fc.assert(
      fc.asyncProperty(failingTemplateArbitrary, async (input) => {
        const template = buildTemplate(input)
        const before = await listTileTables()

        vi.spyOn(Template, 'findOneById').mockResolvedValue(template)

        await expect(
          createFlowFromTemplate(template.id, user),
        ).rejects.toThrow()

        expect((await listTileTables()).sort()).toEqual(before.sort())
        expect(await TableMetadata.query().withSoftDeleted().resultSize()).toBe(
          0,
        )
        expect(await Flow.query().withSoftDeleted().resultSize()).toBe(0)
      }),
      { numRuns: 20 },
    )
  })
})
