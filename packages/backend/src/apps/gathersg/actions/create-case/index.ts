import type { IRawAction } from '@plumber/types'
import { ZodError } from 'zod'
import { fromZodError } from 'zod-validation-error'

import HttpError from '@/errors/http'
import StepError, { GenericSolution } from '@/errors/step'
import logger from '@/helpers/logger'
import { ensureZodEnumValue } from '@/helpers/zod-utils'

import {
  fieldTypeEnum,
  UNEXPECTED_RESPONSE_SOLUTION,
} from '../../common/constants'
import { fetchCaseFields } from '../../common/fetch-case-fields'
import throwGatherSGStepError from '../../common/throw-errors'
import getDataOutMetadata from './get-data-out-metadata'
import { requestSchema, responseSchema } from './schema'

const action: IRawAction = {
  name: 'Create case',
  key: 'createCase',
  description: 'Create a case',
  preserveArrayVariables: true,
  arguments: [
    {
      label: 'Case type',
      key: 'caseType',
      type: 'dropdown' as const,
      description: 'Select the type of the case you want to create',
      required: true,
      variables: false,
      showOptionValue: false,
      source: {
        type: 'query' as const,
        name: 'getDynamicData' as const,
        arguments: [
          {
            name: 'key',
            value: 'getCaseTypes',
          },
        ],
      },
    },
    {
      label: 'Case status',
      key: 'caseStatus',
      type: 'dropdown' as const,
      description: 'Select the status you want to update the case to.',
      required: false,
      variables: true,
      showOptionValue: false,
      hiddenIf: {
        fieldKey: 'caseType',
        op: 'is_empty',
      },
      source: {
        type: 'query' as const,
        name: 'getDynamicData' as const,
        arguments: [{ name: 'key', value: 'getCaseStatuses' }],
      },
    },
    {
      label: 'Case fields',
      key: 'caseFields',
      type: 'multirow-multicol' as const,
      autofillable: true,
      required: true,
      description:
        'Specify values for each field you want to update in your case. Note that fields that require an array of objects as a value are not supported yet. Checkbox fields only accept FormSG checkbox variables. Dropdown values are sent to GatherSG as string arrays. Radio Button values are sent as strings.',
      hiddenIf: {
        fieldKey: 'caseType',
        op: 'is_empty',
      },
      subFields: [
        {
          placeholder: 'Field',
          key: 'field',
          type: 'dropdown' as const,
          showOptionValue: false,
          required: true,
          variables: false,
          allowArbitrary: true,
          source: {
            type: 'query' as const,
            name: 'getDynamicData' as const,
            arguments: [
              {
                name: 'key',
                value: 'getCaseFields',
              },
              {
                name: 'parameters.caseType',
                value: '{parameters.caseType}',
              },
            ],
          },
          customStyle: { flex: 2 },
        },
        {
          placeholder: 'Field type',
          key: 'fieldType',
          type: 'dropdown' as const,
          showOptionValue: false,
          required: true,
          value: 'string',
          variables: false,
          options: [
            {
              label: 'Text',
              value: ensureZodEnumValue(fieldTypeEnum, 'string'),
            },
            {
              label: 'Number',
              value: ensureZodEnumValue(fieldTypeEnum, 'number'),
            },
            {
              label: 'Email',
              value: ensureZodEnumValue(fieldTypeEnum, 'email'),
            },
            {
              label: 'Dropdown',
              value: ensureZodEnumValue(fieldTypeEnum, 'dropdown'),
            },
            {
              label: 'Checkbox',
              value: ensureZodEnumValue(fieldTypeEnum, 'checkbox'),
            },
            {
              label: 'Radio Button',
              value: ensureZodEnumValue(fieldTypeEnum, 'radio'),
            },
            {
              label: 'Null',
              value: ensureZodEnumValue(fieldTypeEnum, 'null'),
            },
          ],
          customStyle: { flex: 1, maxWidth: 160 },
        },
        {
          placeholder: 'Value',
          key: 'value',
          type: 'string' as const,
          required: true,
          variables: true,
          hiddenIf: {
            fieldKey: 'fieldType',
            op: 'in',
            fieldValues: ['null', 'checkbox'],
          },
          customStyle: { flex: 3, minWidth: 0, maxWidth: '60%' },
        },
        {
          placeholder: 'Select a FormSG checkbox',
          key: 'value',
          type: 'string' as const,
          required: true,
          variables: true,
          variableTypes: ['array'],
          singleVariableSelection: true,
          noVariablesMessage:
            ' No variables available - include a checkbox field in your FormSG.',
          hiddenIf: {
            fieldKey: 'fieldType',
            op: 'not_equals',
            fieldValue: 'checkbox',
          },
          customStyle: { flex: 3, minWidth: 0, maxWidth: '60%' },
        },
      ],
    },
  ],

  getDataOutMetadata,

  preprocessVariable(parameterKey: string, variableValue: unknown) {
    // Keep FormSG checkbox arrays intact for Checkbox field values.
    if (parameterKey === 'value' && Array.isArray(variableValue)) {
      return variableValue
    }

    if (Array.isArray(variableValue)) {
      return variableValue.join(', ')
    }

    return variableValue
  },

  async run($) {
    try {
      const parameters = requestSchema.parse($.step.parameters)
      const { caseType: caseTypeUuid, status, fields } = parameters

      // get the case type name from the case type uuid
      const { caseTypeName } = await fetchCaseFields({ $, caseTypeUuid })

      const payload = {
        ...(status && { status }),
        fields,
        type: caseTypeName,
      }

      const rawResponse = await $.http.post('/cases', payload)
      const response = responseSchema.safeParse(rawResponse.data)

      if (!response.success) {
        const firstError = fromZodError(response.error).details[0]
        // internal: only an Ownself Gather API change breaks this, and Plumber owns keeping up with it.
        throw new StepError({
          name: `${String(firstError.path[0])}: ${firstError.message}`,
          solution: UNEXPECTED_RESPONSE_SOLUTION,
          kind: 'internal',
        })
      }

      const { data } = response.data

      $.setActionItem({
        raw: {
          data,
        },
      })
    } catch (error) {
      logger.error('Failed to create case on GatherSG', {
        event: 'gathersg-create-case-failed',
        errorName: error instanceof Error ? error.name : typeof error,
        errorMessage: error instanceof Error ? error.message : String(error),
        flowId: $.flow?.id,
        stepId: $.step.id,
      })

      if (error instanceof ZodError) {
        const firstError = fromZodError(error).details[0]
        throw new StepError({
          name: `${String(firstError.path[0])}: ${firstError.message}`,
          solution: GenericSolution.ReconfigureInvalidField,
          kind: 'config',
        })
      }

      if (error instanceof StepError) {
        throw error
      }

      if (error instanceof HttpError) {
        throwGatherSGStepError(error)
      }

      const errorMessage =
        error instanceof Error ? error.message : String(error)

      throw new StepError({
        name: `An error occurred: '${errorMessage}'`,
        solution: 'Please check that you have configured your step correctly',
        kind: 'internal',
      })
    }
  },
}

export default action
