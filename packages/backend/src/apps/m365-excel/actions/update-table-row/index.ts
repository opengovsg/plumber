import type { IRawAction } from '@plumber/types'
import type z from 'zod'

import StepError from '@/errors/step'

import { TEST_STEP_MAX_COLUMNS } from '../../common/constants'
import { sanitiseInputValue } from '../../common/sanitise-formula-input'
import {
  constructMsGraphValuesArrayForRowWrite,
  convertRowToHexEncodedRowRecord,
} from '../../common/workbook-helpers/tables'
import WorkbookSession from '../../common/workbook-session'
import { RATE_LIMIT_FOR_RELEASE_ONLY_REMOVE_AFTER_JULY_2024 } from '../../FOR_RELEASE_PERIOD_ONLY'
import getTableRowAction from '../get-table-row'
import getTableRowImpl from '../get-table-row/implementation'
import getDataOutMetadata from './get-data-out-metadata'
import type { dataOutSchema } from './schemas'
import { parametersSchema, updateRowValuesResponseSchema } from './schemas'

type DataOut = Required<z.infer<typeof dataOutSchema>>

const action: IRawAction = {
  name: 'Update table row',
  key: 'updateTableRow',
  description: 'Updates a single row of data in your Excel table',
  arguments: [
    // We're doing an update based on results of our getTableRow action, so just
    // re-use its arguments.
    ...(getTableRowAction['arguments'] ?? []),
    {
      key: 'columnsToUpdate' as const,
      label: 'Row data',
      description:
        'Enter the data to update the row with. Columns not specified will not be updated',
      type: 'multirow-multicol' as const,
      autofillable: true,
      maxAutofillOptions: TEST_STEP_MAX_COLUMNS,
      required: true,
      hiddenIf: {
        fieldKey: 'tableId',
        op: 'is_empty',
      },
      subFields: [
        {
          key: 'columnName' as const,
          type: 'dropdown' as const,
          showOptionValue: false,
          required: true,
          variables: false,
          placeholder: 'Column',
          source: {
            type: 'query' as const,
            name: 'getDynamicData' as const,
            arguments: [
              {
                name: 'key',
                value: 'listTableColumns',
              },
              {
                name: 'parameters.fileId',
                value: '{parameters.fileId}',
              },
              {
                name: 'parameters.tableId',
                value: '{parameters.tableId}',
              },
            ],
          },
          customStyle: { flex: 2 },
        },
        {
          key: 'value' as const,
          type: 'string' as const,
          required: true,
          variables: true,
          placeholder: 'Value to write',
          customStyle: { flex: 3, minWidth: 0, maxWidth: '60%' },
        },
      ],
    },
  ],

  getDataOutMetadata,

  async run($) {
    if (!$.user) {
      throw new StepError({
        name: 'Flow is missing an owner',
        solution:
          'This should not happen. Please contact [Plumber support](https://go.gov.sg/plumber-support) for assistance.',
        kind: 'internal',
      })
    }

    // FOR RELEASE ONLY TO STEM ANY THUNDERING HERDS; REMOVE AFTER 21 Jul 2024.
    if ($.execution.testRun) {
      await RATE_LIMIT_FOR_RELEASE_ONLY_REMOVE_AFTER_JULY_2024($.user.email, $)
    }

    const parametersParseResult = parametersSchema.safeParse($.step.parameters)

    if (parametersParseResult.success === false) {
      throw new StepError({
        name: 'There was a problem with the input.',
        solution: parametersParseResult.error.issues[0].message,
        kind: 'config',
      })
    }

    const { fileId, tableId, filters, columnsToUpdate } =
      parametersParseResult.data

    //
    // Find index of row to update
    //
    // See comment block in findFirstTableRow action for why we use a full
    // table scan (and why the IIFE).
    //

    const session = await WorkbookSession.acquire($, fileId)

    const findRowResults = await getTableRowImpl({
      $,
      session,
      tableId,
      filters,
    })

    if (!findRowResults) {
      $.setActionItem({
        raw: {
          updatedRow: false,
        } satisfies DataOut,
      })

      return
    }

    const { tableRowIndex, sheetRowNumber, columns } = findRowResults

    //
    // Perform update...
    //

    // Return updated row in case it has formulas.
    // Note: we disallow blacklisted formula and sanitise when necessary
    const updateRowValuesResponse = await session.request(
      `/tables/:tableId/rows/itemAt(index=:tableRowIndex)`,
      'patch',
      {
        data: {
          values: [
            constructMsGraphValuesArrayForRowWrite(
              columns,
              // FIXME: Map is not needed here, but zod infers all object props as
              // optional due to our lack of strict mode. Remove this when we
              // enable strict mode.
              columnsToUpdate.map((col) => ({
                columnName: col.columnName,
                value: sanitiseInputValue(col.value),
              })),
            ),
          ],
        },
        urlPathParams: {
          tableId,
          tableRowIndex,
        },
      },
    )

    const updateRowValuesParseResult = updateRowValuesResponseSchema.safeParse(
      updateRowValuesResponse.data,
    )

    if (updateRowValuesParseResult.success === false) {
      // internal: only a Graph API change breaks this, and Plumber owns keeping up with it.
      throw new StepError({
        name: `Received invalid row data after update: '${updateRowValuesParseResult.error.issues[0].message}'`,
        solution: 'Double check your Excel file and retry the step if needed',
        kind: 'internal',
      })
    }

    const updatedRow = updateRowValuesParseResult.data

    $.setActionItem({
      raw: {
        updatedRow: true,
        rowData: convertRowToHexEncodedRowRecord({ row: updatedRow, columns }),
        sheetRowNumber,
      } satisfies DataOut,
    })
  },
}

export default action
