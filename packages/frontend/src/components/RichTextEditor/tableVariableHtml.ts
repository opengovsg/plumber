import {
  MAX_TABLE_VARIABLE_COLUMNS,
  MAX_TABLE_VARIABLE_ROWS,
  type TableRenderer,
  type TableRow,
} from '@plumber/shared'

import { hexDecode } from '@/helpers/hex-encoding'

import type { TableVariablePreviewData, VariableInfoMap } from './utils'

// The backend fails the step for these tables, so the preview says why.
const TABLE_OVER_LIMIT_NOTICE =
  "This table is over the size limit, so this email won't send."

export const HEX_MODIFIER_PATTERN = '[a-fA-F0-9]+'

// Matches a trailing `|<hexModifier>` suffix, capturing the hex in group 1.
// Reused for both `.match` (read the modifier) and `.replace` (strip it).
export const HEX_MODIFIER_SUFFIX_REGEX = new RegExp(
  `\\|(${HEX_MODIFIER_PATTERN})$`,
  'u',
)

// One adapted object per source, so repeated references reuse the renderer's
// cached preparation.
const adaptedTables = new WeakMap<
  TableVariablePreviewData,
  { columns: TableVariablePreviewData['columns']; rows: TableRow[] }
>()

const adaptTable = (tableData: TableVariablePreviewData) => {
  let adapted = adaptedTables.get(tableData)

  if (!adapted) {
    adapted = {
      columns: tableData.columns,
      rows: tableData.rows.map((data) => ({ data })),
    }
    adaptedTables.set(tableData, adapted)
  }

  return adapted
}

/**
 * Renders a table-variable node's `data-id` (e.g. `step.uuid.path|hexModifier`)
 * into an HTML table string, or returns null when it can't be rendered (no table
 * data in varInfo, malformed modifier, or no valid selected columns).
 */
export const renderTableVariableHtml = (
  dataId: string,
  varInfo: VariableInfoMap,
  renderer: TableRenderer,
): string | null => {
  const modifierMatch = dataId.match(HEX_MODIFIER_SUFFIX_REGEX)

  if (!modifierMatch) {
    return null
  }

  const basePath = dataId.replace(HEX_MODIFIER_SUFFIX_REGEX, '')
  const tableData = varInfo.get(`{{${basePath}}}`)?.table

  if (!tableData) {
    return null
  }

  let decodedModifier: string

  try {
    decodedModifier = hexDecode(modifierMatch[1])
  } catch {
    return null
  }

  if (!decodedModifier.startsWith('table:')) {
    return null
  }

  const selectedColumnIds = decodedModifier
    .slice('table:'.length)
    .split(',')
    .filter(Boolean)

  // Checked before adapting rows, so a rejected table never walks its rows.
  if (
    new Set(selectedColumnIds).size > MAX_TABLE_VARIABLE_COLUMNS ||
    tableData.rows.length > MAX_TABLE_VARIABLE_ROWS ||
    !renderer.hasBudget
  ) {
    renderer.markLimitExceeded()

    return TABLE_OVER_LIMIT_NOTICE
  }

  const result = renderer.render(adaptTable(tableData), selectedColumnIds)

  if (result.success) {
    return result.html
  }

  // The backend sends nothing for any other rejected table.
  return result.error === 'limit_exceeded' ? TABLE_OVER_LIMIT_NOTICE : ''
}
