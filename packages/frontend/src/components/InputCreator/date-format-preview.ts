import {
  DATE_FORMATS,
  type DateFormat,
  formatDate,
  parseDate,
  toExcelSerial,
  toPlumberFormat,
} from '@plumber/shared'
import type {
  IFieldDropdownDateFormatPreview,
  IFieldDropdownOption,
} from '@plumber/types'
import type { DateTime } from 'luxon'
import { useContext, useMemo } from 'react'
import { useWatch } from 'react-hook-form'

import { EditorContext } from '@/contexts/Editor'

import { hasUnresolvedVariable, resolveTestValue } from './test-value'

function isDateFormat(format: string): format is DateFormat {
  return (DATE_FORMATS as readonly string[]).includes(format)
}

export function parseSample(input: string, format: string): DateTime | null {
  // "now" ignores the sample, so it says nothing about the user's date.
  if (format === 'now' || !isDateFormat(format)) {
    return null
  }
  const result = parseDate(format, input)
  return result.isValid ? result : null
}

export function formatExample(
  dateTime: DateTime,
  format: string,
): string | null {
  if (!isDateFormat(format)) {
    return null
  }
  switch (format) {
    case 'now':
      return null
    case 'excelFormattedDate': {
      const exact = toExcelSerial(dateTime)
      if (exact === null) {
        return null
      }
      // Rounding up would carry a time just before midnight into the next day.
      const serial = Math.min(
        Math.round(exact * 1e5) / 1e5,
        Math.floor(exact) + 0.99999,
      )
      // The formatter rejects these serials, so the example would promise a date it cannot read.
      if (serial <= 0) {
        return null
      }
      return `${serial} → ${toPlumberFormat(dateTime, 'dd LLL yyyy')}`
    }
    default:
      return formatDate(format, dateTime)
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
