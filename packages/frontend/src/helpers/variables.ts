import type {
  IApp,
  IDataOutMetadata,
  IDataOutMetadatum,
  IExecutionStep,
  TDataOutMetadatumType,
} from '@plumber/types'
import { get } from 'lodash'

import type { RawColumn, RawRow } from '@/components/VariablesList/utils'
import getStepName from '@/helpers/getStepName'

// these are the variable types to display on the frontend (make visible)
export const VISIBLE_VARIABLE_TYPES: TDataOutMetadatumType[] = [
  'text',
  'array',
  'tile_row_id',
  'approval',
  'ai_response',
  'html',
  'email',
]

export interface StepWithVariables {
  id: string
  /** Includes the step number. Used as a key, so do not display it. */
  name: string
  /** Step name without the number, for display. */
  displayName?: string
  iconUrl?: string
  output: Variable[]
  addNew?: boolean
}

export interface Variable extends IDataOutMetadatum {
  /**
   * CAVEAT: not _just_ a name; it contains the lodash.get path for dataOut. Do
   * not clobber unless you know what you're doing!
   */
  name: string
  value: unknown
  // NOTE: used in some variables as unique key
  id?: string
}

/**
 * Extended variable interface for table type with additional metadata
 * Used for context-aware insertion (for-each vs email body)
 *
 * Note: stepId and path can be derived from variable.name (format: step.{stepId}.{path})
 */
export interface TableVariable extends Variable {
  type: 'table'
  columns: { id: string; name: string }[]
  sampleRows: Record<string, unknown>[]
  totalRowCount: number
}

const sortVariables = (variables: Variable[]): void => {
  variables.sort((a, b) => {
    // Put vars with null order last, but preserve ordering (via `sort`'s
    // stability) if both are null.
    if (a.order == null && b.order == null) {
      return 0
    }

    if (a.order == null) {
      return 1
    }

    if (b.order == null) {
      return -1
    }

    return a.order - b.order
  })
}

const joinBy = (delimiter = '.', ...args: (string | undefined)[]) =>
  args.filter(Boolean).join(delimiter)

/**
 * converts dataOut from an execution step to an array of variables
 * metadata is included to check for type: array to not flatmap (for-each feature)
 */
const process = (
  stepId: string,
  data: unknown,
  metadata: IDataOutMetadata,
  parentKey?: string,
): Variable[] => {
  const {
    label = null,
    isHidden = false,
    type = null,
    order = null,
    displayedValue = null,
    isCollapsedByDefault = false,
    isHiddenFromList = false,
    isFixed = false,
    value: metadataValue = null,
  } = metadata

  if (isHidden) {
    return []
  }

  // Special handling for FormSG tables: data is a string but metadata.value has the parsed object
  // We need to use the table object for generating table_display variables
  if (type === 'table' && typeof data === 'string' && metadataValue) {
    data = metadataValue
  }

  if (typeof data !== 'object' || data == null) {
    return [
      {
        name: `step.${stepId}.${parentKey}`, // Don't mess with this because of lodash get!!!
        value: data,
        label: label ?? parentKey, // defaults to showing lodash path if a label doesn't exist (no metadata)
        displayedValue,
        type,
        order,
        isCollapsedByDefault,
        isHiddenFromList, // only applies to text type for now
        isFixed,
      },
    ]
  }

  /**
   * Handle array values here
   */
  if (Array.isArray(data)) {
    /**
     * ONLY for formSG checkbox now: it should not flatmap [answerArray, [option 1, option 2, ...]]
     * search for type: 'array' in metadata field to not flatmap
     * but it should return to the frontend as a comma-separated value response
     */
    return type === 'array'
      ? [
          {
            name: `step.${stepId}.${parentKey}`, // Don't mess with this because of lodash get!!!
            value:
              typeof data[0] === 'object'
                ? JSON.stringify(data) // special handling for m365 multi row
                : data.join(', '),
            label: label ?? parentKey,
            displayedValue,
            type,
            order,
            isCollapsedByDefault,
          },
        ]
      : data.flatMap((item, index) => {
          const nextKey = joinBy('.', parentKey, index.toString())

          // shrinks the metadata based on the index of the array
          const nextMetadata = get(
            metadata,
            index.toString(),
            {},
          ) as IDataOutMetadatum

          return process(stepId, item, nextMetadata, nextKey)
        })
  }

  // special handling for multiple row objects from Tiles and M365 Excel
  // we do not do not join like strings as it contains objects and do not flatmap the data as we want to use it as a whole
  if (type === 'table') {
    const { columns, rows } = data as { columns: RawColumn[]; rows: RawRow[] }

    // Extract sample rows for preview in TableVariablePill (3 rows to allow 2.5 visible)
    const sampleRows = (rows || []).slice(0, 3).map((row: RawRow) => row.data)

    // Single table variable with all metadata needed for context-aware insertion
    // - In for-each fields: inserts as raw variable {{step.uuid.data}}
    // - In email body fields (supportTableDisplay): inserts with hex modifier and renders as TableVariablePill
    const tableVar: TableVariable = {
      name: `step.${stepId}.${parentKey}`, // Don't mess with this because of lodash get!!!
      value: JSON.stringify(data),
      label: label ?? parentKey,
      displayedValue,
      type: 'table',
      order,
      columns: columns.map((c: RawColumn) => ({ id: c.id, name: c.name })),
      sampleRows,
      totalRowCount: rows?.length || 0,
    }

    const outputVars: Variable[] = [tableVar]

    /**
     * CAVEAT: we intentionally set the columns to be hidden in the variables list
     * so that we don't display them,
     * but we keep them in the dataOut to compare parameters against the last test execution
     *
     * NOTE: we dynamically obtain the values for each column since we are not
     * storing the values in the dataOut.
     */
    const columnVariables = columns.map((column: RawColumn) => {
      const rowValues: (string | number | null)[] = []
      rows.forEach((row: RawRow) => {
        /**
         * NOTE: do not push empty values as we do not want to cause any errors
         * that may arise from having empty values.
         */
        if (row.data[column.id]) {
          rowValues.push(row.data[column.id])
        }
      })

      return {
        ...column,
        name: `step.${stepId}.${column.value}`,
        label: column.name,
        displayedValue: rowValues.join(', '),
        value: rowValues.join(', '),
        type: 'text' as const,
        isHidden: true,
      }
    })

    return [...outputVars, ...columnVariables]
  }

  /**
   * handle objects here
   */
  return Object.entries(data).flatMap(([name, value]) => {
    // lodash get does its work by specifying the 'name' path e.g. fields.fieldId.question
    const nextKey = joinBy('.', parentKey, name)
    const nextMetadata = get(metadata, name, {}) as IDataOutMetadatum

    // recursively process the object value further
    return process(stepId, value, nextMetadata, nextKey)
  })
}

export const extractVariables = (
  executionSteps: IExecutionStep[],
  // this only needs to be passed in if you need the step order to be displayed (e.g. in the suggestions popper)
  stepIdToOrder: Record<string, number> = {},
  allApps?: IApp[],
): StepWithVariables[] => {
  if (!executionSteps) {
    return []
  }

  return (
    executionSteps
      .filter((executionStep: IExecutionStep) => {
        const hasDataOut = Object.keys(executionStep.dataOut ?? {}).length

        return hasDataOut
      })
      // sort by step position since the order of steps by createdAt is no longer preserved in single-step testing
      .sort((a, b) => a.step.position - b.step.position)
      .map((executionStep: IExecutionStep, index: number) => {
        const metadata = executionStep.dataOutMetadata ?? {}

        const variables = process(
          executionStep.stepId,
          executionStep.dataOut || {},
          metadata,
          '',
        )

        const { stepName } = getStepName(allApps || [], executionStep?.step)
        // sort variable by order key in-place
        sortVariables(variables)
        const stepOrder = stepIdToOrder[executionStep.stepId] ?? index + 1

        return {
          id: executionStep.stepId,

          name: `${stepOrder}. ${stepName}`,
          displayName: stepName,
          iconUrl: allApps?.find((app) => app.key === executionStep.step.appKey)
            ?.iconUrl,
          output: variables,
        }
      })
      .filter(
        (processedStep) =>
          // Hide steps with 0 visible variables after post-processing.
          processedStep.output.length > 0,
      )
  )
}

/**
 * StepWithVariables is deeply nested, which makes it hard for callers to filter
 * variables. So here's a helper function to... help.
 */
export const filterVariables = (
  stepsWithVariables: StepWithVariables[],
  filter: (v: Variable) => boolean,
): StepWithVariables[] => {
  const result: StepWithVariables[] = []

  for (const step of stepsWithVariables) {
    const { output, ...rest } = step
    const filteredVars = output.filter(filter)

    if (filteredVars.length === 0) {
      continue
    }

    result.push({
      output: filteredVars,
      ...rest,
    })
  }

  return result
}
