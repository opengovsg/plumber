import type { IGlobalVariable, IRawAction } from '@plumber/types'
import { z } from 'zod'

import StepError from '@/errors/step'
import logger from '@/helpers/logger'

import { createSession } from '../auth/create-client'
import { columnNameSchema, tableNameSchema } from '../common/schema'

const insertRowSchema = z.object({
  tableName: tableNameSchema,
  rowData: z
    .array(
      z.object({
        columnName: columnNameSchema,
        columnValue: z.string(),
      }),
    )
    .min(1, { message: 'At least one column is required' }),
})

const createRowAction: IRawAction = {
  name: 'Create row',
  key: 'createDatabricksTableRow',
  description: 'Creates a new row in your databricks datable',
  arguments: [
    {
      label: 'Select Table',
      key: 'tableName',
      type: 'dropdown' as const,
      required: true,
      variables: false,
      showOptionValue: false,
      source: {
        type: 'query' as const,
        name: 'getDynamicData' as const,
        arguments: [
          {
            name: 'key',
            value: 'databricks-list-table-names',
          },
        ],
      },
      addNewOption: {
        id: 'databricks-createTable',
        type: 'modal',
        label: 'Create a new table',
      },
    },
    {
      label: 'New row data',
      key: 'rowData',
      type: 'multirow-multicol' as const,
      autofillable: true,
      required: true,
      hiddenIf: {
        fieldKey: 'tableName',
        op: 'is_empty',
      },
      subFields: [
        {
          placeholder: 'Select or type',
          key: 'columnName',
          type: 'dropdown' as const,
          required: true,
          variables: false,
          showOptionValue: false,
          addNewOption: {
            id: 'databricks-createTableColumn',
            type: 'inline',
            label: 'Create a new column',
          },
          source: {
            type: 'query' as const,
            name: 'getDynamicData' as const,
            arguments: [
              {
                name: 'key',
                value: 'databricks-list-table-columns',
              },
              {
                name: 'parameters.tableName',
                value: '{parameters.tableName}',
              },
            ],
          },
          customStyle: { flex: 3 },
        },
        {
          placeholder: 'Value',
          key: 'columnValue',
          type: 'string' as const,
          required: false,
          variables: true,
          customStyle: { flex: 5, minWidth: 0, maxWidth: '62.5%' },
        },
      ],
    },
  ],

  async run($: IGlobalVariable) {
    const parametersParseResult = insertRowSchema.safeParse($.step.parameters)

    if (parametersParseResult.success === false) {
      throw new StepError({
        name: 'Ensure your values are correct',
        solution: parametersParseResult.error.issues[0].message,
        kind: 'config',
      })
    }

    const { session, endSession } = await createSession($).catch((error) => {
      throw new StepError({
        name: 'Failed to create session',
        solution: error.message,
        kind: 'third-party',
      })
    })

    try {
      const { tableName, rowData } = parametersParseResult.data
      const columnNames = rowData.map((row) => row.columnName)
      const columnValues = rowData.map((row) => row.columnValue)

      const statement = `INSERT INTO \`${tableName}\` (${columnNames
        .map((col) => `\`${col}\``)
        .join(',')}) VALUES (${columnValues
        .map((_val, index) => `:val${index}`)
        .join(',')})`

      const namedParameters = {} as Record<string, string>

      for (let i = 0; i < columnValues.length; i++) {
        namedParameters[`val${i}`] = columnValues[i]
      }

      const operation = await session.executeStatement(statement, {
        namedParameters,
      })

      await operation.fetchAll()
      $.setActionItem({
        raw: {
          success: true,
        },
      })
    } catch (error) {
      logger.error({
        event: 'databricks-create-row',
        stepId: $.step?.id,
        flowId: $.flow?.id,
        executionId: $.execution?.id,
        testRun: $.execution?.testRun,
        error,
      })

      const errorMessage =
        error instanceof Error ? error.message : String(error)

      throw new StepError({
        name: 'Failed to create row',
        solution: errorMessage,
        kind: 'third-party',
      })
    } finally {
      await endSession()
    }
  },
}

export default createRowAction
