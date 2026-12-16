import { DateTime, type LocaleOptions } from 'luxon'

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
  // Ignores the value and uses the current Singapore time.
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

/** Like `toFormat`, but prints September as "Sep", which en-SG prints as "Sept". */
export function toPlumberFormat(
  dateTime: DateTime,
  format: string,
  opts?: LocaleOptions,
): string {
  return dateTime
    .toFormat(format, { locale: 'en-SG', ...opts })
    .replace(/Sept(?!e)/, 'Sep')
}

// en-US accepts only "Sep" and en-SG accepts only "Sept", so users may type either.
function fromFormat(input: string, pattern: string): DateTime {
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
function excelEpoch(): DateTime {
  return DateTime.fromObject(
    { year: 1899, month: 12, day: 30 },
    { zone: SG_TIMEZONE },
  )
}

function parseExcelSerial(input: string): DateTime {
  const serial = Number(String(input ?? '').trim())
  // Serial 0 is Excel's "1900-01-00", which is not a real date.
  if (!Number.isFinite(serial) || serial <= 0) {
    return DateTime.invalid('Invalid Excel formatted date')
  }
  // The fraction is the time of day, so adding days covers both.
  return excelEpoch().plus({ days: serial })
}

/** The Excel serial number for a date, with time as the fraction. */
export function toExcelSerial(dateTime: DateTime): number {
  return dateTime.diff(excelEpoch(), 'days').days
}

/** Reads `input` in `format`. Returns an invalid DateTime when it does not match. */
export function parseDate(format: DateFormat, input: string): DateTime {
  switch (format) {
    case 'formsgSubmissionTime':
      return DateTime.fromISO(input, { zone: SG_TIMEZONE })
    case 'formsgDateField':
      return fromFormat(input, 'd MMM yyyy')
    case 'now':
      return DateTime.now().setZone(SG_TIMEZONE)
    case 'excelFormattedDate':
      return parseExcelSerial(input)
    default:
      return fromFormat(input, LENIENT_PATTERNS[format])
  }
}

/** True for formats Plumber can read but never write. */
export function isInputOnlyFormat(format: DateFormat): boolean {
  return format === 'now' || format === 'excelFormattedDate'
}

/** Writes `dateTime` in `format`. Throws for an input-only format. */
export function formatDate(format: DateFormat, dateTime: DateTime): string {
  switch (format) {
    case 'formsgSubmissionTime':
      return dateTime.toISO()
    case 'formsgDateField':
      return toPlumberFormat(dateTime, 'dd LLL yyyy')
    case 'now':
    case 'excelFormattedDate':
      throw new Error(
        `${format} is an input-only format and cannot be output to`,
      )
    default:
      return toPlumberFormat(dateTime, format)
  }
}
