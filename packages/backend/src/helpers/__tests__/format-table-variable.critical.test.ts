/**
 * Business rules:
 * - Table variables are capped at 100 columns and 500 rows. All tables in one
 *   step share a 10 MB HTML budget. Over a cap, the step fails
 *   instead of exhausting memory or sending the email without the table.
 * - Large output: log at 5 MB, fail the step at 10 MB.
 */
import {
  MAX_TABLE_VARIABLE_BYTES_PER_STEP,
  MAX_TABLE_VARIABLE_COLUMNS,
  MAX_TABLE_VARIABLE_ROWS,
} from '@plumber/shared'
import type { TableRenderer } from '@plumber/shared'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createTableRenderer } from '../format-table-variable'

function render(
  tableData: unknown,
  {
    selectedColumnIds,
    renderer = createTableRenderer(),
  }: { selectedColumnIds: string[]; renderer?: TableRenderer },
) {
  return renderer.render(tableData, selectedColumnIds)
}
import logger from '../logger'

vi.mock('../logger', () => ({ default: { warn: vi.fn() } }))

const MB = 1024 * 1024

function makeTable(rowCount: number, columnCount: number) {
  const columns = Array.from({ length: columnCount }, (_, i) => ({
    id: `c${i}`,
    name: `Col ${i}`,
  }))
  const rows = Array.from({ length: rowCount }, () => ({
    data: Object.fromEntries(columns.map((c) => [c.id, 'x'])),
  }))
  return { rows, columns }
}

function makeBigCellTable(cellBytes: number) {
  return {
    rows: [{ data: { big: 'x'.repeat(cellBytes), a: 'a', b: 'b' } }],
    columns: [
      { id: 'big', name: 'Big' },
      { id: 'a', name: 'A' },
      { id: 'b', name: 'B' },
    ],
  }
}

describe('formatTable limits', () => {
  beforeEach(() => {
    vi.mocked(logger.warn).mockClear()
  })

  it('caps tables at 100 columns, 500 rows and 10 MB per step', () => {
    expect(MAX_TABLE_VARIABLE_COLUMNS).toBe(100)
    expect(MAX_TABLE_VARIABLE_ROWS).toBe(500)
    expect(MAX_TABLE_VARIABLE_BYTES_PER_STEP).toBe(10 * MB)
  })

  it('renders a table at the row and column limits', () => {
    const table = makeTable(MAX_TABLE_VARIABLE_ROWS, MAX_TABLE_VARIABLE_COLUMNS)
    const result = render(table, {
      selectedColumnIds: table.columns.map((c) => c.id),
    })
    expect(result.success).toBe(true)
  })

  it('rejects one id repeated many times against thousands of rows', () => {
    expect(
      render(makeTable(5000, 1), {
        selectedColumnIds: Array(100_000).fill('c0'),
      }),
    ).toMatchObject({ success: false, error: 'limit_exceeded' })
  })

  it('rejects too many distinct columns', () => {
    const table = makeTable(1, MAX_TABLE_VARIABLE_COLUMNS + 1)
    expect(
      render(table, {
        selectedColumnIds: table.columns.map((c) => c.id),
      }),
    ).toMatchObject({ success: false, error: 'limit_exceeded' })
  })

  it('rejects too many rows', () => {
    expect(
      render(makeTable(MAX_TABLE_VARIABLE_ROWS + 1, 1), {
        selectedColumnIds: ['c0'],
      }),
    ).toMatchObject({ success: false, error: 'limit_exceeded' })
  })

  it('charges the step byte budget for every reference to a table', () => {
    const table = makeBigCellTable(4 * MB)
    const options = {
      selectedColumnIds: ['big'],
      renderer: createTableRenderer(),
    }
    expect(render(table, options).success).toBe(true)
    expect(render(table, options).success).toBe(true)
    expect(render(table, options)).toMatchObject({
      success: false,
      error: 'limit_exceeded',
    })
  })

  it('stops overlapping selections of a large cell at the byte budget', () => {
    const table = makeBigCellTable(4 * MB)
    const renderer = createTableRenderer()
    const results = [
      ['big', 'a'],
      ['big', 'b'],
      ['a', 'big'],
    ].map(
      (selectedColumnIds) =>
        render(table, { selectedColumnIds, renderer }).success,
    )
    expect(results).toEqual([true, true, false])
    // Once exhausted, later tables are rejected before any rendering.
    expect(renderer.isLimitExceeded).toBe(true)
  })

  describe('counts the bytes Postman sends', () => {
    // An apostrophe, a newline and an empty cell, which Postman rewrites.
    const table = {
      rows: [{ data: { c0: "O'Brien\nline 2", c1: '' } }],
      columns: [
        { id: 'c0', name: 'Name' },
        { id: 'c1', name: 'Empty' },
      ],
    }
    const options = { selectedColumnIds: ['c0', 'c1'] }
    const rendered = render(table, options)
    const html = rendered.success ? rendered.html : ''
    // Mirrors the body rewrites in sendEmail before the email is sent.
    const sentBytes = Buffer.byteLength(
      html
        .replace(/\n/g, '<br>')
        .replace(
          /(<p\s?((style=")([a-zA-Z0-9:;.\s()\-,]*)("))?>)\s*(<\/p>)/g,
          '<p style="margin: 0">&nbsp;</p>',
        ),
    )

    it('renders a table that exactly fits the budget', () => {
      expect(html).toContain('O&#039;Brien')
      const renderer = createTableRenderer({ maxBytes: sentBytes })
      expect(render(table, { ...options, renderer }).success).toBe(true)
    })

    it('rejects a table one byte over the budget', () => {
      const renderer = createTableRenderer({ maxBytes: sentBytes - 1 })
      expect(render(table, { ...options, renderer })).toMatchObject({
        success: false,
        error: 'limit_exceeded',
      })
    })
  })

  it('rejects a single table over the byte budget', () => {
    expect(
      render(makeBigCellTable(11 * MB), { selectedColumnIds: ['big'] }),
    ).toMatchObject({ success: false, error: 'limit_exceeded' })
  })

  it('logs once when a step renders over 5 MB', () => {
    const table = makeBigCellTable(3 * MB)
    const renderer = createTableRenderer()
    for (const selectedColumnIds of [['big'], ['big', 'a'], ['big', 'b']]) {
      render(table, { selectedColumnIds, renderer })
    }
    expect(logger.warn).toHaveBeenCalledTimes(1)
    expect(logger.warn).toHaveBeenCalledWith(
      'Table variables rendered a large output',
      expect.objectContaining({ event: 'table-variable-large-output' }),
    )
  })
})
