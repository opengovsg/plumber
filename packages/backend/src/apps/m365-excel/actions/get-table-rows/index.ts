import type { IRawAction } from '@plumber/types'
import type z from 'zod'

import { FOR_EACH_INPUT_SOURCE } from '@/apps/toolbox/common/constants'
import StepError from '@/errors/step'
import logger from '@/helpers/logger'

import {
  GET_TABLE_ROWS_LIMIT,
  LOOKUP_CONDITIONS_SUBFIELDS,
  MAX_LOOKUP_CONDITIONS,
  NO_TABLES_MESSAGE,
  TEST_STEP_MAX_COLUMNS,
} from '../../common/constants'
import getTopNTableRows from '../../common/get-top-n-table-rows'
import { lookupParametersSchema } from '../../common/schema'
import { convertRowToHexKeyedObject } from '../../common/workbook-helpers/tables/convert-row-to-hex-encoded-row-record'
import WorkbookSession from '../../common/workbook-session'
import { MAX_ROWS } from '../get-table-row/implementation'
import getDataOutMetadata from './get-data-out-metadata'
import type { dataOutSchema } from './schemas'

type DataOut = z.infer<typeof dataOutSchema>

const action: IRawAction = {
  name: 'Find multiple table rows',
  key: 'getTableRows',
  description: 'Gets multiple rows of data from your Excel table',
  arguments: [
    {
      key: 'fileId',
      label: 'Excel File',
      required: true,
      description: 'This should be an Excel file in the folder created for you',
      type: 'dropdown' as const,
      showOptionValue: false,
      variables: false,
      source: {
        type: 'query' as const,
        name: 'getDynamicData' as const,
        arguments: [
          {
            name: 'key',
            value: 'listFiles',
          },
        ],
      },
    },
    {
      key: 'tableId',
      label: 'Table',
      required: true,
      // The MAX_ROWS row limit is a hard limit, but the cell limit is a soft
      // limit. The cell limit serves as messaging to tell users not to feed
      // enormous tables.
      description: `Tables should not have more than ${MAX_ROWS.toLocaleString()} rows or 100,000 cells`,
      type: 'dropdown' as const,
      showOptionValue: false,
      variables: false,
      noOptionsMessage: NO_TABLES_MESSAGE,
      source: {
        type: 'query' as const,
        name: 'getDynamicData' as const,
        arguments: [
          {
            name: 'key',
            value: 'listTables',
          },
          {
            name: 'parameters.fileId',
            value: '{parameters.fileId}',
          },
        ],
      },
    },
    {
      key: 'filters',
      label: 'Lookup conditions',
      description:
        'Lookup values are case sensitive and should not include units (e.g., $5.20 → 5.2). Leave blank to search for empty cells.',
      type: 'multirow-multicol' as const,
      required: true,
      subFields: LOOKUP_CONDITIONS_SUBFIELDS,
      maxRows: MAX_LOOKUP_CONDITIONS,
      hiddenIf: {
        fieldKey: 'tableId',
        op: 'is_empty',
      },
    },
  ],

  getDataOutMetadata,

  async run($) {
    const parametersParseResult = lookupParametersSchema.safeParse(
      $.step.parameters,
    )

    if (parametersParseResult.success === false) {
      throw new StepError({
        name: 'There was a problem with the input.',
        solution: parametersParseResult.error.issues[0].message,
        kind: 'config',
      })
    }

    const { fileId, tableId, filters } = parametersParseResult.data

    const session = await WorkbookSession.acquire($, fileId)

    const { columns: rawColumns, rows } = await getTopNTableRows(
      $,
      session,
      tableId,
      MAX_ROWS,
    )

    // Testing a step against a table with many columns can generate an
    // unwieldy amount of data out, so block it instead of letting the step
    // test choke on it. In production, we don't want to break existing
    // flows over this, so just log it for visibility instead.
    if (rawColumns.length > TEST_STEP_MAX_COLUMNS) {
      if ($.execution.testRun) {
        throw new StepError({
          name: `Your Excel table has more than ${TEST_STEP_MAX_COLUMNS} columns.`,
          solution:
            'Reduce the number of columns in your table and try testing this step again.',
          kind: 'config',
        })
      }

      logger.error('Excel table exceeds test step column limit', {
        event: 'm365-excel-table-column-limit-exceeded',
        appKey: $.step?.appKey,
        numColumns: rawColumns.length,
        flowId: $.flow?.id,
        stepId: $.step?.id,
        executionId: $.execution?.id,
      })
    }

    const columnIndices = filters.map(({ lookupColumn }) => {
      const idx = rawColumns.indexOf(lookupColumn)

      if (idx === -1) {
        throw new StepError({
          name: `Column "${lookupColumn}" does not exist in your table.`,
          solution: `Check that your Excel table contains the "${lookupColumn}" column.`,
          kind: 'config',
        })
      }

      return idx
    })

    const rowsToReturn: { data: Record<string, string> }[] = []

    for (const [_, row] of rows.entries()) {
      if (
        filters.every(
          ({ lookupValue }, i) => row[columnIndices[i]] === lookupValue,
        )
      ) {
        rowsToReturn.push({
          data: convertRowToHexKeyedObject({ row, columns: rawColumns }),
        })
      }
    }

    // Max limit of 500 rows
    const slicedRows = rowsToReturn.slice(0, GET_TABLE_ROWS_LIMIT)

    $.setActionItem({
      raw: {
        rowsFound: slicedRows.length,
        data: {
          rows: slicedRows,
          columns: rawColumns.map((c) => {
            const hexEncodedColumnName = Buffer.from(c).toString('hex')

            return {
              id: hexEncodedColumnName,
              name: c,
              value: `data.rows.*.data.${hexEncodedColumnName}`,
            }
          }),
          inputSource: FOR_EACH_INPUT_SOURCE.M365_EXCEL,
        },
      } satisfies DataOut,
    })
  },
}

export default action
