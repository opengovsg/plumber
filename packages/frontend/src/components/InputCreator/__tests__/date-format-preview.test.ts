import { describe, expect, it } from 'vitest'

import {
  type DateSample,
  exampleLabelPrefix,
  formatExample,
  parseSample,
  suggestedOption,
} from '../date-format-preview'

describe('parseSample', () => {
  it.each([
    ['23 Feb 2024', 'formsgDateField'],
    ['23/2/2024', 'dd/LL/yyyy'],
    ['23 February 2024', 'dd LLLL yyyy'],
    ['2024-02-23T00:00:00+08:00', 'formsgSubmissionTime'],
    ['45345', 'excelFormattedDate'],
  ])('parses %s as %s', (input, format) => {
    expect(parseSample(input, format)?.toISODate()).toBe('2024-02-23')
  })

  it.each([
    ['23 Feb 2024', 'dd/LL/yyyy'],
    ['', 'formsgDateField'],
    ['-1', 'excelFormattedDate'],
    ['23 Feb 2024', 'now'],
  ])('returns null for %s as %s', (input, format) => {
    expect(parseSample(input, format)).toBeNull()
  })
})

describe('formatExample', () => {
  const sample = parseSample('23 Feb 2024 01:04 pm', 'dd LLL yyyy hh:mm a')!

  it.each([
    ['dd/LL/yyyy', '23/02/2024'],
    ['dd LLLL yyyy', '23 February 2024'],
    ['formsgDateField', '23 Feb 2024'],
    ['hh:mm a', '01:04 pm'],
    ['formsgSubmissionTime', '2024-02-23T13:04:00.000+08:00'],
    ['excelFormattedDate', '45345.54444 → 23 Feb 2024'],
  ])('formats %s as %s', (format, expected) => {
    expect(formatExample(sample, format)).toBe(expected)
  })

  it('prints September as Sep', () => {
    const september = parseSample('5 Sep 2024', 'formsgDateField')!
    expect(formatExample(september, 'dd LLL yyyy')).toBe('05 Sep 2024')
  })

  it('keeps the Excel serial on the same day just before midnight', () => {
    const lateNight = parseSample(
      '2024-03-25T23:59:59.900+08:00',
      'formsgSubmissionTime',
    )!

    expect(formatExample(lateNight, 'excelFormattedDate')).toBe(
      '45376.99999 → 25 Mar 2024',
    )
  })

  it('rounds an Excel serial to five decimals', () => {
    const morning = parseSample(
      '2024-03-25T07:12:00+08:00',
      'formsgSubmissionTime',
    )!

    expect(formatExample(morning, 'excelFormattedDate')).toBe(
      '45376.3 → 25 Mar 2024',
    )
  })

  it('returns null for an Excel serial the formatter rejects', () => {
    const epoch = parseSample('30 Dec 1899', 'formsgDateField')!
    expect(formatExample(epoch, 'excelFormattedDate')).toBeNull()
  })

  it('returns null for an Excel serial the formatter would read as another time', () => {
    const skippedMidnight = parseSample(
      '1942-02-16T23:30:00+09:00',
      'formsgSubmissionTime',
    )!

    expect(formatExample(skippedMidnight, 'excelFormattedDate')).toBeNull()
  })

  it('returns null for now', () => {
    expect(formatExample(sample, 'now')).toBeNull()
  })
})

describe(suggestedOption, () => {
  const options = [
    { label: 'DD MMM YYYY', value: 'formsgDateField' },
    { label: 'DD/MM/YYYY', value: 'dd/LL/yyyy' },
  ]

  it('suggests the option that matches the sample', () => {
    expect(suggestedOption('25/03/2024', options)).toBe('dd/LL/yyyy')
  })

  it('suggests nothing when the matching format is not an option', () => {
    expect(suggestedOption('13:04', options)).toBeUndefined()
  })

  it('suggests nothing when the day and month could swap', () => {
    expect(suggestedOption('04/05/2026', options)).toBeUndefined()
  })

  it('suggests nothing without a sample', () => {
    expect(suggestedOption(undefined, options)).toBeUndefined()
  })

  it('suggests an Excel date number only when the step can write one', () => {
    const withExcel = [
      ...options,
      { label: 'Excel date number', value: 'excelFormattedDate' },
    ]

    expect(suggestedOption('45376', withExcel)).toBe('excelFormattedDate')
    expect(suggestedOption('45376', withExcel, true)).toBeUndefined()
    expect(suggestedOption('25/03/2024', withExcel, true)).toBe('dd/LL/yyyy')
  })
})

describe(exampleLabelPrefix, () => {
  const ready: DateSample = {
    status: 'ready',
    dateTime: parseSample('7 Nov 2025', 'formsgDateField')!,
  }

  // An unresolved variable gives an empty sample, so the field shows a fixed example.
  it.each<[string, DateSample]>([
    ['an unresolved variable', { status: 'empty' }],
    ['a value the input format cannot read', { status: 'unreadable' }],
  ])('marks a saved format as an example for %s', (_, sample) => {
    expect(exampleLabelPrefix(sample, 'dd/LL/yyyy')).toBe('e.g. ')
  })

  it('shows the step date without a prefix once the sample is read', () => {
    expect(exampleLabelPrefix(ready, 'dd/LL/yyyy')).toBeUndefined()
  })

  it('marks an Excel example the formatter cannot write for this date', () => {
    const skippedMidnight: DateSample = {
      status: 'ready',
      dateTime: parseSample(
        '1942-02-16T23:30:00+09:00',
        'formsgSubmissionTime',
      )!,
    }

    expect(exampleLabelPrefix(skippedMidnight, 'excelFormattedDate')).toBe(
      'e.g. ',
    )
  })

  it.each([undefined, '', 'now', 'notAFormat'])(
    'adds no prefix for %j',
    (format) => {
      expect(exampleLabelPrefix({ status: 'empty' }, format)).toBeUndefined()
    },
  )
})
