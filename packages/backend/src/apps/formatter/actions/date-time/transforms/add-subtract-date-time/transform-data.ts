import type { IGlobalVariable } from '@plumber/types'
import type { DateTime, DurationLikeObject } from 'luxon'
import type z from 'zod'
import { ZodError } from 'zod'

import StepError, { GenericSolution } from '@/errors/step'
import { firstZodParseError } from '@/helpers/zod-utils'

import type { TransformSpec } from '../../../../common/transform-spec'
import {
  dateTimeToString,
  describeUnreadableValue,
  fieldSchema as dateTimeFormatSchema,
  inputFormatOptions,
  isInputOnlyFormat,
  parseDateTime,
} from '../../common/date-time-format'
import { fieldSchema } from './fields'

// NOTE: We always use calendar math
// https://moment.github.io/luxon/#/math?id=calendar-math-vs-time-math
const performDateMath = (
  value: DateTime,
  ops: z.infer<typeof fieldSchema>['ops'],
): DateTime => {
  let result = value

  // We always perform operations one-by-one, in user-specified order.
  // This is to avoid scenarios like
  // https://moment.github.io/luxon/#/math?id=math-with-multiple-units.
  for (const op of ops) {
    // op.timeUnit is designed to have same name as luxon's Duration keys.
    const duration = {
      [op.timeUnit]: op.timeAmount,
    } satisfies DurationLikeObject

    switch (op.opType) {
      case 'add': {
        result = result.plus(duration)
        break
      }

      case 'subtract': {
        result = result.minus(duration)
        break
      }
    }
  }

  return result
}

// Helper function to provide a nice StepError
const getParams = ($: IGlobalVariable) /* inferred return type */ => {
  try {
    const { dateTimeFormat } = dateTimeFormatSchema.parse($.step.parameters)
    const { ops } = fieldSchema.parse($.step.parameters)

    return { dateTimeFormat, ops }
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
  dateTimeFormat: z.infer<typeof dateTimeFormatSchema>['dateTimeFormat'],
  valueToTransform: string,
): DateTime => {
  if (isInputOnlyFormat(dateTimeFormat)) {
    const option = inputFormatOptions.find((o) => o.value === dateTimeFormat)
    throw new StepError({
      name: `Add/subtract time cannot write its result as ${
        option?.label ?? dateTimeFormat
      }`,
      solution:
        'Add a Formatter step before this one that changes the value to another format.',
      kind: 'config',
    })
  }

  try {
    return parseDateTime(dateTimeFormat, valueToTransform)
  } catch {
    throw new StepError({
      ...describeUnreadableValue(dateTimeFormat, valueToTransform),
      kind: 'config',
    })
  }
}

export const transformData: TransformSpec['transformData'] = async (
  $,
  valueToTransform,
) => {
  try {
    const { dateTimeFormat, ops } = getParams($)
    const valueAsDateTime = parseValue(dateTimeFormat, valueToTransform)
    const result = performDateMath(valueAsDateTime, ops)

    // Luxon returns an invalid date when a user's amount goes past its range.
    if (!result.isValid) {
      throw new StepError({
        name: 'The amount of time is out of range',
        solution: 'Enter a smaller amount of time.',
        kind: 'config',
      })
    }

    $.setActionItem({
      raw: {
        result: dateTimeToString(dateTimeFormat, result),
      },
    })
  } catch (error) {
    if (error instanceof StepError) {
      throw error
    }

    const errorMessage = error instanceof Error ? error.message : String(error)
    throw new StepError({
      name: `Error processing dates: '${errorMessage}'`,
      solution:
        'There was an unexpected problem. Please contact [Plumber support](https://go.gov.sg/plumber-support) for assistance.',
      kind: 'internal',
    })
  }
}
