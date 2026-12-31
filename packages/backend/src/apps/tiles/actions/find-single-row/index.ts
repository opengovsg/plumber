import type { IRawAction } from '@plumber/types'

import StepError from '@/errors/step'
import logger from '@/helpers/logger'
import Step from '@/models/step'
import TableMetadata from '@/models/table-metadata'
import { getTableOperations } from '@/models/tiles/factory'
import type { TableRowFilter } from '@/models/tiles/types'

import { assertTileAccess } from '../../common/assert-tile-access'
import { LOOKUP_CONDITIONS_SUBFIELDS } from '../../common/constants'
import {
  validateDynamoDbFilterOperators,
  validateFilterOperators,
  validateFilters,
} from '../../common/validate-filters'
import type { FindSingleRowOutput } from '../../types'
import getDataOutMetadata from './get-data-out-metadata'

const action: IRawAction = {
  name: 'Find single row',
  key: 'findSingleRow',
  description: 'Gets data of a single row from your tile',
  arguments: [
    {
      label: 'Select Tile',
      key: 'tableId',
      type: 'dropdown' as const,
      required: true,
      variables: false,
      showOptionValue: false,
      clickableLink: {
        label: 'View tile',
        url: '/tiles/{value}',
      },
      source: {
        type: 'query' as const,
        name: 'getDynamicData' as const,
        arguments: [
          {
            name: 'key',
            value: 'listTables',
          },
        ],
      },
    },
    {
      label: 'Lookup conditions',
      description:
        'If multiple rows meet the conditions, the oldest entry will be returned',
      key: 'filters',
      type: 'multirow-multicol' as const,
      required: true,
      hiddenIf: {
        fieldKey: 'tableId',
        op: 'is_empty',
      },
      subFields: LOOKUP_CONDITIONS_SUBFIELDS,
    },
    {
      label: 'Return most recent row instead?',
      key: 'returnLastRow',
      type: 'boolean-radio' as const,
      required: true,
      value: false,
      hiddenIf: {
        fieldKey: 'tableId',
        op: 'is_empty',
      },
      options: [
        {
          label: 'No (Returns oldest row)',
          value: false,
        },
        {
          label: 'Yes (Returns most recent row)',
          value: true,
        },
      ],
    },
  ],
  getDataOutMetadata,

  async run($) {
    const { tableId, filters, returnLastRow } = $.step.parameters as {
      tableId: string
      filters: TableRowFilter[]
      returnLastRow: boolean | undefined
    }

    const step = await Step.query().findById($.step.id).throwIfNotFound()

    const table = await TableMetadata.query()
      .findById(tableId)
      .withGraphFetched('columns')

    if (!table) {
      throw new StepError({
        name: 'Tile not found',
        solution: 'Tile may have been deleted. Please check your tile.',
        kind: 'config',
      })
    }

    await assertTileAccess($, tableId)

    // Check that filters are valid
    try {
      validateFilters(filters, table.columns)

      if (table.db === 'pg') {
        validateFilterOperators(filters)
      } else {
        validateDynamoDbFilterOperators(filters)
      }
    } catch (error) {
      logger.error({
        message: 'Invalid filters',
        executionId: $.execution.id,
        stepId: $.step.id,
        app: $.app.name,
        action: 'find-single-row',
        error,
      })
      throw new StepError({
        name: 'Invalid filters',
        solution:
          'One or more filters are invalid. Please check that the columns in your filters still exist',
        kind: 'config',
      })
    }

    // Retrieve the manual scan limit override, converting it to a number.
    // If the conversion results in NaN, we set scanLimit to undefined.
    const scanLimitRaw = +(
      step.config?.adminOverride?.tileScanLimit ?? Number.NaN
    )

    const scanLimit = isNaN(scanLimitRaw) ? undefined : scanLimitRaw

    const tableOperations = getTableOperations(table.db)

    const firstMatch = await tableOperations.findFirstMatchingRow({
      tableId,
      filters,
      order: returnLastRow ? 'desc' : 'asc',
      orderByCreatedAt: table.config.migratedFromDdb === true,
      scanLimit,
    })

    if (!firstMatch) {
      const emptyRow = table.columns.reduce(
        (acc, c) => {
          acc[c.id] = ''

          return acc
        },
        {} as Record<string, string>,
      )

      $.setActionItem({
        raw: {
          rowsFound: 0,
          // NOTE: intentionally return whitespace so that a solid pill is shown
          rowId: ' ',
          row: emptyRow,
        } satisfies FindSingleRowOutput,
      })

      return
    }

    const rowIdToUse = firstMatch.rowId

    /**
     * We use raw row data instead of mapped column names as we want them to
     * be distinct in data_out
     */
    const rowToReturn = await tableOperations.getRawRowById({
      tableId,
      rowId: rowIdToUse,
      columnIds: table.columns.map((c) => c.id),
    })

    if (!rowToReturn) {
      throw new StepError({
        name: 'Row not found',
        solution: 'Row may have been deleted. Please try again.',
        kind: 'config',
      })
    }

    $.setActionItem({
      raw: {
        rowsFound: firstMatch.matchCount,
        rowId: rowIdToUse,
        row: rowToReturn.data,
      } satisfies FindSingleRowOutput,
    })
  },
}

export default action
