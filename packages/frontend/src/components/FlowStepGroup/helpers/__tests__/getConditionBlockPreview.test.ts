import type { IJSONObject } from '@plumber/types'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it } from 'vitest'

import {
  getConditionBlockPreviewParts,
  getForEachBlockPreviewParts,
} from '../getConditionBlockPreview'
import type { ConditionPreviewPart } from '../getConditionBlockPreview'

const STEP_ID = '0191b4ee-1a2b-4c3d-8e9f-a1b2c3d4e5f6'
const OTHER_STEP_ID = '0191b4ee-1a2b-4c3d-8e9f-000000000000'

const variable = (path: string) => `{{step.${STEP_ID}.${path}}}`

const conditions = (rows: Record<string, unknown>[][]): IJSONObject =>
  fromPartial<IJSONObject>({
    conditions: rows.map((groupRows) => ({ rows: groupRows })),
  })

const asText = (parts: ConditionPreviewPart[]): string =>
  parts
    .map((part) => (part.type === 'variable' ? part.label : part.text))
    .join('')

const typesOf = (parts: ConditionPreviewPart[]): string[] =>
  parts.map((part) => part.type)

describe(getConditionBlockPreviewParts, () => {
  it('falls back to a prompt when there are no conditions', () => {
    expect(getConditionBlockPreviewParts(undefined)).toStrictEqual([
      { type: 'text', text: 'Specify condition' },
    ])
    expect(getConditionBlockPreviewParts({} as IJSONObject)).toStrictEqual([
      { type: 'text', text: 'Specify condition' },
    ])
    expect(
      getConditionBlockPreviewParts(
        fromPartial<IJSONObject>({
          conditions: [],
        }),
      ),
    ).toStrictEqual([{ type: 'text', text: 'Specify condition' }])
  })

  it('falls back to a prompt when every row is still blank', () => {
    expect(
      asText(
        getConditionBlockPreviewParts(
          conditions([[{ field: '', condition: '', text: '' }]]),
        ),
      ),
    ).toBe('Specify condition')
  })

  it('maps an operator key to its plain-language phrase', () => {
    expect(
      asText(
        getConditionBlockPreviewParts(
          conditions([
            [{ field: variable('Age'), condition: 'gte', text: '21' }],
          ]),
        ),
      ),
    ).toBe('Age is greater than or equal to 21')
  })

  it('renders "is not" for a negated row', () => {
    expect(
      asText(
        getConditionBlockPreviewParts(
          conditions([
            [
              {
                field: variable('Status'),
                is: 'not',
                condition: 'equals',
                text: 'Rejected',
              },
            ],
          ]),
        ),
      ).trim(),
    ).toBe('Status is not equal to Rejected')
  })

  it('omits the comparison value for the empty operator', () => {
    expect(
      asText(
        getConditionBlockPreviewParts(
          conditions([
            [{ field: variable('Email'), condition: 'empty', text: 'ignored' }],
          ]),
        ),
      ).trim(),
    ).toBe('Email is empty')
  })

  it('negates each operator with its own verb phrase, not a blanket "is not"', () => {
    const preview = (condition: string, negated: boolean) =>
      asText(
        getConditionBlockPreviewParts(
          conditions([
            [
              {
                field: variable('Subject'),
                is: negated ? 'not' : 'and',
                condition,
                text: 'x',
              },
            ],
          ]),
        ),
      )

    expect(preview('contains', false)).toBe('Subject contains x')
    expect(preview('contains', true)).toBe('Subject does not contain x')
    expect(preview('begins', false)).toBe('Subject begins with x')
    expect(preview('begins', true)).toBe('Subject does not begin with x')
    expect(preview('equals', true)).toBe('Subject is not equal to x')
    expect(preview('after', true)).toBe('Subject is not after x')
  })

  it('falls back to the raw operator key when it has no phrase', () => {
    expect(
      asText(
        getConditionBlockPreviewParts(
          conditions([
            [{ field: variable('Score'), condition: 'weird', text: '3' }],
          ]),
        ),
      ),
    ).toBe('Score is weird 3')

    expect(
      asText(
        getConditionBlockPreviewParts(
          conditions([
            [
              {
                field: variable('Score'),
                is: 'not',
                condition: 'weird',
                text: '3',
              },
            ],
          ]),
        ),
      ),
    ).toBe('Score is not weird 3')
  })

  it('splits a step variable out as its own part, labelled by last segment', () => {
    const parts = getConditionBlockPreviewParts(
      conditions([
        [
          {
            field: variable('Responses.Email address'),
            condition: 'equals',
            text: 'a@b.gov.sg',
          },
        ],
      ]),
    )

    expect(parts[0]).toStrictEqual({
      type: 'variable',
      id: `step.${STEP_ID}.Responses.Email address`,
      label: 'Email address',
      position: 'leading',
    })
  })

  it('drops a variable pipe modifier from the lookup id', () => {
    const parts = getConditionBlockPreviewParts(
      conditions([
        [
          {
            field: `{{step.${STEP_ID}.Amount|currency}}`,
            condition: 'gt',
            text: '0',
          },
        ],
      ]),
    )

    expect(parts[0]).toStrictEqual({
      type: 'variable',
      id: `step.${STEP_ID}.Amount`,
      label: 'Amount',
      position: 'leading',
    })
  })

  it('keeps literal text around a variable', () => {
    const parts = getConditionBlockPreviewParts(
      conditions([
        [
          {
            field: variable('Name'),
            condition: 'contains',
            text: `Hi ${variable('Nickname')} !`,
          },
        ],
      ]),
    )

    expect(asText(parts)).toBe('Name contains Hi Nickname !')
    expect(parts.filter((part) => part.type === 'variable')).toHaveLength(2)
  })

  it('handles several variables in one value', () => {
    const parts = getConditionBlockPreviewParts(
      conditions([
        [
          {
            field: `{{step.${STEP_ID}.First}} {{step.${OTHER_STEP_ID}.Last}}`,
            condition: 'equals',
            text: 'x',
          },
        ],
      ]),
    )

    expect(
      parts
        .filter(
          (part): part is Extract<ConditionPreviewPart, { type: 'variable' }> =>
            part.type === 'variable',
        )
        .map((part) => part.label),
    ).toStrictEqual(['First', 'Last'])
  })

  it('treats a plain (non-variable) value as text', () => {
    expect(
      asText(
        getConditionBlockPreviewParts(
          conditions([[{ field: 'Age', condition: 'lt', text: '18' }]]),
        ),
      ),
    ).toBe('Age is less than 18')
  })

  it('stringifies numeric and boolean parameter values', () => {
    expect(
      asText(
        getConditionBlockPreviewParts(
          conditions([[{ field: 42, condition: 'equals', text: true }]]),
        ),
      ),
    ).toBe('42 is equal to true')
  })

  it('previews the only non-empty row, skipping blank rows and groups', () => {
    expect(
      asText(
        getConditionBlockPreviewParts(
          conditions([
            [{ field: '', condition: '', text: '' }],
            [
              { field: '', condition: '', text: '' },
              { field: variable('Second'), condition: 'equals', text: 'yes' },
            ],
          ]),
        ),
      ),
    ).toBe('Second is equal to yes')
  })

  it('labels two filled rows in one group as multiple conditions', () => {
    expect(
      getConditionBlockPreviewParts(
        conditions([
          [
            { field: variable('First'), condition: 'equals', text: 'yes' },
            { field: variable('Second'), condition: 'equals', text: 'no' },
          ],
        ]),
      ),
    ).toStrictEqual([{ type: 'text', text: 'Multiple conditions' }])
  })

  it('labels one filled row per group as multiple conditions', () => {
    expect(
      getConditionBlockPreviewParts(
        conditions([
          [{ field: variable('First'), condition: 'equals', text: 'yes' }],
          [{ field: variable('Second'), condition: 'equals', text: 'no' }],
        ]),
      ),
    ).toStrictEqual([{ type: 'text', text: 'Multiple conditions' }])
  })

  it('keeps the sentence when the second row is still blank', () => {
    expect(
      asText(
        getConditionBlockPreviewParts(
          conditions([
            [
              { field: variable('First'), condition: 'equals', text: 'yes' },
              { field: '', condition: '', text: '' },
            ],
          ]),
        ),
      ),
    ).toBe('First is equal to yes')
  })

  it('counts a half-filled second row as another condition', () => {
    expect(
      getConditionBlockPreviewParts(
        conditions([
          [
            { field: variable('First'), condition: 'equals', text: 'yes' },
            { field: variable('Second'), condition: '', text: '' },
          ],
        ]),
      ),
    ).toStrictEqual([{ type: 'text', text: 'Multiple conditions' }])
  })

  it('tolerates a group with no rows array', () => {
    expect(
      asText(
        getConditionBlockPreviewParts(
          fromPartial<IJSONObject>({
            conditions: [{}],
          }),
        ),
      ),
    ).toBe('Specify condition')
  })

  it('tolerates conditions that are not an array', () => {
    expect(
      asText(
        getConditionBlockPreviewParts(
          fromPartial<IJSONObject>({
            conditions: 'nonsense',
          }),
        ),
      ),
    ).toBe('Specify condition')
  })

  it('drops a field that is neither text nor a number', () => {
    expect(
      asText(
        getConditionBlockPreviewParts(
          conditions([[{ field: { a: 1 }, condition: 'equals', text: 'x' }]]),
        ),
      ),
    ).toBe('is equal to x')
  })

  it('marks typed values as literals and the operator as a connective', () => {
    const parts = getConditionBlockPreviewParts(
      conditions([
        [
          {
            field: variable('Amount'),
            condition: 'gte',
            text: 'Finance & Corporate Services Division',
          },
        ],
      ]),
    )

    expect(typesOf(parts)).toStrictEqual([
      'variable',
      'text',
      'text',
      'literal',
    ])
    // The header leaves a `text` part intact and may truncate a `literal`.
    expect(parts.find((part) => part.type === 'text')).toStrictEqual({
      type: 'text',
      text: ' is greater than or equal to',
    })
  })

  it('keeps literal runs around a variable as literals', () => {
    const parts = getConditionBlockPreviewParts(
      conditions([
        [
          {
            field: 'Name',
            condition: 'contains',
            text: `Hi ${variable('Nickname')} !`,
          },
        ],
      ]),
    )

    expect(typesOf(parts)).toStrictEqual([
      'literal',
      'text',
      'text',
      'literal',
      'variable',
      'literal',
    ])
  })

  it('marks the placeholder as a connective so it is never truncated', () => {
    expect(typesOf(getConditionBlockPreviewParts(undefined))).toStrictEqual([
      'text',
    ])
  })

  it('marks where in the sentence each part sits', () => {
    const parts = getConditionBlockPreviewParts(
      conditions([
        [
          {
            field: variable('Name'),
            condition: 'equals',
            text: `Hi ${variable('Nickname')}`,
          },
        ],
      ]),
    )

    const positions = parts
      .filter(
        (
          part,
        ): part is Extract<
          ConditionPreviewPart,
          { type: 'variable' | 'literal' }
        > => part.type === 'variable' || part.type === 'literal',
      )
      .map((part) => part.position)

    // field, then the value's literal prefix and its variable
    expect(positions).toStrictEqual(['leading', 'trailing', 'trailing'])
  })

  it('marks a typed field leading and a typed value trailing', () => {
    const parts = getConditionBlockPreviewParts(
      conditions([[{ field: 'Age', condition: 'lt', text: '18' }]]),
    )

    expect(parts).toStrictEqual([
      { type: 'literal', text: 'Age', position: 'leading' },
      { type: 'text', text: ' is less than' },
      { type: 'text', text: ' ' },
      { type: 'literal', text: '18', position: 'trailing' },
    ])
  })
})

describe(getForEachBlockPreviewParts, () => {
  it('falls back to a prompt when no list is set', () => {
    const prompt = [{ type: 'text', text: 'Specify list' }]

    expect(getForEachBlockPreviewParts(undefined)).toStrictEqual(prompt)
    expect(getForEachBlockPreviewParts({} as IJSONObject)).toStrictEqual(prompt)
    expect(
      getForEachBlockPreviewParts(fromPartial<IJSONObject>({ items: '   ' })),
    ).toStrictEqual(prompt)
    expect(
      getForEachBlockPreviewParts(fromPartial<IJSONObject>({ items: 12 })),
    ).toStrictEqual(prompt)
  })

  it('reads as a sentence with "item" and the list name emphasised', () => {
    const parts = getForEachBlockPreviewParts(
      fromPartial<IJSONObject>({
        items: variable('Rows'),
      }),
    )

    expect(asText(parts)).toBe('For every item in Rows')
    expect(parts).toStrictEqual([
      { type: 'text', text: 'For every ' },
      { type: 'emphasis', text: 'item' },
      { type: 'text', text: ' in ' },
      {
        type: 'variable',
        id: `step.${STEP_ID}.Rows`,
        label: 'Rows',
        position: 'trailing',
      },
    ])
  })

  it('accepts a plain list name', () => {
    expect(
      asText(
        getForEachBlockPreviewParts(
          fromPartial<IJSONObject>({
            items: 'my rows',
          }),
        ),
      ),
    ).toBe('For every item in my rows')
  })
})
