import '@/types/luxon-extensions'
import { DateTime, Settings as LuxonSettings } from 'luxon'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  DATE_FORMAT_PREVIEW,
  dateTimeToString,
  parseDateTime,
} from '../actions/date-time/common/date-time-format'
import { id as addSubtractDateTimeId } from '../actions/date-time/transforms/add-subtract-date-time'

// TZ formatting replicated here (see appConfig) as tests don't load the app
// config module.
LuxonSettings.defaultZone = 'Asia/Singapore'

LuxonSettings.defaultLocale = 'en-SG'

describe('common date-time formatter functions', () => {
  describe('date-time formats', () => {
    it('throws an error if it cannot parse a date time string', () => {
      expect(() => parseDateTime('formsgSubmissionTime', 'derp')).toThrow()
    })

    it('throws an error if trying to stringify an invalid date time', () => {
      expect(() =>
        dateTimeToString(
          'formsgSubmissionTime',
          DateTime.now().setZone('America/Blorp'),
        ),
      ).toThrow()
    })

    describe('formsg submission time', () => {
      it('supports parsing FormSG submission time / ISO 8601', () => {
        const dateTime = parseDateTime(
          'formsgSubmissionTime',
          '2024-03-26T10:45:50.584+08:00',
        )

        expect(dateTime.toUnixInteger()).toStrictEqual(1_711_421_150)
      })

      it('supports converting to FormSG submission time / ISO 8601', () => {
        const dateTime = DateTime.fromSeconds(1_711_986_308)
        expect(
          dateTimeToString('formsgSubmissionTime', dateTime),
        ).toStrictEqual('2024-04-01T23:45:08.000+08:00')
      })
    })
  })

  describe('formsg date field', () => {
    it('supports parsing FormSG date field, with time defaulted to midnight', () => {
      const dateTime = parseDateTime('formsgDateField', '28 Mar 2024')
      expect(dateTime.toUnixInteger()).toStrictEqual(1_711_555_200)
    })

    it('supports parsing single-padded day input', () => {
      const dateTime = parseDateTime('formsgDateField', '5 Apr 2024')
      expect(dateTime.toUnixInteger()).toStrictEqual(1_712_246_400)
    })

    it('supports converting to FormSG date field, with time omitted', () => {
      const dateTime = DateTime.fromSeconds(1_711_986_308)
      expect(dateTimeToString('formsgDateField', dateTime)).toStrictEqual(
        '01 Apr 2024',
      )
    })

    it.each(['Sep', 'Sept'])(
      'supports parsing all September MMM shortforms',
      (mmm) => {
        const dateTime = parseDateTime('formsgDateField', `28 ${mmm} 2024`)
        expect(dateTime.toUnixInteger()).toStrictEqual(1_727_452_800)
      },
    )

    it('supports parsing MyInfo Child date field', () => {
      const dateTime = parseDateTime('dd/LL/yyyy', '25/03/2024')
      expect(dateTime.toUnixInteger()).toStrictEqual(1_711_296_000)
    })
  })

  describe('excelFormattedDate', () => {
    // EXCEL_EPOCH = 1899-12-30 (SG time). This corrects for Excel's phantom
    // Feb 29 1900 leap-year bug: serial 45292 = 2024-01-01T00:00:00+08:00.
    it('parses a known serial to the correct SG date (45292 = 2024-01-01)', () => {
      const dateTime = parseDateTime('excelFormattedDate', '45292')
      // 2024-01-01T00:00:00+08:00 = 2023-12-31T16:00:00Z
      expect(dateTime.toUnixInteger()).toStrictEqual(1_704_038_400)
    })

    it('converts fractional serials to time of day (0.5 = 12:00 noon)', () => {
      const dateTime = parseDateTime('excelFormattedDate', '45292.5')
      // 2024-01-01T12:00:00+08:00 = 2024-01-01T04:00:00Z
      expect(dateTime.toUnixInteger()).toStrictEqual(1_704_081_600)
    })

    it('trims whitespace from input', () => {
      const dateTime = parseDateTime('excelFormattedDate', '  45292  ')
      expect(dateTime.toUnixInteger()).toStrictEqual(1_704_038_400)
    })

    it.each(['0', '-1', 'abc', ''])('throws for invalid serial %s', (input) => {
      expect(() => parseDateTime('excelFormattedDate', input)).toThrow()
    })

    it('stringify throws (input-only format)', () => {
      expect(() =>
        dateTimeToString('excelFormattedDate', DateTime.now()),
      ).toThrow()
    })
  })

  describe('now', () => {
    beforeEach(() => {
      vi.useFakeTimers()
      vi.setSystemTime(1_718_445_600_000) // 2024-06-15T10:00:00.000Z = 18:00 SG
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    it('ignores the input value and returns the current time in SG timezone', () => {
      expect(parseDateTime('now', 'ignored').toISO()).toStrictEqual(
        '2024-06-15T18:00:00.000+08:00',
      )
    })

    it('stringify throws (input-only format)', () => {
      expect(() => dateTimeToString('now', DateTime.now())).toThrow()
    })
  })
})

describe('DATE_FORMAT_PREVIEW', () => {
  it('names the transform that writes its result in the picked format', () => {
    expect(DATE_FORMAT_PREVIEW.writesInPickedFormatIf.value).toBe(
      addSubtractDateTimeId,
    )
  })
})
