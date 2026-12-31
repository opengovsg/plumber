/**
 * Business-critical rules for Tiles:
 * 1. "A user can only save or test a Tiles step on a Tile they own or edit."
 * 2. "A live run fails unless the current pipe owner owns or edits the Tile."
 * 3. "An empty filter value never fails a lookup."
 * 4. "A lookup with no match succeeds with `rowsFound: 0`. An update with a
 *    blank or unknown Row ID succeeds with `updated: false`, unless it adds or
 *    subtracts a value that is not a number."
 * 5. "Find multiple rows returns at most 500 rows, from the end the user
 *    chose."
 * 6. "Update changes only the named columns. A step with no operator means
 *    `set`."
 * 7. "Find single row returns the oldest match, or the newest when asked, and
 *    counts every match."
 *
 * The developer specified these rules. A failing test here means the
 * implementation regressed. Confirm with the user before loosening or
 * deleting an assertion.
 *
 * Rule 1 is pinned by
 * `graphql/__tests__/mutations/tile-step-access.critical.itest.ts`.
 * `models/tiles/__tests__/table-row-filters.critical.itest.ts` also pins
 * rule 3 for the row functions.
 */
import type { IJSONObject } from '@plumber/types'
import fc from 'fast-check'
import { beforeEach, describe, expect, it } from 'vitest'

import { FOR_EACH_INPUT_SOURCE } from '@/apps/toolbox/common/constants'
import { generateMockUser } from '@/graphql/__tests__/mutations/flow.mock'
import {
  generateMockContext,
  generateMockTable,
  generateMockTableColumns,
} from '@/graphql/__tests__/mutations/tiles/table.mock'
import type ExecutionStep from '@/models/execution-step'
import type Step from '@/models/step'
import TableCollaborator from '@/models/table-collaborators'
import { getTableOperations } from '@/models/tiles/factory'
import { TableRowFilterOperator } from '@/models/tiles/types'
import type { DatabaseType, TableRowOutput } from '@/models/tiles/types'
import type User from '@/models/user'
import { processAction } from '@/services/action'

const MAX_ROWS = 500

type TilesActionKey =
  | 'createTileRow'
  | 'findSingleRow'
  | 'findMultipleRows'
  | 'updateSingleRow'

describe.each<DatabaseType>(['pg', 'ddb'])(
  'Tiles business rules (%s)',
  (databaseType) => {
    const tableOperations = getTableOperations(databaseType)

    let tileOwner: User
    let tileEditor: User
    let tileViewer: User
    let tableId: string
    let columnIds: string[]

    const insertRows = (dataArray: Record<string, string>[]) =>
      tableOperations.createTableRows({ tableId, dataArray })

    const readRows = async (): Promise<TableRowOutput[]> => {
      const { rows } = await tableOperations.getTableRows({
        tableId,
        columnIds,
      })

      return rows
    }

    const readCells = async (
      rowId: string,
    ): Promise<Record<string, unknown>> => {
      const row = await tableOperations.getRawRowById({
        tableId,
        rowId,
        columnIds,
      })

      return row?.data ?? {}
    }

    const insertStep = async (
      key: TilesActionKey,
      parameters: IJSONObject,
    ): Promise<Step> => {
      const flow = await tileOwner
        .$relatedQuery('flows')
        .insertAndFetch({ name: 'Tiles pipe' })

      await flow.$relatedQuery('steps').insert({
        appKey: 'webhook',
        key: 'catchRawWebhook',
        type: 'trigger',
        position: 1,
        status: 'completed',
        parameters: {},
      })

      const step = await flow.$relatedQuery('steps').insertAndFetch({
        appKey: 'tiles',
        key,
        type: 'action',
        position: 2,
        status: 'completed',
        parameters: { tableId, ...parameters },
      })

      await flow.$query().patch({ active: true })

      return step
    }

    const runLive = async (step: Step): Promise<ExecutionStep> => {
      const flow = await step.$relatedQuery('flow')

      const execution = await flow
        .$relatedQuery('executions')
        .insertAndFetch({ testRun: false })

      const { executionStep } = await processAction({
        flowId: flow.id,
        executionId: execution.id,
        stepId: step.id,
      })

      return executionStep
    }

    const runAction = async (
      key: TilesActionKey,
      parameters: IJSONObject,
    ): Promise<ExecutionStep> =>
      await runLive(await insertStep(key, parameters))

    const columnsOutput = () =>
      columnIds.map((id, index) => ({
        id,
        name: `Test Column ${index}`,
        value: `data.rows.*.data.${id}`,
      }))

    beforeEach(async () => {
      const { currentUser } = await generateMockContext()

      const mockTable = await generateMockTable({
        userId: currentUser.id,
        databaseType,
      })

      tileOwner = mockTable.owner
      tileEditor = mockTable.editor
      tileViewer = mockTable.viewer
      tableId = mockTable.table.id
      columnIds = await generateMockTableColumns({
        tableId,
        numColumns: 4,
        databaseType,
      })
    })

    // Rule 2
    describe.each<TilesActionKey>([
      'createTileRow',
      'findSingleRow',
      'findMultipleRows',
      'updateSingleRow',
    ])('a live run of %s', (key) => {
      let step: Step

      const movePipeTo = async (user: User) => {
        await step.$relatedQuery('flow').patch({ userId: user.id })
      }

      const expectRefused = async () => {
        const rowsBefore = await readRows()
        const executionStep = await runLive(step)

        expect(executionStep.status).toBe('failure')
        expect(executionStep.errorDetails).toMatchObject({
          name: 'You do not have sufficient permissions for this tile',
          kind: 'config',
        })
        expect(executionStep.dataOut).toBeNull()
        expect(await readRows()).toStrictEqual(rowsBefore)
      }

      beforeEach(async () => {
        const [rowId] = await insertRows([{ [columnIds[0]]: 'before' }])
        const rowData = [{ columnId: columnIds[0], cellValue: 'after' }]

        const parameters: Record<TilesActionKey, IJSONObject> = {
          createTileRow: { rowData },
          findSingleRow: { filters: [] },
          findMultipleRows: { filters: [] },
          updateSingleRow: { rowId, rowData },
        }

        step = await insertStep(key, parameters[key])
      })

      it('succeeds when the pipe owner owns the Tile', async () => {
        const executionStep = await runLive(step)

        expect(executionStep.status).toBe('success')
        expect(executionStep.dataOut).not.toBeNull()
      })

      it('succeeds when the current pipe owner edits the Tile', async () => {
        await movePipeTo(tileEditor)
        const executionStep = await runLive(step)

        expect(executionStep.status).toBe('success')
        expect(executionStep.dataOut).not.toBeNull()
      })

      it('fails when the current pipe owner only views the Tile', async () => {
        await movePipeTo(tileViewer)
        await expectRefused()
      })

      it('fails when the current pipe owner has no role on the Tile', async () => {
        await movePipeTo(await generateMockUser('nonCollaborator'))
        await expectRefused()
      })

      it('fails once the pipe owner is removed from the Tile', async () => {
        await movePipeTo(tileEditor)
        expect((await runLive(step)).status).toBe('success')

        await TableCollaborator.query()
          .delete()
          .where({ table_id: tableId, user_id: tileEditor.id })
        await expectRefused()
      })
    })

    // Rule 3
    describe('a lookup with an empty filter value', () => {
      it.each(Object.values(TableRowFilterOperator))(
        'succeeds with the %s operator',
        async (operator) => {
          await insertRows([
            { [columnIds[0]]: '' },
            { [columnIds[0]]: 'abc' },
            { [columnIds[0]]: '12' },
            { [columnIds[1]]: 'first column unset' },
          ])
          const filters = [{ columnId: columnIds[0], operator, value: '' }]

          for (const key of ['findSingleRow', 'findMultipleRows'] as const) {
            const executionStep = await runAction(key, { filters })

            expect(executionStep.errorDetails).toBeNull()
            expect(executionStep.status).toBe('success')
          }
        },
      )

      it('finds the blank cell with the equals operator', async () => {
        const [, blankRowId] = await insertRows([
          { [columnIds[0]]: 'abc' },
          { [columnIds[0]]: '' },
        ])

        const { dataOut } = await runAction('findSingleRow', {
          filters: [
            {
              columnId: columnIds[0],
              operator: TableRowFilterOperator.Equals,
              value: '',
            },
          ],
        })

        expect(dataOut).toMatchObject({ rowsFound: 1, rowId: blankRowId })
      })
    })

    // Rule 4
    describe('a lookup with no match', () => {
      const noMatchFilters = () => [
        {
          columnId: columnIds[0],
          operator: TableRowFilterOperator.Equals,
          value: 'not a valid value',
        },
      ]

      beforeEach(async () => {
        await insertRows([{ [columnIds[0]]: 'abc' }])
      })

      it('succeeds with empty columns in find single row', async () => {
        const executionStep = await runAction('findSingleRow', {
          filters: noMatchFilters(),
        })

        expect(executionStep.status).toBe('success')
        expect(executionStep.dataOut).toStrictEqual({
          rowsFound: 0,
          rowId: ' ',
          row: Object.fromEntries(columnIds.map((id) => [id, ''])),
        })
      })

      it('succeeds with no rows in find multiple rows', async () => {
        const executionStep = await runAction('findMultipleRows', {
          filters: noMatchFilters(),
        })

        expect(executionStep.status).toBe('success')
        expect(executionStep.dataOut).toStrictEqual({
          rowsFound: 0,
          data: {
            rows: [],
            columns: columnsOutput(),
            inputSource: FOR_EACH_INPUT_SOURCE.TILES,
          },
        })
      })
    })

    describe('an update that names no existing row', () => {
      const expectNotUpdated = async (rowId: string, operator?: string) => {
        const executionStep = await runAction('updateSingleRow', {
          rowId,
          rowData: [
            {
              columnId: columnIds[0],
              cellValue: '1',
              ...(operator ? { operator } : {}),
            },
          ],
        })

        expect(executionStep.status).toBe('success')
        expect(executionStep.dataOut).toStrictEqual({ updated: false })
      }

      it.each([
        ['an empty Row ID', ''],
        ['the blank Row ID of a lookup with no match', ' '],
        ['an unknown Row ID', '123'],
      ])('succeeds with updated: false for %s', async (_, rowId) => {
        await insertRows([{ [columnIds[0]]: '5' }])
        const rowsBefore = await readRows()

        for (const operator of [undefined, 'set', 'add', 'subtract']) {
          await expectNotUpdated(rowId, operator)
        }

        expect(await readRows()).toStrictEqual(rowsBefore)
      })

      it('succeeds with updated: false for the Row ID of a deleted row', async () => {
        const [rowId] = await insertRows([{ [columnIds[0]]: '5' }])
        await tableOperations.deleteTableRows({ tableId, rowIds: [rowId] })

        await expectNotUpdated(rowId)
        expect(await readRows()).toStrictEqual([])
      })

      it.each([
        ['add', ''],
        ['add', 'abc'],
        ['subtract', ''],
        ['subtract', 'abc'],
      ])(
        'fails when it would %s the value "%s"',
        async (operator, cellValue) => {
          await insertRows([{ [columnIds[0]]: '5' }])
          const rowsBefore = await readRows()

          for (const rowId of [' ', '123']) {
            const executionStep = await runAction('updateSingleRow', {
              rowId,
              rowData: [{ columnId: columnIds[0], cellValue, operator }],
            })

            expect(executionStep.status).toBe('failure')
            expect(executionStep.errorDetails).toMatchObject({
              name: 'Unable to update row',
              kind: 'config',
            })
          }

          expect(await readRows()).toStrictEqual(rowsBefore)
        },
      )

      it.each(['add', 'subtract'])(
        'succeeds with updated: false when it would %s text to an empty Row ID',
        async (operator) => {
          const executionStep = await runAction('updateSingleRow', {
            rowId: '',
            rowData: [{ columnId: columnIds[0], cellValue: 'abc', operator }],
          })

          expect(executionStep.status).toBe('success')
          expect(executionStep.dataOut).toStrictEqual({ updated: false })
        },
      )

      it('succeeds with updated: false for any other text', async () => {
        await fc.assert(
          fc.asyncProperty(fc.string({ maxLength: 40 }), async (rowId) => {
            await expectNotUpdated(rowId)
          }),
          { numRuns: 15 },
        )
        expect(await readRows()).toStrictEqual([])
      })
    })

    // Rule 5
    describe('find multiple rows on a Tile with more than 500 matches', () => {
      it.each([
        ['no lookup conditions', false],
        ['lookup conditions that skip some rows', true],
      ])(
        'returns 500 rows from the chosen end with %s',
        async (_, withFilter) => {
          const dataArray = Array.from({ length: 700 }, (_value, index) => ({
            [columnIds[0]]: index % 4 === 0 ? 'skipped' : `test_${index}`,
            [columnIds[1]]: `second ${index}`,
            [columnIds[2]]: `third ${index}`,
            [columnIds[3]]: '',
          }))

          const rowIds = await insertRows(dataArray)

          const matches = rowIds
            .map((rowId, index) => ({ rowId, data: dataArray[index] }))
            .filter(
              ({ data }) => !withFilter || data[columnIds[0]] !== 'skipped',
            )

          expect(matches.length).toBeGreaterThan(MAX_ROWS)

          const filters = withFilter
            ? [
                {
                  columnId: columnIds[0],
                  operator: TableRowFilterOperator.BeginsWith,
                  value: 'test_',
                },
              ]
            : []

          const find = async (returnLastRowFirst?: boolean) => {
            const { dataOut } = await runAction('findMultipleRows', {
              filters,
              ...(returnLastRowFirst === undefined
                ? {}
                : { returnLastRowFirst }),
            })

            const { rows, ...data } = dataOut!.data as unknown as {
              rows: TableRowOutput[]
            }

            expect(dataOut!.rowsFound).toBe(MAX_ROWS)
            expect(data).toStrictEqual({
              columns: columnsOutput(),
              inputSource: FOR_EACH_INPUT_SOURCE.TILES,
            })

            return rows
          }

          expect(await find()).toStrictEqual(matches.slice(0, MAX_ROWS))
          expect(await find(false)).toStrictEqual(matches.slice(0, MAX_ROWS))
          expect(await find(true)).toStrictEqual(
            [...matches].reverse().slice(0, MAX_ROWS),
          )
        },
      )
    })

    // Rule 6
    describe('update single row', () => {
      const integerText = fc.integer({ min: -1000, max: 1000 }).map(String)
      const anyText = fc.oneof(integerText, fc.constantFrom('', 'abc', 'x y'))

      const columnChange = fc.oneof(
        fc.record({
          named: fc.constant(false),
          before: fc.option(anyText, { nil: undefined }),
          operator: fc.constant(undefined),
          value: fc.constant(''),
        }),
        fc.record({
          named: fc.constant(true),
          before: fc.option(anyText, { nil: undefined }),
          operator: fc.constantFrom(undefined, 'set'),
          value: anyText,
        }),
        fc.record({
          named: fc.constant(true),
          before: integerText,
          operator: fc.constantFrom('add', 'subtract'),
          value: integerText,
        }),
      )

      const expectedCell = ({
        before,
        operator,
        value,
      }: {
        before?: string
        operator?: string
        value: string
      }): string => {
        switch (operator) {
          case 'add': {
            return String(Number(before) + Number(value))
          }

          case 'subtract': {
            return String(Number(before) - Number(value))
          }

          default: {
            return value
          }
        }
      }

      it('changes only the named columns, each by its own operator', async () => {
        await fc.assert(
          fc.asyncProperty(
            fc.array(columnChange, { minLength: 4, maxLength: 4 }),
            async (changes) => {
              const cells = changes.map((change, index) => ({
                ...change,
                columnId: columnIds[index],
              }))

              const [rowId] = await insertRows([
                Object.fromEntries(
                  cells.flatMap(({ columnId, before }) =>
                    before === undefined ? [] : [[columnId, before]],
                  ),
                ),
              ])

              const cellsBefore = await readCells(rowId)

              const executionStep = await runAction('updateSingleRow', {
                rowId,
                rowData: cells
                  .filter(({ named }) => named)
                  .map(({ columnId, operator, value }) => ({
                    columnId,
                    cellValue: value,
                    ...(operator ? { operator } : {}),
                  })),
              })

              expect(executionStep.dataOut).toMatchObject({
                rowId,
                updated: true,
              })

              const cellsAfter = await readCells(rowId)

              // DynamoDB stores numeric text as a number.
              const actual = cells.map(({ columnId, named }) =>
                named ? String(cellsAfter[columnId]) : cellsAfter[columnId],
              )

              const expected = cells.map((cell) =>
                cell.named ? expectedCell(cell) : cellsBefore[cell.columnId],
              )

              expect(actual).toStrictEqual(expected)
            },
          ),
          { numRuns: 20 },
        )
      })

      it('replaces a number when the step has no operator', async () => {
        const [rowId] = await insertRows([
          { [columnIds[0]]: '10', [columnIds[1]]: '20' },
        ])

        const { dataOut } = await runAction('updateSingleRow', {
          rowId,
          rowData: [{ columnId: columnIds[0], cellValue: '3' }],
        })

        expect(dataOut).toMatchObject({
          rowId,
          updated: true,
          row: { [columnIds[0]]: 3, [columnIds[1]]: 20 },
        })

        const cells = await readCells(rowId)
        expect(String(cells[columnIds[0]])).toBe('3')
        expect(String(cells[columnIds[1]])).toBe('20')
      })
    })

    // Rule 7
    describe('find single row with several matches', () => {
      it.each([
        ['oldest', undefined],
        ['oldest', false],
        ['newest', true],
      ])(
        'returns the %s match and counts every match when returnLastRow is %s',
        async (end, returnLastRow) => {
          const cellValues = ['other', 'match', 'match', 'match', 'other']

          const rowIds = await insertRows(
            cellValues.map((value, index) => ({
              [columnIds[0]]: value,
              [columnIds[1]]: `row ${index}`,
            })),
          )

          const { dataOut } = await runAction('findSingleRow', {
            filters: [
              {
                columnId: columnIds[0],
                operator: TableRowFilterOperator.Equals,
                value: 'match',
              },
            ],
            ...(returnLastRow === undefined ? {} : { returnLastRow }),
          })

          const matchIndex = end === 'oldest' ? 1 : 3

          expect(dataOut).toMatchObject({
            rowsFound: 3,
            rowId: rowIds[matchIndex],
            row: {
              [columnIds[0]]: 'match',
              [columnIds[1]]: `row ${matchIndex}`,
            },
          })
        },
      )

      it('counts every match beyond 500', async () => {
        const matchCount = MAX_ROWS + 25

        const rowIds = await insertRows(
          Array.from({ length: matchCount }, () => ({
            [columnIds[0]]: 'match',
          })),
        )

        const { dataOut } = await runAction('findSingleRow', { filters: [] })

        expect(dataOut).toMatchObject({
          rowsFound: matchCount,
          rowId: rowIds[0],
        })
      })
    })
  },
)
