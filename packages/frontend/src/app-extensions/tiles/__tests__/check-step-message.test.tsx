// @vitest-environment jsdom
import { InMemoryCache } from '@apollo/client'
import { MockedProvider } from '@apollo/client/testing'
import type { IExecutionStep, IJSONObject, IStep } from '@plumber/types'
import { fromPartial } from '@total-typescript/shoehorn'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { getExtension } from '@/app-extensions'
import ThemeProvider from '@/components/ThemeProvider'
import { StepsToDisplayContext } from '@/contexts/StepsToDisplay'
import { GET_DYNAMIC_DATA } from '@/graphql/queries/get-dynamic-data'

const STEP_ID = 'step-under-test'
const FIND_STEP_ID = '22222222-2222-4222-8222-222222222222'
const ROW_ID_VARIABLE = `{{step.${FIND_STEP_ID}.rowId}}`

const renderMessage = (
  key: string,
  dataIn: IJSONObject,
  dataOut: IJSONObject | null,
  {
    tileName = 'Leave requests',
    parameters = {},
  }: { tileName?: string | null; parameters?: IJSONObject } = {},
): string => {
  const Message = getExtension('tiles', key)?.CheckStepMessage

  if (!Message) {
    throw new Error(`No message for ${key}`)
  }

  const cache = new InMemoryCache()

  cache.writeQuery({
    query: GET_DYNAMIC_DATA,
    variables: { stepId: STEP_ID, key: 'listTables' },
    data: {
      getDynamicData: tileName ? [{ name: tileName, value: 'tile-1' }] : [],
    },
  })

  const container = document.createElement('div')

  container.innerHTML = renderToStaticMarkup(
    <ThemeProvider>
      <MockedProvider cache={cache}>
        <StepsToDisplayContext.Provider
          value={fromPartial({ stepIdToOrder: { [FIND_STEP_ID]: 2 } })}
        >
          <Message
            step={fromPartial<IStep>({
              id: STEP_ID,
              appKey: 'tiles',
              key,
              parameters,
            })}
            executionStep={fromPartial<IExecutionStep>({
              dataIn: { tableId: 'tile-1', ...dataIn },
              dataOut,
              dataOutMetadata: { row: { status: { label: 'Status' } } },
            })}
          />
        </StepsToDisplayContext.Provider>
      </MockedProvider>
    </ThemeProvider>,
  )

  return container.querySelector('p')?.textContent ?? ''
}

const filter = (operator = 'equals', value?: string) => ({
  columnId: 'status',
  operator,
  ...(value !== undefined && { value }),
})

const rowsFound = (count: number) => ({
  rowsFound: count,
  data: { rows: [], columns: [{ id: 'status', name: 'Status', value: '' }] },
})

describe('Tiles check step messages', () => {
  it('says a test row was added', () => {
    expect(renderMessage('createTileRow', {}, { rowId: 'r1', row: {} })).toBe(
      'Plumber added a test row to the Leave requests tile. You can delete it from the tile after checking.',
    )
  })

  it('falls back to a generic noun when the tile is not in the list', () => {
    expect(
      renderMessage('createTileRow', {}, { rowId: 'r1' }, { tileName: null }),
    ).toBe(
      'Plumber added a test row to your tile. You can delete it from the tile after checking.',
    )
  })

  it('names the step the updated row came from', () => {
    expect(
      renderMessage(
        'updateSingleRow',
        { rowId: 'r1' },
        { updated: true, rowId: 'r1', row: {} },
        { parameters: { rowId: ROW_ID_VARIABLE } },
      ),
    ).toBe(
      'Plumber updated row r1 from step 2 in the Leave requests tile. Check the tile to see the change.',
    )
  })

  it.each(['r1', `x${ROW_ID_VARIABLE}`])(
    'names no step when the row ID is %s',
    (rowId) => {
      expect(
        renderMessage(
          'updateSingleRow',
          {},
          { updated: true, rowId: 'r1' },
          { parameters: { rowId } },
        ),
      ).toBe(
        'Plumber updated row r1 in the Leave requests tile. Check the tile to see the change.',
      )
    },
  )

  it('says nothing changed when no row was updated', () => {
    expect(renderMessage('updateSingleRow', {}, { updated: false })).toBe(
      'Plumber did not find a row to update in the Leave requests tile. No changes were made.',
    )
  })

  it.each([
    [false, 'oldest'],
    [undefined, 'oldest'],
    [true, 'newest'],
    ['true', 'newest'],
    ['false', 'newest'],
    ['', 'oldest'],
  ])('names the order when returnLastRow is %s', (returnLastRow, order) => {
    expect(
      renderMessage(
        'findSingleRow',
        {
          filters: [filter('equals', 'Open')],
          ...(returnLastRow !== undefined && { returnLastRow }),
        },
        { rowsFound: 3 },
      ),
    ).toBe(
      `Plumber searched for the ${order} row in the Leave requests tile where Status is Open.`,
    )
  })

  it('says no rows matched a single row search', () => {
    expect(
      renderMessage(
        'findSingleRow',
        { filters: [filter('equals', 'Open')] },
        { rowsFound: 0, rowId: ' ' },
      ),
    ).toBe(
      'Plumber searched for the oldest row in the Leave requests tile where Status is Open. No rows matched.',
    )
  })

  it.each([
    [
      0,
      'Plumber searched for rows in the Leave requests tile where Status equals Open. No rows matched.',
    ],
    [
      1,
      'Plumber found 1 row from the Leave requests tile where Status equals Open. You can use this row in later steps.',
    ],
    [
      12,
      'Plumber found 12 rows from the Leave requests tile where Status equals Open. You can use these rows in later steps.',
    ],
    [
      500,
      'Plumber found the first 500 rows from the Leave requests tile where Status equals Open. You can use these rows in later steps.',
    ],
  ])('describes %i rows found', (count, message) => {
    expect(
      renderMessage(
        'findMultipleRows',
        { filters: [filter('equals', 'Open')] },
        rowsFound(count),
      ),
    ).toBe(message)
  })

  it.each([
    [[filter('empty')], ' where Status is empty'],
    [[filter('equals', '')], ' where Status is empty'],
    [[filter('gte', '5')], ' where Status is greater than or equal to 5'],
    [[filter('begins', 'Op')], ' where Status begins with Op'],
    [[filter('contains', '')], ''],
    [[filter('equals', ' ')], ''],
    [[filter('equals', 'Open'), filter('unknown', 'Open')], ''],
    [[filter('unknown', 'Open')], ''],
    [[{ ...filter('equals', 'Open'), columnId: 'deleted' }], ''],
    [[], ''],
    [[filter(), filter()], ' that meet both conditions'],
    [[filter(), filter(), filter()], ' that meet all 3 conditions'],
  ])('describes the filters %j', (filters, clause) => {
    expect(renderMessage('findMultipleRows', { filters }, rowsFound(12))).toBe(
      `Plumber found 12 rows from the Leave requests tile${clause}. You can use these rows in later steps.`,
    )
  })

  it('shortens a long value', () => {
    expect(
      renderMessage(
        'findSingleRow',
        { filters: [filter('equals', 'a'.repeat(200))] },
        { rowsFound: 1 },
      ),
    ).toContain(`Status is ${'a'.repeat(59)}….`)
  })

  it.each(['updateSingleRow', 'findSingleRow', 'findMultipleRows'])(
    'shows nothing when it cannot read the %s result',
    (key) => {
      expect(renderMessage(key, { filters: [] }, null)).toBe('')
    },
  )
})
