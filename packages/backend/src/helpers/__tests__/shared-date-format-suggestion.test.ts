import { suggestDateFormat } from '@plumber/shared'
import { describe, expect, it } from 'vitest'

import { field } from '@/apps/formatter/actions/date-time/common/date-time-format'

describe(suggestDateFormat, () => {
  it.each(
    field.options
      .filter((option) => option.value !== 'excelFormattedDate')
      .map((option) => [option.description, option.value]),
  )('suggests the example %s as its own option %s', (sample, value) => {
    expect(suggestDateFormat(sample)).toStrictEqual(value)
  })

  it.each([
    ['5 Sept 2024', 'formsgDateField'],
    ['25 June 2024', 'dd LLLL yyyy'],
    ['13/3/2024', 'dd/LL/yyyy'],
    ['1:04 PM', 'hh:mm a'],
    [' 25 MAR 2024 ', 'formsgDateField'],
    ['45376', 'excelFormattedDate'],
    ['45376.5', 'excelFormattedDate'],
    ['0.5', 'excelFormattedDate'],
    ['.75', 'excelFormattedDate'],
  ])('suggests %s as %s', (sample, value) => {
    expect(suggestDateFormat(sample)).toStrictEqual(value)
  })

  it.each([
    ['25/05/2026', 'dd/LL/yyyy'],
    ['13/1/2026', 'dd/LL/yyyy'],
    ['04/04/2026', 'dd/LL/yyyy'],
    ['4/04/2026', 'dd/LL/yyyy'],
    ['04/4/2026', 'dd/LL/yyyy'],
    ['12/12/2026', 'dd/LL/yyyy'],
    ['25/05/26', 'dd/LL/yy'],
    ['4/04/26', 'dd/LL/yy'],
    ['04/4/26', 'dd/LL/yy'],
  ])('suggests the unambiguous slash date %s as %s', (sample, value) => {
    expect(suggestDateFormat(sample)).toStrictEqual(value)
  })

  it.each(['04/05/2026', '4/5/2026', '12/01/26', '1/10/2026'])(
    'suggests nothing for %s, whose day and month could swap',
    (sample) => {
      expect(suggestDateFormat(sample)).toBeUndefined()
    },
  )

  it.each(['2024', '2024.5', '12.5'])(
    'does not suggest an Excel date number for %s',
    (sample) => {
      expect(suggestDateFormat(sample)).toBeUndefined()
    },
  )

  it.each(['31/02/2026', '25:61', '30 Feb 2024'])(
    'suggests nothing for %s, which is not a real date',
    (sample) => {
      expect(suggestDateFormat(sample)).toBeUndefined()
    },
  )

  it.each(['hello', '25-03-2024', '', '   '])(
    'suggests nothing for %s',
    (sample) => {
      expect(suggestDateFormat(sample)).toBeUndefined()
    },
  )
})
