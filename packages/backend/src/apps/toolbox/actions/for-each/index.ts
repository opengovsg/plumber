import type { IRawAction } from '@plumber/types'
import type { ZodError } from 'zod'

import type {
  MultipleRowObject,
  ProcessedItems,
} from '@/apps/toolbox/common/get-for-each-variables'
import {
  isCheckboxItems,
  processItems,
} from '@/apps/toolbox/common/get-for-each-variables'
import { BadUserInputError } from '@/errors/graphql-errors'
import StepError from '@/errors/step'
import logger from '@/helpers/logger'
import type Step from '@/models/step'

import {
  FOR_EACH_INPUT_SOURCE,
  FOR_EACH_ITERATION_KEY,
  FOR_EACH_MAX_COLUMNS,
  FOR_EACH_TABLE_SOURCES,
} from '../../common/constants'
import getDataOutMetadata from './get-data-out-metadata'
import { inputSchema, parameterSchema, TOO_MANY_COLUMNS_ISSUE } from './schema'

const action: IRawAction = {
  name: 'Repeat for each item',
  key: 'forEach',
  description: 'Run the same steps for each row or person in a list',
  groupsLaterSteps: true,
  linkToGuide:
    'https://guide.plumber.gov.sg/user-guides/actions/for-each-item-coming-soon',
  arguments: [
    {
      label: 'Choose items',
      description:
        'Items you can choose from: Find multiple rows, Find multiple table rows, or checkboxes/table from your form.',
      key: 'items',
      type: 'string' as const,
      required: true,
      variables: true,
      variableTypes: ['array', 'table'],
      singleVariableSelection: true,
      noVariablesMessage:
        ' No variables available - add/check one of the following steps above: Find multiple rows, Find multiple table rows, or include a checkbox/table field in your FormSG.',
    },
  ],

  getDataOutMetadata,
  validateStepParameters: (parameters: Step['parameters']) => {
    const parsedParameters = parameterSchema.safeParse(parameters)

    if (parsedParameters.success === false) {
      throw new BadUserInputError(
        (parsedParameters.error as ZodError).issues[0].message,
      )
    }
  },

  async run($) {
    const { testRun } = $.execution
    const { items: rawItems } = $.step.parameters
    const parsedResult = inputSchema.safeParse({ data: rawItems, testRun })

    if (parsedResult.success === false) {
      const hasTooManyColumns = parsedResult.error.issues.some(
        (issue) =>
          issue.code === 'custom' &&
          issue.params?.reason === TOO_MANY_COLUMNS_ISSUE,
      )

      if (hasTooManyColumns) {
        throw new StepError({
          name: `Your table has more than ${FOR_EACH_MAX_COLUMNS} columns`,
          solution: `Reduce the number of columns in your table to ${FOR_EACH_MAX_COLUMNS} or fewer.`,
          kind: 'config',
        })
      }

      throw new StepError({
        name: 'Invalid input list',
        solution: 'Select a valid input list',
        kind: 'config',
      })
    }

    try {
      const { items, inputSource, iterations } = parsedResult.data

      const output: {
        iteration: string
        iterations: number
        items: string[] | ProcessedItems
        inputSource: string
        item?: string
      } = {
        iteration: FOR_EACH_ITERATION_KEY,
        iterations: 0,
        items: [],
        inputSource: '',
      }

      if (
        inputSource === FOR_EACH_INPUT_SOURCE.STRING_ARRAY &&
        Array.isArray(items) &&
        isCheckboxItems(items)
      ) {
        output.iterations = items.length
        output.items = items
        output.inputSource = FOR_EACH_INPUT_SOURCE.STRING_ARRAY
        // NOTE: this is specifically for checkboxes
        // table data is handled differently in processItems
        output['item'] = `items.${FOR_EACH_ITERATION_KEY}`
      } else if (FOR_EACH_TABLE_SOURCES.includes(inputSource)) {
        const processedItems = processItems(items as MultipleRowObject)
        output.iterations = iterations
        output.items = processedItems
        output.inputSource = inputSource
      }

      $.setActionItem({ raw: output })

      if (output?.iterations === 0) {
        return {
          nextStep: {
            command: 'stop-execution',
            stepId: $.step.id,
          },
        }
      }

      return {
        nextStep: {
          command: 'start-for-each',
          stepId: $.step.id,
        },
      }
    } catch (error) {
      logger.error('For each failed to process a parsed input list', {
        event: 'for-each-process-input-failed',
        errorName: error instanceof Error ? error.name : typeof error,
        errorMessage: error instanceof Error ? error.message : String(error),
        flowId: $.flow?.id,
        stepId: $.step?.id,
        executionId: $.execution?.id,
      })
      // The input already passed validation, so a failure here is a Plumber bug.
      throw new StepError({
        name: 'Invalid input list',
        solution: 'Select a valid input list',
        kind: 'internal',
      })
    }
  },
}

export default action
