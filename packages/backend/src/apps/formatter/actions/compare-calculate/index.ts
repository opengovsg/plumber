import type { IRawAction } from '@plumber/types'
import { ZodError } from 'zod'

import StepError, { GenericSolution } from '@/errors/step'
import { firstZodParseError } from '@/helpers/zod-utils'

import { fields, paramsSchema } from './fields'
import getDataOutMetadata from './get-data-out-metadata'
import {
  computeComparison,
  computeDifference,
  computeGap,
  parseOperand,
} from './logic'

const getParams = ($: Parameters<NonNullable<IRawAction['run']>>[0]) => {
  try {
    return paramsSchema.parse($.step.parameters)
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

const parseAmount = (raw: string | undefined): number => {
  const amount = Number(raw?.toString().trim())

  if (!Number.isFinite(amount) || amount <= 0) {
    throw new StepError({
      name: `'${raw}' is not a valid amount of time`,
      solution: 'Enter a positive number for the amount of time.',
      kind: 'config',
    })
  }

  return amount
}

const parseDate = (
  ...args: Parameters<typeof parseOperand>
): ReturnType<typeof parseOperand> => {
  try {
    return parseOperand(...args)
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error)
    throw new StepError({
      name: `Error processing dates: '${errorMessage}'`,
      solution:
        'Ensure that you have selected the correct format for each date.',
      kind: 'config',
    })
  }
}

const action: IRawAction = {
  name: 'Compare or calculate dates',
  key: 'compareCalculateDates',
  description:
    'Compare two dates, check the gap between them, or calculate the time between them',
  arguments: fields,

  getDataOutMetadata,

  async run($) {
    const params = getParams($)

    try {
      const firstDate = parseDate(params.firstDateFormat, params.firstDateValue)

      const secondDate = parseDate(
        params.secondDateFormat,
        params.secondDateValue,
      )

      switch (params.operation) {
        case 'compare': {
          if (!params.compareOperator) {
            throw new StepError({
              name: 'No comparison selected',
              solution: GenericSolution.ReconfigureInvalidField,
              kind: 'config',
            })
          }

          $.setActionItem({
            raw: computeComparison(
              firstDate,
              params.compareOperator,
              secondDate,
            ),
          })

          return
        }

        case 'gap': {
          // Only the first row is used (the field is a multirow-multicol, but
          // a time gap is a single threshold — see fields.ts).
          const period = params.gapPeriod?.[0]

          if (!params.gapOperator || !period?.gapUnit) {
            throw new StepError({
              name: 'Incomplete time-gap configuration',
              solution: GenericSolution.ReconfigureInvalidField,
              kind: 'config',
            })
          }

          const amount = parseAmount(period.gapAmount)
          $.setActionItem({
            raw: computeGap(
              firstDate,
              params.gapOperator,
              amount,
              period.gapUnit,
              secondDate,
            ),
          })

          return
        }

        case 'calculate': {
          if (!params.diffUnit) {
            throw new StepError({
              name: 'No unit selected',
              solution: GenericSolution.ReconfigureInvalidField,
              kind: 'config',
            })
          }

          $.setActionItem({
            raw: computeDifference(firstDate, secondDate, params.diffUnit),
          })

          return
        }
      }
    } catch (error) {
      if (error instanceof StepError) {
        throw error
      }

      throw new StepError({
        name: `Error processing dates: '${error instanceof Error ? error.message : String(error)}'`,
        solution:
          'There was an unexpected problem. Please contact [Plumber support](https://go.gov.sg/plumber-support) for assistance.',
        kind: 'internal',
      })
    }
  },
}

export default action
