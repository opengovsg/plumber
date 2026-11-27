import { randomUUID } from 'node:crypto'

import { MAX_TABLE_VARIABLE_COLUMNS } from '@plumber/shared'
import type { IJSONObject } from '@plumber/types'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'

import type ExecutionStep from '@/models/execution-step'

import computeParameters, {
  isTableLimitExceeded,
  MAX_MODIFIER_HEX_LENGTH,
} from '../compute-parameters'
import { hexEncode } from '../hex-encoding'

const randomStepID = randomUUID()

const executionSteps = [
  fromPartial<ExecutionStep>({
    stepId: randomStepID,
    dataOut: {
      stringProp: 'string value',
      numberProp: 123,
      'space separated prop': 'space separated value',
      arrayProp: ['array value 1', 'hehe', 'array value 3'], // for-each intro
      arrayPropWithCommas: [
        'array value 1, with, commas',
        'hehe',
        'array value 3',
        'array value 4, with comma',
      ],
      tableProp: {
        rows: [{ data: { name: 'John' } }],
        columns: [{ id: 'name', name: 'Name', value: 'name' }],
      },
    },
  }),
]

describe('compute parameters', () => {
  it.each<{
    testDescription: string
    params: IJSONObject
    expected: IJSONObject
  }>([
    {
      testDescription: 'strings',
      params: {
        paramWithStringVar: `herp! {{step.${randomStepID}.stringProp}}`,
        paramWithNumberVar: `derp! {{step.${randomStepID}.numberProp}}`,
        paramWithSpaceVar: `derp! {{step.${randomStepID}.space separated prop}}`,
      },
      expected: {
        paramWithStringVar: 'herp! string value',
        paramWithNumberVar: 'derp! 123',
        paramWithSpaceVar: `derp! space separated value`,
      },
    },
    {
      testDescription: 'string arrays',
      params: {
        arrayParam: [
          `{{step.${randomStepID}.stringProp}}`,
          `{{step.${randomStepID}.numberProp}}`,
          `{{step.${randomStepID}.space separated prop}}`,
        ],
      },
      expected: {
        arrayParam: [
          'string value',
          // this is expected to be string; we preserve the original type
          '123',
          'space separated value',
        ],
      },
    },
    {
      testDescription: 'non-nested objects',
      params: {
        objectParam: {
          key1: `prefix {{step.${randomStepID}.stringProp}}`,
          key2: `{{step.${randomStepID}.numberProp}}`,
          key3: `{{step.${randomStepID}.space separated prop}}`,
        },
      },
      expected: {
        objectParam: {
          key1: 'prefix string value',
          key2: '123',
          key3: `space separated value`,
        },
      },
    },
    {
      testDescription: 'arrays of non-nested objects',
      params: {
        arrayParam: [
          {
            key1: `object 1 - {{step.${randomStepID}.stringProp}}`,
          },
          {
            key1: `object 2 - {{step.${randomStepID}.numberProp}}`,
          },
          {
            key1: `object 3 - {{step.${randomStepID}.space separated prop}}`,
          },
          {
            key1: `object 4 - {{step.${randomStepID}.arrayProp}}`,
          },
        ],
      },
      expected: {
        arrayParam: [
          { key1: 'object 1 - string value' },
          { key1: 'object 2 - 123' },
          { key1: 'object 3 - space separated value' },
          { key1: 'object 4 - array value 1, hehe, array value 3' },
        ],
      },
    },
    {
      testDescription: 'nested objects',
      params: {
        objectParam: {
          subObject: {
            key1: `{{step.${randomStepID}.numberProp}}`,
          },
        },
      },
      expected: {
        objectParam: {
          subObject: {
            key1: '123',
          },
        },
      },
    },
    {
      testDescription: 'objects with arrays',
      params: {
        objectParam: {
          key1: [
            `{{step.${randomStepID}.numberProp}}`,
            `{{step.${randomStepID}.stringProp}}`,
            `{{step.${randomStepID}.space separated prop}}`,
          ],
        },
      },
      expected: {
        objectParam: {
          key1: ['123', 'string value', 'space separated value'],
        },
      },
    },
    {
      testDescription: 'nested objects with an array prop',
      params: {
        objectParam: {
          subObject: {
            key1: `{{step.${randomStepID}.numberProp}}`,
            key2: `{{step.${randomStepID}.arrayProp}} and more...`,
          },
        },
      },
      expected: {
        objectParam: {
          subObject: {
            key1: '123',
            key2: 'array value 1, hehe, array value 3 and more...',
          },
        },
      },
    },
  ])(
    'performs variable substitution on $testDescription',
    ({ params, expected }) => {
      const result = computeParameters(params, executionSteps)
      expect(result).toStrictEqual(expected)
    },
  )

  it.each([
    {
      testDescription: 'entire object',
      params: {
        param1: `{{step.${randomStepID}.tableProp}}`,
      },
      expected: {
        param1: executionSteps[0].dataOut!.tableProp,
      },
    },
    {
      testDescription: 'entire array',
      params: {
        param2: `{{step.${randomStepID}.arrayProp}}`,
      },
      expected: {
        param2: executionSteps[0].dataOut!.arrayProp,
      },
    },
    {
      testDescription: 'array with values containing commas',
      params: {
        param3: `{{step.${randomStepID}.arrayPropWithCommas}}`,
      },
      expected: {
        param3: executionSteps[0].dataOut!.arrayPropWithCommas,
      },
    },
  ])(
    'performs for-each variable substitution on $testDescription ',
    ({
      params,
      expected,
    }: {
      params: Record<string, any>
      expected: Record<string, any>
    }) => {
      const result = computeParameters(params, executionSteps, undefined, {
        executionStepMetadata: { iteration: 1 },
        forEachStepPosition: 0,
        stepPositions: {},
        isForEachStep: true,
      })

      expect(result).toStrictEqual(expected)
    },
  )

  it.each<{ testDescription: string; params: IJSONObject }>([
    {
      testDescription: 'strings',
      params: {
        param: 'herp!',
      },
    },
    {
      testDescription: 'string arrays',
      params: {
        arrayParam: ['derp', 'meh'],
      },
    },
    {
      testDescription: 'non-nested objects',
      params: {
        objectParam: {
          key1: 'derp',
          key2: 'meh',
        },
      },
    },
    {
      testDescription: 'arrays of non-nested objects',
      params: {
        arrayParam: [
          {
            key1: 'object 1',
          },
          {
            key1: 'object 2',
          },
        ],
      },
    },
    {
      testDescription: 'nested objects',
      params: {
        objectParam: {
          subObject: {
            key1: 'herp derp',
          },
        },
      },
    },
    {
      testDescription: 'objects with arrays',
      params: {
        objectParam: {
          key1: ['zzzz', 'topkek'],
        },
      },
    },
  ])('is a no-op on $testDescription without variables', ({ params }) => {
    const result = computeParameters(params, executionSteps)
    expect(result).toStrictEqual(params)
  })

  it('correctly processes parameters that have a mix of prop types', () => {
    const result = computeParameters(
      {
        stringParam: 'hi thar',
        numArrayParam: [1, 2, 3],
        objectParam: {
          a: '1',
          b: '2',
          nestedMixedArray: [
            { deepNest: `{{step.${randomStepID}.stringProp}} suffix` },
            8000,
            `{{step.${randomStepID}.stringProp}}`,
          ],
        },
        mixedArrayParam: [
          `herp! {{step.${randomStepID}.stringProp}}`,
          9000,
          {
            key1: `{{step.${randomStepID}.stringProp}} suffix`,
            nestedArray: [
              'zzz',
              '',
              `{{step.${randomStepID}.stringProp}}`,
              8888,
            ],
            anotherObject: {
              xyz: `{{step.${randomStepID}.numberProp}}`,
              abc: 'kek',
            },
          },
          `{{step.${randomStepID}.numberProp}}`,
        ],
      },
      executionSteps,
    )

    expect(result).toStrictEqual({
      stringParam: 'hi thar',
      numArrayParam: [1, 2, 3],
      objectParam: {
        a: '1',
        b: '2',
        nestedMixedArray: [
          { deepNest: 'string value suffix' },
          8000,
          'string value',
        ],
      },
      mixedArrayParam: [
        'herp! string value',
        9000,
        {
          key1: 'string value suffix',
          nestedArray: ['zzz', '', 'string value', 8888],
          anotherObject: {
            xyz: '123',
            abc: 'kek',
          },
        },
        '123',
      ],
    })
  })

  it('should work with space separated keys', () => {
    const executionStep = [
      fromPartial<ExecutionStep>({
        stepId: randomStepID,
        appKey: 'test-app',
        dataOut: {
          '   weopfkweopf     ': 'Itsa me',
          'weiofjwef wefwe fwe fwefwe f  ': 'Mario!',
        },
      }),
    ]

    const params = {
      toSubstitute: `{{step.${randomStepID}.   weopfkweopf     }} {{step.${randomStepID}.weiofjwef wefwe fwe fwefwe f  }}`,
    }

    const expected = {
      toSubstitute: 'Itsa me Mario!',
    }

    const result = computeParameters(params, executionStep)
    expect(result).toStrictEqual(expected)
  })

  it('should not replace parameters with tabs or newlines', () => {
    const executionStep = [
      fromPartial<ExecutionStep>({
        stepId: randomStepID,
        appKey: 'test-app',
        dataOut: {
          '\tab tab\t': 'Itsa me',
          'newlines\n': 'Mario!',
        },
      }),
    ]

    const params = {
      toSubstitute: `{{step.${randomStepID}.\tab tab\t}} {{step.${randomStepID}.newlines\n}}`,
    }

    const expected = {
      toSubstitute: `{{step.${randomStepID}.\tab tab\t}} {{step.${randomStepID}.newlines\n}}`,
    }

    const result = computeParameters(params, executionStep)
    expect(result).toStrictEqual(expected)
  })

  it('should process parameters with underscores in keys', () => {
    const executionStep = [
      fromPartial<ExecutionStep>({
        stepId: randomStepID,
        dataOut: {
          childrenbirthrecords_abc_childdateofbirth_0: {
            fieldType: 'children',
            question: 'Child Date of birth',
            answer: '31/03/2017',
            order: 1,
          },
          childrenbirthrecords_abc_childname_0: {
            fieldType: 'children',
            question: 'Child Name',
            answer: 'John Doe',
            order: 2,
          },
        },
      }),
    ]

    const params = {
      toSubstitute: `{{step.${randomStepID}.childrenbirthrecords_abc_childdateofbirth_0.answer}} {{step.${randomStepID}.childrenbirthrecords_abc_childname_0.answer}}`,
    }

    const expected = {
      toSubstitute: `31/03/2017 John Doe`,
    }

    const result = computeParameters(params, executionStep)
    expect(result).toStrictEqual(expected)
  })

  it('preserves checkbox arrays only when preserveArrayVariables is set', () => {
    const params = {
      caseFields: [
        {
          field: 'categories',
          fieldType: 'checkbox',
          value: `{{step.${randomStepID}.arrayProp}}`,
        },
      ],
    }

    const preprocessVariable = (key: string, value: unknown) => {
      if (key === 'value' && Array.isArray(value)) {
        return value
      }

      if (Array.isArray(value)) {
        return value.join(', ')
      }

      return value
    }

    const result = computeParameters(
      params,
      executionSteps,
      preprocessVariable,
      undefined,
      true,
    )

    expect(result).toStrictEqual({
      caseFields: [
        {
          field: 'categories',
          fieldType: 'checkbox',
          value: ['array value 1', 'hehe', 'array value 3'],
        },
      ],
    })
  })

  it('joins checkbox arrays by default even when preprocessVariable exists', () => {
    const params = {
      text: `{{step.${randomStepID}.arrayProp}}`,
    }

    const preprocessVariable = (key: string, value: unknown) => {
      if (key === 'text' && typeof value === 'string') {
        return `[escaped]${value}`
      }

      return value
    }

    const result = computeParameters(params, executionSteps, preprocessVariable)
    expect(result).toStrictEqual({
      text: '[escaped]array value 1, hehe, array value 3',
    })
    expect(result.text).toBeTypeOf('string')
  })

  it('still joins checkbox arrays without preprocessVariable', () => {
    const params = {
      value: `{{step.${randomStepID}.arrayProp}}`,
    }

    const result = computeParameters(params, executionSteps)
    expect(result).toStrictEqual({
      value: 'array value 1, hehe, array value 3',
    })
  })

  it('processes 10k keys without quadratic copying', () => {
    const params = Object.fromEntries(
      Array.from({ length: 10_000 }, (_, i) => [`key${i}`, 'value']),
    )

    const start = performance.now()
    const result = computeParameters(params, executionSteps)
    expect(performance.now() - start).toBeLessThan(500)
    expect(Object.keys(result)).toHaveLength(10_000)
  })

  it('keeps unusual keys as own properties in the same order', () => {
    const params = JSON.parse(
      '{"b":"x","2":"n","1":"m","__proto__":{"polluted":"y"},"constructor":"c","":"empty"}',
    )

    const result = computeParameters(params, executionSteps)
    expect(Object.keys(result)).toStrictEqual([
      '1',
      '2',
      'b',
      '__proto__',
      'constructor',
      '',
    ])
    expect(Object.getPrototypeOf(result)).toBe(Object.prototype)
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
  })

  describe('table modifier', () => {
    const tableVariable = (modifier: string) =>
      `{{step.${randomStepID}.tableProp|${hexEncode(modifier)}}}`

    it('dedupes selected column ids', () => {
      const preprocessVariable = vi.fn((_key: string, value: unknown) => value)
      computeParameters(
        { body: tableVariable('table:name,name,name') },
        executionSteps,
        preprocessVariable,
      )
      expect(preprocessVariable).toHaveBeenCalledWith(
        'body',
        expect.objectContaining({ selectedColumnIds: ['name'] }),
      )
    })

    it('shares one cell budget across every field in a step', () => {
      const preprocessVariable = vi.fn((_key: string, value: unknown) => value)
      computeParameters(
        {
          body: tableVariable('table:name'),
          subject: [tableVariable('table:name')],
          nested: { body: tableVariable('table:name') },
        },
        executionSteps,
        preprocessVariable,
      )

      const budgets = preprocessVariable.mock.calls.map(
        ([, marker]) => (marker as { renderer: unknown }).renderer,
      )

      expect(budgets).toHaveLength(3)
      expect(new Set(budgets).size).toBe(1)
    })

    it('accepts a modifier with the most columns of the longest column ids', () => {
      const preprocessVariable = vi.fn((_key: string, value: unknown) => value)
      const longestId = 'f'.repeat(255 * 4 * 2)

      const ids = Array.from(
        { length: MAX_TABLE_VARIABLE_COLUMNS },
        (_, i) => `${i}`.padStart(3, '0') + longestId.slice(3),
      )

      const hex = hexEncode(`table:${ids.join(',')}`)
      expect(hex.length).toBeLessThanOrEqual(MAX_MODIFIER_HEX_LENGTH)
      computeParameters(
        { body: `{{step.${randomStepID}.tableProp|${hex}}}` },
        executionSteps,
        preprocessVariable,
      )
      expect(preprocessVariable).toHaveBeenCalledWith(
        'body',
        expect.objectContaining({ selectedColumnIds: ids }),
      )
    })

    it.each([
      ['lowercase', (hex: string) => hex],
      ['uppercase', (hex: string) => hex.toUpperCase()],
    ])(
      'flags an oversized %s table modifier and empties the step budget',
      (_case, toCase) => {
        const preprocessVariable = vi.fn(
          (_key: string, value: unknown) => value,
        )

        const hex = toCase(hexEncode(`table:${'name,'.repeat(70_000)}`))
        const oversized = `{{step.${randomStepID}.tableProp|${hex}}}`

        const result = computeParameters(
          { body: `${oversized}${tableVariable('table:name')}` },
          executionSteps,
          preprocessVariable,
        )

        expect(isTableLimitExceeded(result)).toBe(true)

        const [[, marker]] = preprocessVariable.mock.calls as [
          string,
          { renderer: { isLimitExceeded: boolean } },
        ][]

        expect(marker.renderer.isLimitExceeded).toBe(true)
      },
    )
  })
})
