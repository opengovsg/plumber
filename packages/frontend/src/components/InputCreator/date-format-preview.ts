import type {
  IFieldDropdownDateFormatPreview,
  IFieldDropdownOption,
} from '@plumber/types'
import { DateTime } from 'luxon'
import { useContext, useMemo } from 'react'
import { useWatch } from 'react-hook-form'

import { EditorContext } from '@/contexts/Editor'

import { hasUnresolvedVariable, resolveTestValue } from './test-value'

const SG_TIMEZONE = 'Asia/Singapore'
const EXCEL_EPOCH = { year: 1899, month: 12, day: 30 }

// Mirrors the backend's lenient parse formats, which accept unpadded input.
const LENIENT_FORMATS: Record<string, string> = {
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

function fromFormat(input: string, format: string): DateTime {
  const opts = { zone: SG_TIMEZONE }
  const result = DateTime.fromFormat(input, format, {
    ...opts,
    locale: 'en-US',
  })
  return result.isValid
    ? result
    : DateTime.fromFormat(input, format, { ...opts, locale: 'en-SG' })
}

export function parseSample(input: string, format: string): DateTime | null {
  const trimmed = input.trim()
  let result: DateTime
  switch (format) {
    case 'now':
      return null
    case 'formsgSubmissionTime':
      result = DateTime.fromISO(trimmed, { zone: SG_TIMEZONE })
      break
    case 'formsgDateField':
      result = fromFormat(trimmed, 'd MMM yyyy')
      break
    case 'excelFormattedDate': {
      const serial = Number(trimmed)
      if (!trimmed || !Number.isFinite(serial) || serial <= 0) {
        return null
      }
      result = DateTime.fromObject(EXCEL_EPOCH, { zone: SG_TIMEZONE }).plus({
        days: serial,
      })
      break
    }
    default:
      result = fromFormat(trimmed, LENIENT_FORMATS[format] ?? format)
  }
  return result.isValid ? result : null
}

// Matches the backend's toPlumberFormat, which prints September as "Sep".
function toPlumberFormat(dateTime: DateTime, format: string): string {
  return dateTime
    .toFormat(format, { locale: 'en-SG' })
    .replace(/Sept(?!e)/, 'Sep')
}

export function formatExample(
  dateTime: DateTime,
  format: string,
): string | null {
  switch (format) {
    case 'now':
      return null
    case 'formsgSubmissionTime':
      return dateTime.toISO()
    case 'formsgDateField':
      return toPlumberFormat(dateTime, 'dd LLL yyyy')
    case 'excelFormattedDate': {
      const epoch = DateTime.fromObject(EXCEL_EPOCH, { zone: SG_TIMEZONE })
      const serial = Math.round(dateTime.diff(epoch, 'days').days * 1e5) / 1e5
      return `${serial} → ${toPlumberFormat(dateTime, 'dd LLL yyyy')}`
    }
    default:
      return toPlumberFormat(dateTime, format)
  }
}

export type DateSample =
  | { status: 'empty' }
  | { status: 'unreadable' }
  | { status: 'ready'; dateTime: DateTime }

/** Reads the step's sample date using the format the step says it is in. */
export function useDateSample(
  preview: IFieldDropdownDateFormatPreview | undefined,
  namePrefix: string | undefined,
): DateSample {
  const { varInfoMap } = useContext(EditorContext)
  const prefixed = (key: string) => [namePrefix, key].filter(Boolean).join('.')
  const [value, format] = useWatch({
    name: [
      prefixed(preview?.valueFieldKey ?? ''),
      prefixed(preview?.formatFieldKey ?? ''),
    ],
    disabled: !preview,
  }) as [unknown, unknown]

  return useMemo((): DateSample => {
    if (!preview || typeof value !== 'string' || !value.trim()) {
      return { status: 'empty' }
    }
    const sample = resolveTestValue(value, varInfoMap)
    if (hasUnresolvedVariable(sample)) {
      return { status: 'empty' }
    }
    const dateTime =
      typeof format === 'string' ? parseSample(sample, format) : null
    return dateTime ? { status: 'ready', dateTime } : { status: 'unreadable' }
  }, [format, preview, value, varInfoMap])
}

/** Rewrites each option's example with the step's own sample date. */
export function useDateFormatPreview(
  options: IFieldDropdownOption[],
  preview: IFieldDropdownDateFormatPreview | undefined,
  namePrefix: string | undefined,
): IFieldDropdownOption[] {
  const sample = useDateSample(preview, namePrefix)
  return useMemo(() => {
    if (sample.status !== 'ready') {
      return options
    }
    return options.map((option) => {
      return {
        ...option,
        description:
          formatExample(sample.dateTime, String(option.value)) ??
          option.description,
      }
    })
  }, [options, sample])
}
