import '@/types/luxon-extensions'
import type { IGlobalVariable } from '@plumber/types'
import { Settings as LuxonSettings } from 'luxon'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { transformData } from '../actions/date-time/transforms/add-subtract-date-time/transform-data'

// TZ formatting replicated here (see appConfig) as tests don't load the app
// config module.
LuxonSettings.defaultZone = 'Asia/Singapore'

LuxonSettings.defaultLocale = 'en-SG'

const mocks = vi.hoisted(() => ({
  setActionItem: vi.fn<IGlobalVariable['setActionItem']>(),
  logError: vi.fn<(typeof import('@/helpers/logger'))['default']['error']>(),
}))

vi.mock('@/helpers/logger', () => ({
  default: {
    error: mocks.logError,
  },
}))

describe('add / subtract date time', () => {
  let $: IGlobalVariable

  beforeEach(() => {
    $ = {
      step: {
        parameters: {},
      },
      setActionItem: mocks.setActionItem,
    } as unknown as IGlobalVariable
  })

  afterEach(() => {
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  it.each([
    // Addition
    {
      op: { opType: 'add', timeUnit: 'seconds', timeAmount: '37' },
      expectedResult: '2024-04-01T12:05:47.000+08:00',
    },
    {
      op: { opType: 'add', timeUnit: 'minutes', timeAmount: '20' },
      expectedResult: '2024-04-01T12:25:10.000+08:00',
    },
    {
      op: { opType: 'add', timeUnit: 'hours', timeAmount: '3' },
      expectedResult: '2024-04-01T15:05:10.000+08:00',
    },
    {
      op: { opType: 'add', timeUnit: 'days', timeAmount: '1' },
      expectedResult: '2024-04-02T12:05:10.000+08:00',
    },
    {
      op: { opType: 'add', timeUnit: 'months', timeAmount: '2' },
      expectedResult: '2024-06-01T12:05:10.000+08:00',
    },
    {
      op: { opType: 'add', timeUnit: 'months', timeAmount: '0' },
      expectedResult: '2024-04-01T12:05:10.000+08:00',
    },

    // Addition (negative numbers)
    {
      op: { opType: 'add', timeUnit: 'seconds', timeAmount: '-8' },
      expectedResult: '2024-04-01T12:05:02.000+08:00',
    },
    {
      op: { opType: 'add', timeUnit: 'minutes', timeAmount: '-3' },
      expectedResult: '2024-04-01T12:02:10.000+08:00',
    },
    {
      op: { opType: 'add', timeUnit: 'hours', timeAmount: '-9' },
      expectedResult: '2024-04-01T03:05:10.000+08:00',
    },
    {
      op: { opType: 'add', timeUnit: 'days', timeAmount: '-0' },
      expectedResult: '2024-04-01T12:05:10.000+08:00',
    },
    {
      op: { opType: 'add', timeUnit: 'months', timeAmount: '-1' },
      expectedResult: '2024-03-01T12:05:10.000+08:00',
    },

    // Subtraction
    {
      op: { opType: 'subtract', timeUnit: 'seconds', timeAmount: '8' },
      expectedResult: '2024-04-01T12:05:02.000+08:00',
    },
    {
      op: { opType: 'subtract', timeUnit: 'minutes', timeAmount: '2' },
      expectedResult: '2024-04-01T12:03:10.000+08:00',
    },
    {
      op: { opType: 'subtract', timeUnit: 'hours', timeAmount: '3' },
      expectedResult: '2024-04-01T09:05:10.000+08:00',
    },
    {
      op: { opType: 'subtract', timeUnit: 'days', timeAmount: '1' },
      expectedResult: '2024-03-31T12:05:10.000+08:00',
    },
    {
      op: { opType: 'subtract', timeUnit: 'months', timeAmount: '3' },
      expectedResult: '2024-01-01T12:05:10.000+08:00',
    },
    {
      op: { opType: 'subtract', timeUnit: 'months', timeAmount: '0' },
      expectedResult: '2024-04-01T12:05:10.000+08:00',
    },

    // Subtraction (negative numbers)
    {
      op: { opType: 'subtract', timeUnit: 'seconds', timeAmount: '-8' },
      expectedResult: '2024-04-01T12:05:18.000+08:00',
    },
    {
      op: { opType: 'subtract', timeUnit: 'minutes', timeAmount: '-3' },
      expectedResult: '2024-04-01T12:08:10.000+08:00',
    },
    {
      op: { opType: 'subtract', timeUnit: 'hours', timeAmount: '-0' },
      expectedResult: '2024-04-01T12:05:10.000+08:00',
    },
    {
      op: { opType: 'subtract', timeUnit: 'days', timeAmount: '-5' },
      expectedResult: '2024-04-06T12:05:10.000+08:00',
    },
    {
      op: { opType: 'subtract', timeUnit: 'months', timeAmount: '-7' },
      expectedResult: '2024-11-01T12:05:10.000+08:00',
    },

    // Weeks (= exactly 7 days in Luxon)
    {
      op: { opType: 'add', timeUnit: 'weeks', timeAmount: '2' },
      expectedResult: '2024-04-15T12:05:10.000+08:00',
    },
    {
      op: { opType: 'subtract', timeUnit: 'weeks', timeAmount: '1' },
      expectedResult: '2024-03-25T12:05:10.000+08:00',
    },

    // Years
    {
      op: { opType: 'add', timeUnit: 'years', timeAmount: '1' },
      expectedResult: '2025-04-01T12:05:10.000+08:00',
    },
    {
      op: { opType: 'subtract', timeUnit: 'years', timeAmount: '1' },
      expectedResult: '2023-04-01T12:05:10.000+08:00',
    },
  ])(
    'can $op.opType $op.timeAmount $op.timeUnit (without overflow / underflow)',
    ({ op, expectedResult }) => {
      $.step.parameters = {
        dateTimeFormat: 'formsgSubmissionTime',
        addSubtractDateTimeOps: [op],
      }
      transformData($, '2024-04-01T12:05:10.000+08:00')
      expect(mocks.setActionItem).toHaveBeenCalledWith({
        raw: { result: expectedResult },
      })
    },
  )

  it.each([
    // Addition
    {
      op: { opType: 'add', timeUnit: 'seconds', timeAmount: '3680' },
      expectedResult: '2024-04-01T13:06:30.000+08:00',
    },
    {
      op: { opType: 'add', timeUnit: 'minutes', timeAmount: '90' },
      expectedResult: '2024-04-01T13:35:10.000+08:00',
    },
    {
      op: { opType: 'add', timeUnit: 'hours', timeAmount: '48' },
      expectedResult: '2024-04-03T12:05:10.000+08:00',
    },
    {
      op: { opType: 'add', timeUnit: 'days', timeAmount: '38' },
      expectedResult: '2024-05-09T12:05:10.000+08:00',
    },
    {
      op: { opType: 'add', timeUnit: 'months', timeAmount: '22' },
      expectedResult: '2026-02-01T12:05:10.000+08:00',
    },

    // Addition (negative numbers)
    {
      op: { opType: 'add', timeUnit: 'seconds', timeAmount: '-15' },
      expectedResult: '2024-04-01T12:04:55.000+08:00',
    },
    {
      op: { opType: 'add', timeUnit: 'minutes', timeAmount: '-30' },
      expectedResult: '2024-04-01T11:35:10.000+08:00',
    },
    {
      op: { opType: 'add', timeUnit: 'hours', timeAmount: '-20' },
      expectedResult: '2024-03-31T16:05:10.000+08:00',
    },
    {
      op: { opType: 'add', timeUnit: 'days', timeAmount: '-3' },
      expectedResult: '2024-03-29T12:05:10.000+08:00',
    },
    {
      op: { opType: 'add', timeUnit: 'months', timeAmount: '-8' },
      expectedResult: '2023-08-01T12:05:10.000+08:00',
    },

    // Subtraction
    {
      op: { opType: 'subtract', timeUnit: 'seconds', timeAmount: '182' },
      expectedResult: '2024-04-01T12:02:08.000+08:00',
    },
    {
      op: { opType: 'subtract', timeUnit: 'minutes', timeAmount: '90' },
      expectedResult: '2024-04-01T10:35:10.000+08:00',
    },
    {
      op: { opType: 'subtract', timeUnit: 'hours', timeAmount: '72' },
      expectedResult: '2024-03-29T12:05:10.000+08:00',
    },
    {
      op: { opType: 'subtract', timeUnit: 'days', timeAmount: '366' },
      expectedResult: '2023-04-01T12:05:10.000+08:00',
    },
    {
      op: { opType: 'subtract', timeUnit: 'months', timeAmount: '15' },
      expectedResult: '2023-01-01T12:05:10.000+08:00',
    },

    // Subtraction (negative numbers)
    {
      op: { opType: 'subtract', timeUnit: 'seconds', timeAmount: '-70' },
      expectedResult: '2024-04-01T12:06:20.000+08:00',
    },
    {
      op: { opType: 'subtract', timeUnit: 'minutes', timeAmount: '-80' },
      expectedResult: '2024-04-01T13:25:10.000+08:00',
    },
    {
      op: { opType: 'subtract', timeUnit: 'hours', timeAmount: '-12' },
      expectedResult: '2024-04-02T00:05:10.000+08:00',
    },
    {
      op: { opType: 'subtract', timeUnit: 'days', timeAmount: '-35' },
      expectedResult: '2024-05-06T12:05:10.000+08:00',
    },
    {
      op: { opType: 'subtract', timeUnit: 'months', timeAmount: '-10' },
      expectedResult: '2025-02-01T12:05:10.000+08:00',
    },
  ])(
    'can handle overflow / underflow for $op.opType $op.timeAmount $op.timeUnit',
    ({ op, expectedResult }) => {
      $.step.parameters = {
        dateTimeFormat: 'formsgSubmissionTime',
        addSubtractDateTimeOps: [op],
      }
      transformData($, '2024-04-01T12:05:10.000+08:00')
      expect(mocks.setActionItem).toHaveBeenCalledWith({
        raw: { result: expectedResult },
      })
    },
  )

  // Re-use luxon's example:
  // https://moment.github.io/luxon/#/math?id=math-with-multiple-units
  it.each([
    {
      ops: [
        { opType: 'add', timeUnit: 'months', timeAmount: '1' },
        { opType: 'add', timeUnit: 'days', timeAmount: '1' },
      ],
      expectedResult: '31 May 2017',
    },
    {
      ops: [
        { opType: 'add', timeUnit: 'days', timeAmount: '1' },
        { opType: 'add', timeUnit: 'months', timeAmount: '1' },
      ],
      expectedResult: '01 Jun 2017',
    },
  ])(
    'performs date math in the sequence specified by the user',
    ({ ops, expectedResult }) => {
      $.step.parameters = {
        dateTimeFormat: 'formsgDateField',
        addSubtractDateTimeOps: ops,
      }
      transformData($, '30 Apr 2017')
      expect(mocks.setActionItem).toHaveBeenCalledWith({
        raw: { result: expectedResult },
      })
    },
  )

  it.each([
    {
      dateTimeFormat: 'formsgSubmissionTime',
      valueToTransform: '2024-04-01T23:45:08.000+08:00',
      op: { opType: 'add', timeUnit: 'days', timeAmount: '1' },
      expectedResult: '2024-04-02T23:45:08.000+08:00',
    },
    {
      dateTimeFormat: 'formsgDateField',
      valueToTransform: '01 Apr 2024',
      op: { opType: 'add', timeUnit: 'days', timeAmount: '1' },
      expectedResult: '02 Apr 2024',
    },
  ])('preserves the input format after doing date math', (testParams) => {
    const { dateTimeFormat, valueToTransform, op, expectedResult } = testParams
    $.step.parameters = {
      dateTimeFormat,
      addSubtractDateTimeOps: [op],
    }
    transformData($, valueToTransform)
    expect(mocks.setActionItem).toHaveBeenCalledWith({
      raw: { result: expectedResult },
    })
  })

  it('clamps to end of month when adding a year onto a leap day (Feb 29 → Feb 28)', () => {
    $.step.parameters = {
      dateTimeFormat: 'formsgSubmissionTime',
      addSubtractDateTimeOps: [
        { opType: 'add', timeUnit: 'years', timeAmount: '1' },
      ],
    }
    transformData($, '2024-02-29T00:00:00.000+08:00')
    expect(mocks.setActionItem).toHaveBeenCalledWith({
      raw: { result: '2025-02-28T00:00:00.000+08:00' },
    })
  })

  it('reads a value with surrounding spaces', async () => {
    $.step.parameters = {
      dateTimeFormat: 'dd/LL/yyyy',
      addSubtractDateTimeOps: [
        { opType: 'add', timeUnit: 'days', timeAmount: '1' },
      ],
    }
    await transformData($, ' 25/03/2024 ')
    expect(mocks.setActionItem).toHaveBeenCalledWith({
      raw: { result: '26/03/2024' },
    })
  })

  describe('step error kind', () => {
    const addOneDay = [{ opType: 'add', timeUnit: 'days', timeAmount: '1' }]

    it('marks an empty time amount as config', async () => {
      $.step.parameters = {
        dateTimeFormat: 'formsgDateField',
        addSubtractDateTimeOps: [
          { opType: 'add', timeUnit: 'days', timeAmount: '' },
        ],
      }
      await expect(transformData($, '01 Apr 2024')).rejects.toMatchObject({
        kind: 'config',
      })
    })

    it.each([
      { valueToTransform: '', name: 'There is no date / time to change' },
      {
        valueToTransform: '27/07/2026',
        name: '27/07/2026 is not in the format you picked (DD MMM YYYY)',
      },
    ])(
      'marks a value that does not match the format ($valueToTransform) as config',
      async ({ valueToTransform, name }) => {
        $.step.parameters = {
          dateTimeFormat: 'formsgDateField',
          addSubtractDateTimeOps: addOneDay,
        }
        const result = transformData($, valueToTransform)
        await expect(result).rejects.toMatchObject({ kind: 'config' })
        await expect(result).rejects.toThrow(name)
      },
    )

    it.each(['add', 'subtract'])(
      'marks an out-of-range %s amount as config',
      async (opType) => {
        $.step.parameters = {
          dateTimeFormat: 'formsgDateField',
          addSubtractDateTimeOps: [
            { opType, timeUnit: 'days', timeAmount: '1711929600000' },
          ],
        }
        const result = transformData($, '01 Apr 2024')
        await expect(result).rejects.toMatchObject({ kind: 'config' })
        await expect(result).rejects.toThrow(
          'The amount of time is out of range',
        )
        expect(mocks.logError).not.toHaveBeenCalled()
      },
    )

    it('marks an Excel date number as config without logging it', async () => {
      $.step.parameters = {
        dateTimeFormat: 'excelFormattedDate',
        addSubtractDateTimeOps: addOneDay,
      }
      const result = transformData($, '45292')
      await expect(result).rejects.toMatchObject({ kind: 'config' })
      await expect(result).rejects.toThrow(
        'Add/subtract time cannot write its result as Excel date number',
      )
      expect(mocks.setActionItem).not.toHaveBeenCalled()
      expect(mocks.logError).not.toHaveBeenCalled()
    })
  })
})
