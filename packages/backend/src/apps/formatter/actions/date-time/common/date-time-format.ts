import { DATE_FORMATS, formatDate, parseDate } from '@plumber/shared'
import type {
  IField,
  IFieldDropdownDateFormatPreview,
  IFieldDropdownOption,
} from '@plumber/types'
import type { DateTime } from 'luxon'
import z from 'zod'

import { SELECT_TRANSFORM_DROPDOWN_FIELD_KEY } from '../../../common/fixed-fields'
import { commonDateFormatOptions } from './date-format-options'

export { isInputOnlyFormat, SG_TIMEZONE } from '@plumber/shared'

const supportedFormats = z.enum(DATE_FORMATS)

//
// Field definitions and schema
//

// Exported so the schema can be reused by other actions (e.g. the
// compare / calculate action's two date operands).
export { supportedFormats }

export const DATE_FORMAT_PREVIEW = {
  valueFieldKey: 'valueToTransform',
  formatFieldKey: 'dateTimeFormat',
  // A literal, because importing the add/subtract transform here would create an import cycle.
  writesInPickedFormatIf: {
    fieldKey: SELECT_TRANSFORM_DROPDOWN_FIELD_KEY,
    value: 'addSubtractDateTime',
  },
} satisfies IFieldDropdownDateFormatPreview

export const fieldSchema = z.object({
  // NOTE: Likely we will support arbitrary input in the future and this can no
  // longer be an enum. If that happens we can use a type guard to simulate
  // enum-like functionality for formats we explicitly support.
  dateTimeFormat: supportedFormats,
})

// The full list of input format options. Exported so any field that lets a
// user declare the format of an incoming date (e.g. each operand of the
// compare / calculate action) can reuse the exact same list.
export const inputFormatOptions = [
  // FormSG formats come first because most pipes start from a form.
  {
    label: 'YYYY-MM-DDTHH:mm:ss (ISO 8601)',
    description: '2024-03-25T13:04:05.250+08:00',
    value: supportedFormats.enum.formsgSubmissionTime,
    badge: 'FormSG submission time',
  },
  {
    // FormSG shows dd/mm/yyyy in its UI but sends dd MMM yyyy over webhooks.
    label: 'DD MMM YYYY',
    description: '25 Mar 2024',
    value: supportedFormats.enum.formsgDateField,
    badge: 'FormSG date field',
  },
  // Exclude repeated option due to formsgDateField
  ...commonDateFormatOptions.filter((option) => option.value !== 'dd LLL yyyy'),
  {
    label: 'Excel date number',
    description: '45376 → 25 Mar 2024',
    value: supportedFormats.enum.excelFormattedDate,
  },
  {
    label: 'Now (current date / time)',
    description: 'Uses the current date and time in Singapore',
    value: supportedFormats.enum.now,
  },
] satisfies IFieldDropdownOption[]

type SupportedFormat = z.infer<typeof supportedFormats>

const FORMAT_FIELD_LABEL = 'What format is your date / time in?'

export function describeUnreadableValue(
  dateTimeFormat: SupportedFormat,
  valueToTransform: string,
): { name: string; solution: string } {
  if (!valueToTransform?.trim()) {
    return {
      name: 'There is no date / time to change',
      solution: 'Check that "Value to change" has a date / time in it.',
    }
  }

  const option = inputFormatOptions.find((o) => o.value === dateTimeFormat)
  const picked = option?.label ?? dateTimeFormat

  return {
    name: `${valueToTransform} is not in the format you picked (${picked})`,
    solution: `Pick the format that matches in "${FORMAT_FIELD_LABEL}".`,
  }
}

export const field = {
  label: FORMAT_FIELD_LABEL,
  key: fieldSchema.keyof().enum.dateTimeFormat,
  type: 'dropdown' as const,
  required: true,
  variables: false,
  showOptionValue: false,
  leadWithDescription: true,
  dateFormatPreview: DATE_FORMAT_PREVIEW,
  placeholder: 'Select a format',
  // "Now" is excluded here: it's a date *source*, not a format, and in this
  // action the value field can't be hidden when it's picked (single-condition
  // `hiddenIf`), so it would read confusingly. It stays available in the
  // compare/calculate action, where the value field does hide.
  options: inputFormatOptions.filter(
    (option) => option.value !== supportedFormats.enum.now,
  ),
} satisfies IField

//
// Parsing and conversion functions
//

export const parseDateTime = (
  dateTimeFormat: z.infer<typeof fieldSchema>['dateTimeFormat'],
  valueToTransform: string,
): DateTime => {
  const result = parseDate(dateTimeFormat, valueToTransform)

  if (!result.isValid) {
    // Compare dates shows this message to the user.
    const label =
      inputFormatOptions.find((option) => option.value === dateTimeFormat)
        ?.label ?? dateTimeFormat

    throw new Error(`'${valueToTransform}' is not a valid ${label}`)
  }

  return result
}

export const dateTimeToString = (
  dateTimeFormat: z.infer<typeof fieldSchema>['dateTimeFormat'],
  dateTime: DateTime,
): string => {
  // Sanity check - users should never see this.
  if (!dateTime.isValid) {
    throw new Error('Stringifying invalid DateTime')
  }

  return formatDate(dateTimeFormat, dateTime)
}
