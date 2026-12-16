import { escapeHtml } from './html'
import {
  MAX_TABLE_VARIABLE_BYTES_PER_STEP,
  MAX_TABLE_VARIABLE_COLUMNS,
  MAX_TABLE_VARIABLE_ROWS,
} from './table-variable'

// The shared lib targets es2021 without DOM types, but Node and browsers both
// provide TextEncoder.
declare const TextEncoder: new () => { encode(input: string): Uint8Array }

export interface TableColumn {
  id: string
  name: string
}

export interface TableRow {
  data: Record<string, unknown>
}

export type TableRenderResult =
  | { success: true; html: string }
  | {
      success: false
      error:
        | 'invalid_columns'
        | 'no_columns'
        | 'invalid_structure'
        | 'limit_exceeded'
      message: string
      invalidColumns?: string[]
    }

/** Renders every table variable in one step against one shared budget. */
export interface TableRenderer {
  render(tableData: unknown, selectedColumnIds: string[]): TableRenderResult
  /** Fails the step for a table rejected before it reaches render. */
  markLimitExceeded(): void
  readonly isLimitExceeded: boolean
  /** False once no further table can fit, so callers can skip parsing it. */
  readonly hasBudget: boolean
}

interface TableRendererOptions {
  maxBytes?: number
  onLargeOutput?: (usedBytes: number) => void
  largeOutputBytes?: number
}

interface RenderedTable {
  html: string
  bytes: number
}

interface PreparedTable {
  rows: TableRow[]
  columnMap: Map<string, TableColumn>
  outputs: Map<string, RenderedTable>
}

const EMPTY_PARAGRAPH = /<p style="margin: 0;">\s*<\/p>/gu
const utf8 = new TextEncoder()

/**
 * Upper bound on the bytes Postman sends for table HTML. Postman turns each
 * newline into <br> (3 more bytes) and fills each empty paragraph with &nbsp;
 * (5 more bytes). Whitespace-only cells are over-counted, never under-counted.
 */
const sentByteLength = (html: string): number => {
  const newlines = html.split('\n').length - 1
  const emptyParagraphs = html.match(EMPTY_PARAGRAPH)?.length ?? 0

  return utf8.encode(html).length + 3 * newlines + 5 * emptyParagraphs
}

const cellToString = (value: unknown): string => {
  if (value === null || value === undefined) {
    return ''
  }

  if (typeof value === 'object') {
    return JSON.stringify(value)
  }

  return String(value)
}

/**
 * Formats table data as an HTML table with inline CSS for email compatibility.
 * Both the sent email and the editor preview use this markup.
 */
const formatAsHtml = (
  rows: TableRow[],
  columns: TableColumn[],
  maxBytes: number,
): RenderedTable | null => {
  const headerBg = '#F3F4F6' // gray.100
  const rowOddBg = '#FFFFFF' // white
  const rowEvenBg = '#F9FAFB' // gray.50
  const cell = 'border: 1px solid black; padding: 5px 10px; min-width: 100px;'

  // IMPORTANT: stops as soon as the output passes maxBytes, so an oversized
  // table costs at most one cell past the limit.
  const parts: string[] = []
  let bytes = 0

  const append = (html: string): boolean => {
    bytes += sentByteLength(html)
    parts.push(html)

    return bytes <= maxBytes
  }

  if (!append('<table style="border-collapse: collapse;"><tbody><tr>')) {
    return null
  }

  for (const col of columns) {
    if (
      !append(
        `<td style="${cell} background-color: ${headerBg}; font-weight: 600;"><p style="margin: 0;">${escapeHtml(col.name)}</p></td>`,
      )
    ) {
      return null
    }
  }

  if (!append('</tr>')) {
    return null
  }

  for (const [i, row] of rows.entries()) {
    const bg = i % 2 === 0 ? rowOddBg : rowEvenBg

    if (!append('<tr>')) {
      return null
    }

    for (const col of columns) {
      if (
        !append(
          `<td style="${cell} background-color: ${bg};"><p style="margin: 0;">${escapeHtml(cellToString(row.data[col.id]))}</p></td>`,
        )
      ) {
        return null
      }
    }

    if (!append('</tr>')) {
      return null
    }
  }

  if (!append('</tbody></table>')) {
    return null
  }

  return { html: parts.join(''), bytes }
}

const isTableData = (
  tableData: unknown,
): tableData is { rows: TableRow[]; columns: TableColumn[] } => {
  if (!tableData || typeof tableData !== 'object') {
    return false
  }

  const { rows, columns } = tableData as Record<string, unknown>

  if (!Array.isArray(rows) || !Array.isArray(columns)) {
    return false
  }

  // IMPORTANT: for...of visits holes in sparse arrays, which every() skips.
  for (const col of columns) {
    if (
      typeof col !== 'object' ||
      col === null ||
      typeof col.id !== 'string' ||
      typeof col.name !== 'string'
    ) {
      return false
    }
  }

  for (const row of rows) {
    if (
      typeof row !== 'object' ||
      row === null ||
      typeof row.data !== 'object' ||
      row.data === null
    ) {
      return false
    }
  }

  return true
}

export const createTableRenderer = (
  options: TableRendererOptions = {},
): TableRenderer => {
  const maxBytes = options.maxBytes ?? MAX_TABLE_VARIABLE_BYTES_PER_STEP
  let remainingBytes = maxBytes
  let isLimitExceeded = false
  let hasLoggedLargeOutput = false
  // Reused when one body references the same table many times.
  const preparedTables = new Map<object, PreparedTable | null>()

  // The step fails on the first rejected table, so later tables skip
  // preparation and rendering.
  const limitExceeded = (message: string): TableRenderResult => {
    isLimitExceeded = true
    remainingBytes = 0

    return { success: false, error: 'limit_exceeded', message }
  }

  const prepare = (tableData: unknown): PreparedTable | null => {
    if (typeof tableData !== 'object' || tableData === null) {
      return null
    }

    if (!preparedTables.has(tableData)) {
      preparedTables.set(
        tableData,
        isTableData(tableData)
          ? {
              rows: tableData.rows,
              columnMap: new Map(tableData.columns.map((col) => [col.id, col])),
              outputs: new Map(),
            }
          : null,
      )
    }

    return preparedTables.get(tableData) ?? null
  }

  const render = (
    tableData: unknown,
    requestedColumnIds: string[],
  ): TableRenderResult => {
    const selectedColumnIds = [...new Set(requestedColumnIds)]

    // IMPORTANT: check before any per-row work, since cost is rows × columns.
    if (selectedColumnIds.length > MAX_TABLE_VARIABLE_COLUMNS) {
      return limitExceeded(
        `Selected ${selectedColumnIds.length} columns, the limit is ${MAX_TABLE_VARIABLE_COLUMNS}`,
      )
    }

    const sourceRows = (tableData as { rows?: unknown } | null)?.rows

    if (
      Array.isArray(sourceRows) &&
      sourceRows.length > MAX_TABLE_VARIABLE_ROWS
    ) {
      return limitExceeded(
        `Table has ${sourceRows.length} rows, the limit is ${MAX_TABLE_VARIABLE_ROWS}`,
      )
    }

    if (remainingBytes <= 0) {
      return limitExceeded(`Tables in this step exceed ${maxBytes} bytes`)
    }

    const prepared = prepare(tableData)

    if (!prepared) {
      return {
        success: false,
        error: 'invalid_structure',
        message:
          'Invalid table data structure. Expected { rows: Array, columns: Array }',
      }
    }

    const { rows, columnMap, outputs } = prepared
    const columnsToUse: TableColumn[] = []
    const invalidColumns: string[] = []

    for (const colId of selectedColumnIds) {
      const col = columnMap.get(colId)

      if (col) {
        columnsToUse.push(col)
      } else {
        invalidColumns.push(colId)
      }
    }

    if (invalidColumns.length > 0) {
      return {
        success: false,
        error: 'invalid_columns',
        message: `Invalid column IDs: ${invalidColumns.join(', ')}`,
        invalidColumns,
      }
    }

    if (columnsToUse.length === 0) {
      return {
        success: false,
        error: 'no_columns',
        message: 'No columns to display',
      }
    }

    // Repeats reuse one string, so large cell values are not copied per reference.
    const outputKey = JSON.stringify(selectedColumnIds)
    let output = outputs.get(outputKey)

    if (output === undefined) {
      output = formatAsHtml(rows, columnsToUse, remainingBytes) ?? undefined

      if (output) {
        outputs.set(outputKey, output)
      }
    }

    if (!output || output.bytes > remainingBytes) {
      return limitExceeded(`Tables in this step exceed ${maxBytes} bytes`)
    }

    remainingBytes -= output.bytes
    const usedBytes = maxBytes - remainingBytes
    const { onLargeOutput, largeOutputBytes } = options

    if (
      onLargeOutput &&
      largeOutputBytes !== undefined &&
      usedBytes > largeOutputBytes &&
      !hasLoggedLargeOutput
    ) {
      hasLoggedLargeOutput = true
      onLargeOutput(usedBytes)
    }

    return { success: true, html: output.html }
  }

  return {
    render,
    markLimitExceeded: () => {
      limitExceeded('Table modifier exceeds the length limit')
    },
    get isLimitExceeded() {
      return isLimitExceeded
    },
    get hasBudget() {
      return remainingBytes > 0
    },
  }
}
