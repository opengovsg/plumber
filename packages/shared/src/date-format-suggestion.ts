import { parseDate } from './date-formats'
import type { DateFormat } from './date-formats'

// Matches 4/04 and 04/4 too, because they name the same day and month.
const SAME_DAY_AND_MONTH = String.raw`0?([1-9])/0?\1|(1[0-2])/\2`

// The day part is 13 to 31, so it cannot be a month.
const DAY_FIRST = String.raw`(?:1[3-9]|2\d|3[01])/\d{1,2}`

const slashDate = (year: string): RegExp =>
  new RegExp(`^(?:${DAY_FIRST}|${SAME_DAY_AND_MONTH})/${year}$`, 'u')

// Longer patterns come first so a date and time is not read as a date.
// A slash date like 04/05/2026 matches no rule, because 4 May and 5 April are both valid.
const SUGGESTION_RULES: readonly { pattern: RegExp; format: DateFormat }[] = [
  {
    pattern: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/u,
    format: 'formsgSubmissionTime',
  },
  {
    pattern: /^\d{1,2} (?:[a-z]{3}|sept) \d{4} \d{1,2}:\d{2}:\d{2} [ap]m$/iu,
    format: 'dd LLL yyyy hh:mm:ss a',
  },
  {
    pattern: /^\d{1,2} (?:[a-z]{3}|sept) \d{4} \d{1,2}:\d{2} [ap]m$/iu,
    format: 'dd LLL yyyy hh:mm a',
  },
  {
    pattern: /^\d{1,2} (?:[a-z]{3}|sept) \d{4}$/iu,
    format: 'formsgDateField',
  },
  { pattern: /^\d{1,2} [a-z]{4,} \d{4}$/iu, format: 'dd LLLL yyyy' },
  { pattern: slashDate(String.raw`\d{4}`), format: 'dd/LL/yyyy' },
  { pattern: slashDate(String.raw`\d{2}`), format: 'dd/LL/yy' },
  { pattern: /^\d{4}\/\d{1,2}\/\d{1,2}$/u, format: 'yyyy/LL/dd' },
  { pattern: /^\d{4}-\d{1,2}-\d{1,2}$/u, format: 'yyyy-LL-dd' },
  { pattern: /^\d{1,2}:\d{2}:\d{2} [ap]m$/iu, format: 'hh:mm:ss a' },
  { pattern: /^\d{1,2}:\d{2} [ap]m$/iu, format: 'hh:mm a' },
  { pattern: /^\d{1,2}:\d{2}$/u, format: 'HH:mm' },
  // Excel exports a time-only cell as a fraction such as 0.5. A bare year must not read as a serial.
  {
    pattern: /^(?:\d{5}(?:\.\d+)?|0?\.\d+)$/u,
    format: 'excelFormattedDate',
  },
]

export const suggestDateFormat = (value: string): DateFormat | undefined => {
  const trimmed = value.trim()
  const rule = SUGGESTION_RULES.find(({ pattern }) => pattern.test(trimmed))

  // A value can fit a pattern without being a real date, such as 31/02/2026.
  if (!rule || !parseDate(rule.format, trimmed).isValid) {
    return undefined
  }

  return rule.format
}
