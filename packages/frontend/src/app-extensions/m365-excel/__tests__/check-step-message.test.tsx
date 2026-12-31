// @vitest-environment jsdom
import { InMemoryCache } from '@apollo/client'
import { MockedProvider } from '@apollo/client/testing'
import type { IExecutionStep, IJSONObject, IStep } from '@plumber/types'
import { fromPartial } from '@total-typescript/shoehorn'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { getExtension } from '@/app-extensions'
import ThemeProvider from '@/components/ThemeProvider'
import { GET_DYNAMIC_DATA } from '@/graphql/queries/get-dynamic-data'

const STEP_ID = 'step-under-test'

const EMAIL_FILTER = { lookupColumn: 'Email', lookupValue: 'mei@example.com' }

const renderMessage = (
  key: string,
  filters: IJSONObject[] | undefined,
  dataOut: IJSONObject | null,
  { hasNames = true } = {},
): string => {
  const Message = getExtension('m365-excel', key)?.CheckStepMessage

  if (!Message) {
    throw new Error(`No message for ${key}`)
  }

  const cache = new InMemoryCache()

  if (hasNames) {
    cache.writeQuery({
      query: GET_DYNAMIC_DATA,
      variables: { stepId: STEP_ID, key: 'listFiles' },
      data: { getDynamicData: [{ name: 'Attendees.xlsx', value: 'file-1' }] },
    })

    cache.writeQuery({
      query: GET_DYNAMIC_DATA,
      variables: {
        stepId: STEP_ID,
        key: 'listTables',
        parameters: { fileId: 'file-1' },
      },
      data: { getDynamicData: [{ name: 'AttendeeTable', value: '{t-1}' }] },
    })
  }

  const container = document.createElement('div')

  container.innerHTML = renderToStaticMarkup(
    <ThemeProvider>
      <MockedProvider cache={cache}>
        <Message
          step={fromPartial<IStep>({ id: STEP_ID, appKey: 'm365-excel', key })}
          executionStep={fromPartial<IExecutionStep>({
            dataIn: {
              fileId: 'file-1',
              tableId: '{t-1}',
              ...(filters && { filters }),
            },
            dataOut,
          })}
        />
      </MockedProvider>
    </ThemeProvider>,
  )

  return container.querySelector('p')?.textContent ?? ''
}

describe('Excel check step messages', () => {
  it('says a test row was added', () => {
    expect(renderMessage('createTableRow', undefined, { success: true })).toBe(
      'Plumber added a test row to AttendeeTable in Attendees.xlsx. You can delete it from the file after checking.',
    )
  })

  it('falls back to generic nouns when the names are not loaded', () => {
    expect(
      renderMessage(
        'createTableRow',
        undefined,
        { success: true },
        { hasNames: false },
      ),
    ).toBe(
      'Plumber added a test row to your table in your Excel file. You can delete it from the file after checking.',
    )
  })

  it.each([
    [[EMAIL_FILTER], 'the row where Email was mei@example.com'],
    [
      [{ lookupColumn: 'Email', lookupValue: '' }],
      'the row where Email was empty',
    ],
    [[EMAIL_FILTER, EMAIL_FILTER], 'the row that met both conditions'],
    [[{ lookupColumn: 'Email', lookupValue: ' ' }], 'a row'],
    [undefined, 'a row'],
  ])('says which row was updated for %j', (filters, row) => {
    expect(renderMessage('updateTableRow', filters, { updatedRow: true })).toBe(
      `Plumber updated ${row} in AttendeeTable in Attendees.xlsx. Check the file to see the change.`,
    )
  })

  it('says nothing changed when no row was updated', () => {
    expect(
      renderMessage('updateTableRow', [EMAIL_FILTER], { updatedRow: false }),
    ).toBe(
      'Plumber did not find a row to update in AttendeeTable in Attendees.xlsx. No changes were made.',
    )
  })

  it.each([
    [true, ''],
    [false, ' No rows matched.'],
  ])(
    'describes a single row search when foundRow is %s',
    (foundRow, suffix) => {
      expect(renderMessage('getTableRow', [EMAIL_FILTER], { foundRow })).toBe(
        `Plumber searched for the first row from AttendeeTable in Attendees.xlsx where Email is mei@example.com.${suffix}`,
      )
    },
  )

  it.each([
    [
      0,
      'Plumber searched for rows in AttendeeTable in Attendees.xlsx where Email is mei@example.com. No rows matched.',
    ],
    [
      1,
      'Plumber found 1 row from AttendeeTable in Attendees.xlsx where Email is mei@example.com.',
    ],
    [
      42,
      'Plumber found 42 rows from AttendeeTable in Attendees.xlsx where Email is mei@example.com.',
    ],
    [
      500,
      'Plumber found the first 500 rows from AttendeeTable in Attendees.xlsx where Email is mei@example.com.',
    ],
  ])('describes %i rows found', (rowsFound, message) => {
    expect(renderMessage('getTableRows', [EMAIL_FILTER], { rowsFound })).toBe(
      message,
    )
  })

  it.each(['updateTableRow', 'getTableRow', 'getTableRows'])(
    'shows nothing when it cannot read the %s result',
    (key) => {
      expect(renderMessage(key, [EMAIL_FILTER], null)).toBe('')
    },
  )
})
