import type { DateFormat } from '@plumber/shared'
import {
  COMMON_DATE_FORMATS,
  formatDate,
  isInputOnlyFormat,
  parseDate,
  toExcelSerial,
  toPlumberFormat,
} from '@plumber/shared'
import { DateTime, Settings as LuxonSettings } from 'luxon'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const SAMPLE = DateTime.fromISO('2024-03-25T13:04:05.250+08:00', {
  zone: 'Asia/Singapore',
})

describe('shared date formats', () => {
  // A machine outside Singapore must still read dates in Singapore time.
  let defaultZone: typeof LuxonSettings.defaultZone

  beforeAll(() => {
    ;({ defaultZone } = LuxonSettings)
    LuxonSettings.defaultZone = 'UTC'
  })

  afterAll(() => {
    LuxonSettings.defaultZone = defaultZone
  })

  it.each<[DateFormat, string]>([
    ['formsgSubmissionTime', '2024-03-25T13:04:05.250+08:00'],
    ['formsgDateField', '25 Mar 2024'],
    ['excelFormattedDate', '45376'],
    ...COMMON_DATE_FORMATS.map((format): [DateFormat, string] => [
      format,
      toPlumberFormat(SAMPLE, format),
    ]),
  ])('parses %s in Singapore time', (format, input) => {
    const result = parseDate(format, input)

    expect(result.isValid).toBe(true)
    expect(result.zoneName).toBe('Asia/Singapore')
  })

  it('converts an ISO time with another offset to Singapore time', () => {
    const result = parseDate('formsgSubmissionTime', '2024-03-24T17:00:00Z')
    expect(formatDate('dd LLL yyyy', result)).toBe('25 Mar 2024')
  })

  it.each([
    ['dd/LL/yyyy', '5/3/2024', '05/03/2024'],
    ['hh:mm a', '1:04 pm', '01:04 pm'],
  ] as const)('accepts unpadded %s input', (format, input, expected) => {
    expect(formatDate(format, parseDate(format, input))).toBe(expected)
  })

  it('accepts both "Sep" and "Sept"', () => {
    expect(parseDate('formsgDateField', '5 Sep 2024').isValid).toBe(true)
    expect(parseDate('formsgDateField', '5 Sept 2024').isValid).toBe(true)
  })

  it('writes September as "Sep"', () => {
    const september = SAMPLE.set({ month: 9 })
    expect(formatDate('dd LLL yyyy', september)).toBe('25 Sep 2024')
  })

  it.each(['', '0', '-1', 'abc'])(
    'rejects %j as an Excel date number',
    (input) => {
      expect(parseDate('excelFormattedDate', input).isValid).toBe(false)
    },
  )

  it.each([
    ['45376.5', 45_376.5],
    // Singapore moved from UTC+7:30 to UTC+8 at midnight, so this day had 23.5 hours.
    ['29951.5', 29_951.5],
    ['29952.25', 29_952.25],
  ])('round-trips the Excel serial number %s', (input, expected) => {
    expect(toExcelSerial(parseDate('excelFormattedDate', input))).toBe(expected)
  })

  it('writes noon on 31 Dec 1981 as a half day', () => {
    const noon = DateTime.fromObject(
      { year: 1981, month: 12, day: 31, hour: 12 },
      { zone: 'Asia/Singapore' },
    )

    expect(toExcelSerial(noon)).toBe(29_951.5)
  })

  it.each(['1942-02-16T00:00', '1942-02-16T12:00', '1942-02-16T23:30'])(
    'writes no Excel serial for %s, which the parser reads 1.5 hours later',
    (iso) => {
      // Singapore skipped from UTC+7:30 to UTC+9 at midnight on this day.
      const dateTime = DateTime.fromISO(iso, { zone: 'Asia/Singapore' })

      expect(toExcelSerial(dateTime)).toBeNull()
    },
  )

  it('writes an Excel serial on the day after the 1942 jump', () => {
    const dateTime = DateTime.fromISO('1942-02-17T12:00', {
      zone: 'Asia/Singapore',
    })

    expect(toExcelSerial(dateTime)).toBe(15_389.5)
  })

  it.each(['now', 'excelFormattedDate'] as const)(
    'refuses to write %s',
    (format) => {
      expect(isInputOnlyFormat(format)).toBe(true)
      expect(() => formatDate(format, SAMPLE)).toThrow('input-only')
    },
  )
})
