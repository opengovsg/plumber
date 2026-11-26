import type { IGlobalVariable } from '@plumber/types'
import type { DateTime } from 'luxon'
import { ZodError } from 'zod'

import StepError, { GenericSolution } from '@/errors/step'
import { firstZodParseError } from '@/helpers/zod-utils'

import type { TransformSpec } from '../../../../common/transform-spec'
import {
  fieldSchema as dateTimeFormatSchema,
  parseDateTime,
} from '../../common/date-time-format'
import { field, fieldSchema } from './fields'

// Helper function to provide a nice StepError
const getParams = ($: IGlobalVariable) /* inferred return type */ => {
  try {
    const { dateTimeFormat } = dateTimeFormatSchema.parse($.step.parameters)

    const { formatDateTimeToFormat: formatString } = fieldSchema.parse(
      $.step.parameters,
    )

    return { dateTimeFormat, formatString }
  } catch (error) {
    if (!(error instanceof ZodError)) {
      throw error
    }

    throw new StepError({
      name: `Configuration problem: '${firstZodParseError(error)}'`,
      solution: GenericSolution.ReconfigureInvalidField,
      kind: 'config',
    })
  }
}

const parseValue = (
  dateTimeFormat: Parameters<typeof parseDateTime>[0],
  valueToTransform: string,
): DateTime => {
  try {
    return parseDateTime(dateTimeFormat, valueToTransform)
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error)
    throw new StepError({
      name: `Error with the original value: '${errorMessage}'`,
      solution:
        'Ensure that you have selected the correct date format for your original value.',
      kind: 'config',
    })
  }
}

export const spec = {
  id: 'formatDateTime',

  dropdownConfig: {
    label: 'Change the format',
    description: 'Change a date or time to a new format style',
  },

  fields: [field],

  transformData: async ($, valueToTransform) => {
    try {
      const { dateTimeFormat, formatString } = getParams($)
      const dateTime = parseValue(dateTimeFormat, valueToTransform)

      $.setActionItem({
        raw: {
          result: dateTime.toPlumberFormat(formatString),
        },
      })
    } catch (error) {
      if (error instanceof StepError) {
        throw error
      }

      const errorMessage =
        error instanceof Error ? error.message : String(error)

      throw new StepError({
        name: `Error with the original value: '${errorMessage}'`,
        solution:
          'There was an unexpected problem. Please contact [Plumber support](https://go.gov.sg/plumber-support) for assistance.',
        kind: 'internal',
      })
    }
  },
} satisfies TransformSpec
