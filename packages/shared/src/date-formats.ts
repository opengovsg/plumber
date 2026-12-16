import type { LocaleOptions } from 'luxon'
import { DateTime } from 'luxon'

// Pinned so the editor preview and runs read a date the same way, whatever the machine's zone.
export const SG_TIMEZONE = 'Asia/Singapore'

export const COMMON_DATE_FORMATS = [
  'dd/LL/yy',
  'dd/LL/yyyy',
  'dd LLL yyyy',
  'dd LLLL yyyy',
  'yyyy/LL/dd',
  'yyyy-LL-dd',
  'hh:mm a',
  'hh:mm:ss a',
  'HH:mm',
  'dd LLL yyyy hh:mm a',
  'dd LLL yyyy hh:mm:ss a',
] as const

export type CommonDateFormat = (typeof COMMON_DATE_FORMATS)[number]

export const DATE_FORMATS = [
  'formsgSubmissionTime',
  // Same as dd LLL yyyy. Kept so saved steps still load.
  'formsgDateField',
  // Lets a step use the run's own time when no earlier step holds a date.
  'now',
  // e.g. 45292 → 1 Jan 2024
  'excelFormattedDate',
  ...COMMON_DATE_FORMATS,
] as const

export type DateFormat = (typeof DATE_FORMATS)[number]

// Single-letter tokens also accept unpadded input, e.g. 5/3/2024.
const LENIENT_PATTERNS: Record<CommonDateFormat, string> = {
  'dd/LL/yy': 'd/L/yy',
  'dd/LL/yyyy': 'd/L/yyyy',
  'dd LLL yyyy': 'd LLL yyyy',
  'dd LLLL yyyy': 'd LLLL yyyy',
  'yyyy/LL/dd': 'yyyy/L/d',
  'yyyy-LL-dd': 'yyyy-L-d',
  'hh:mm a': 'h:mm a',
  'hh:mm:ss a': 'h:mm:ss a',
  'HH:mm': 'H:mm',
  'dd LLL yyyy hh:mm a': 'd LLL yyyy h:mm a',
  'dd LLL yyyy hh:mm:ss a': 'd LLL yyyy h:mm:ss a',
}

const SEPT = /Sept(?!e)/u

// en-SG prints September as "Sept", but FormSG and Excel write "Sep".
export const toPlumberFormat = (
  dateTime: DateTime,
  format: string,
  opts?: LocaleOptions,
): string =>
  dateTime.toFormat(format, { locale: 'en-SG', ...opts }).replace(SEPT, 'Sep')

// en-US accepts only "Sep" and en-SG accepts only "Sept", so users may type either.
const fromFormat = (input: string, pattern: string): DateTime => {
  const result = DateTime.fromFormat(input, pattern, {
    zone: SG_TIMEZONE,
    locale: 'en-US',
  })

  return result.isValid
    ? result
    : DateTime.fromFormat(input, pattern, {
        zone: SG_TIMEZONE,
        locale: 'en-SG',
      })
}

// Excel treats 1900 as a leap year, so serial 1 (1 Jan 1900) counts from 30 Dec 1899.
const excelEpoch = (): DateTime =>
  DateTime.fromObject({ year: 1899, month: 12, day: 30 }, { zone: SG_TIMEZONE })

const parseExcelSerial = (input: string): DateTime => {
  const serial = Number(input)

  // Serial 0 is Excel's "1900-01-00", which is not a real date.
  if (!Number.isFinite(serial) || serial <= 0) {
    return DateTime.invalid('Invalid Excel formatted date')
  }

  // The fraction is the time of day, so adding days covers both.
  return excelEpoch().plus({ days: serial })
}

const MS_PER_DAY = 86_400_000
const MS_PER_SECOND = 1000

// Excel days are always 24 hours, but Singapore had a 23.5-hour day on 31 Dec 1981.
const wallClockSerial = (dateTime: DateTime): number => {
  const wallClock = dateTime
    .setZone(SG_TIMEZONE)
    .setZone('UTC', { keepLocalTime: true })

  const epoch = DateTime.utc(1899, 12, 30)

  return wallClock.diff(epoch).as('milliseconds') / MS_PER_DAY
}

// IMPORTANT: on a day whose midnight Singapore skipped (16 Feb 1942), the parser reads every serial later than written.
export const toExcelSerial = (dateTime: DateTime): number | null => {
  const serial = wallClockSerial(dateTime)
  const readBack = parseExcelSerial(String(serial))
  const driftMs = Math.abs(readBack.toMillis() - dateTime.toMillis())

  return driftMs < MS_PER_SECOND ? serial : null
}

// Returns an invalid DateTime instead of throwing, so each caller picks its own error.
export const parseDate = (format: DateFormat, rawInput: string): DateTime => {
  // IMPORTANT: a variable can hold a number at run time, whatever its type says.
  // Users also cannot see stray spaces in the editor.
  const input = String(rawInput ?? '').trim()

  switch (format) {
    case 'formsgSubmissionTime': {
      return DateTime.fromISO(input, { zone: SG_TIMEZONE })
    }

    case 'formsgDateField': {
      return fromFormat(input, 'd MMM yyyy')
    }

    case 'now': {
      return DateTime.now().setZone(SG_TIMEZONE)
    }

    case 'excelFormattedDate': {
      return parseExcelSerial(input)
    }

    default: {
      return fromFormat(input, LENIENT_PATTERNS[format])
    }
  }
}

export const isInputOnlyFormat = (format: DateFormat): boolean =>
  format === 'now' || format === 'excelFormattedDate'

export const formatDate = (format: DateFormat, dateTime: DateTime): string => {
  switch (format) {
    case 'formsgSubmissionTime': {
      return dateTime.toISO()
    }

    case 'formsgDateField': {
      return toPlumberFormat(dateTime, 'dd LLL yyyy')
    }

    case 'now':
    case 'excelFormattedDate': {
      throw new Error(
        `${format} is an input-only format and cannot be output to`,
      )
    }

    default: {
      return toPlumberFormat(dateTime, format)
    }
  }
}
