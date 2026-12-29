import {
  DATE_FORMATS,
  type DateFormat,
  formatDate,
  isInputOnlyFormat,
  parseDate,
  suggestDateFormat,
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

const isDateFormat = (format: string): format is DateFormat => {
  return (DATE_FORMATS as readonly string[]).includes(format)
}

export const parseSample = (input: string, format: string): DateTime | null => {
  // "now" ignores the sample, so it says nothing about the user's date.
  if (format === 'now' || !isDateFormat(format)) {
    return null
  }

  const result = parseDate(format, input)

  return result.isValid ? result : null
}

export const formatExample = (
  dateTime: DateTime,
  format: string,
): string | null => {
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

const prefixKey = (namePrefix: string | undefined, key: string): string =>
  [namePrefix, key].filter(Boolean).join('.')

const useTestValue = (
  preview: IFieldDropdownDateFormatPreview | undefined,
  namePrefix: string | undefined,
): string | undefined => {
  const { varInfoMap } = useContext(EditorContext)

  const value: unknown = useWatch({
    name: prefixKey(namePrefix, preview?.valueFieldKey ?? ''),
    disabled: !preview,
  })

  return useMemo(() => {
    if (!preview || typeof value !== 'string' || !value.trim()) {
      return undefined
    }

    const sample = resolveTestValue(value, varInfoMap)

    return hasUnresolvedVariable(sample) ? undefined : sample
  }, [preview, value, varInfoMap])
}

export const useDateSample = (
  preview: IFieldDropdownDateFormatPreview | undefined,
  namePrefix: string | undefined,
): DateSample => {
  const sample = useTestValue(preview, namePrefix)

  const format: unknown = useWatch({
    name: prefixKey(namePrefix, preview?.formatFieldKey ?? ''),
    disabled: !preview,
  })

  return useMemo((): DateSample => {
    if (sample === undefined) {
      return { status: 'empty' }
    }

    const dateTime =
      typeof format === 'string' ? parseSample(sample, format) : null

    return dateTime ? { status: 'ready', dateTime } : { status: 'unreadable' }
  }, [format, sample])
}

export const suggestedOption = (
  sample: string | undefined,
  options: readonly IFieldDropdownOption[],
  writesInPickedFormat = false,
): string | undefined => {
  if (sample === undefined) {
    return undefined
  }

  const format = suggestDateFormat(sample)

  if (format === undefined) {
    return undefined
  }

  // The step would fail, because it cannot write its result in an input-only format.
  if (writesInPickedFormat && isInputOnlyFormat(format)) {
    return undefined
  }

  return options.some((option) => option.value === format) ? format : undefined
}

export const useSuggestedDateFormat = (
  options: readonly IFieldDropdownOption[],
  preview: IFieldDropdownDateFormatPreview | undefined,
  namePrefix: string | undefined,
  fieldKey: string,
): string | undefined => {
  const isFormatField = preview?.formatFieldKey === fieldKey
  const sample = useTestValue(isFormatField ? preview : undefined, namePrefix)
  const outputRule = isFormatField ? preview?.writesInPickedFormatIf : undefined

  const ruleFieldValue: unknown = useWatch({
    name: prefixKey(namePrefix, outputRule?.fieldKey ?? ''),
    disabled: !outputRule,
  })

  const writesInPickedFormat =
    outputRule !== undefined && ruleFieldValue === outputRule.value

  return useMemo(
    () => suggestedOption(sample, options, writesInPickedFormat),
    [options, sample, writesInPickedFormat],
  )
}

const EXAMPLE_PREFIX = 'e.g. '

const stepExample = (sample: DateSample, format: string): string | null =>
  sample.status === 'ready' ? formatExample(sample.dateTime, format) : null

// Without the step's date, the closed field would show a fixed example that reads like this step's result.
export const exampleLabelPrefix = (
  sample: DateSample,
  selectedFormat: unknown,
): string | undefined => {
  if (
    typeof selectedFormat !== 'string' ||
    !isDateFormat(selectedFormat) ||
    selectedFormat === 'now'
  ) {
    return undefined
  }

  return stepExample(sample, selectedFormat) === null
    ? EXAMPLE_PREFIX
    : undefined
}

export interface DateFormatPreview {
  options: IFieldDropdownOption[]
  selectedLabelPrefix: string | undefined
}

export const useDateFormatPreview = (
  options: IFieldDropdownOption[],
  preview: IFieldDropdownDateFormatPreview | undefined,
  namePrefix: string | undefined,
  fieldName: string,
): DateFormatPreview => {
  const sample = useDateSample(preview, namePrefix)

  const selectedFormat: unknown = useWatch({
    name: [namePrefix, fieldName].filter(Boolean).join('.'),
    disabled: !preview,
  })

  return useMemo(() => {
    const previewed =
      sample.status === 'ready'
        ? options.map((option) => ({
            ...option,
            description:
              stepExample(sample, String(option.value)) ?? option.description,
          }))
        : options

    return {
      options: previewed,
      selectedLabelPrefix: preview
        ? exampleLabelPrefix(sample, selectedFormat)
        : undefined,
    }
  }, [options, preview, sample, selectedFormat])
}
