import type { TableRenderer } from '@plumber/shared'
import { describe, expect, it } from 'vitest'

import { createTableRenderer } from '../format-table-variable'

const render = (
  tableData: unknown,
  {
    selectedColumnIds,
    renderer = createTableRenderer(),
  }: { selectedColumnIds: string[]; renderer?: TableRenderer },
) => renderer.render(tableData, selectedColumnIds)

const COLS = [
  { id: 'col1', name: 'Name' },
  { id: 'col2', name: 'Email' },
]

const ROWS = [
  { data: { col1: 'Alice', col2: 'alice@example.com' } },
  { data: { col1: 'Bob', col2: 'bob@example.com' } },
]

describe('formatTable', () => {
  describe('invalid structure', () => {
    it.each([null, undefined, 'string', 42, []])(
      'returns invalid_structure for %s',
      (input) => {
        expect(render(input, { selectedColumnIds: ['col1'] })).toMatchObject({
          success: false,
          error: 'invalid_structure',
        })
      },
    )

    it('returns invalid_structure when rows is missing', () => {
      expect(
        render({ columns: COLS }, { selectedColumnIds: ['col1'] }),
      ).toMatchObject({
        success: false,
        error: 'invalid_structure',
      })
    })

    it('returns invalid_structure when columns is missing', () => {
      expect(
        render({ rows: ROWS }, { selectedColumnIds: ['col1'] }),
      ).toMatchObject({
        success: false,
        error: 'invalid_structure',
      })
    })

    it('returns invalid_structure when a column is missing id', () => {
      expect(
        render(
          { rows: [], columns: [{ name: 'No ID' }] },
          { selectedColumnIds: ['col1'] },
        ),
      ).toMatchObject({ success: false, error: 'invalid_structure' })
    })

    it('returns invalid_structure when a column is missing name', () => {
      expect(
        render(
          { rows: [], columns: [{ id: 'col1' }] },
          { selectedColumnIds: ['col1'] },
        ),
      ).toMatchObject({ success: false, error: 'invalid_structure' })
    })

    it('returns invalid_structure when a column is null', () => {
      expect(
        render({ rows: [], columns: [null] }, { selectedColumnIds: ['col1'] }),
      ).toMatchObject({
        success: false,
        error: 'invalid_structure',
      })
    })
  })

  describe('column selection', () => {
    it('returns no_columns when selectedColumnIds is an empty array', () => {
      expect(
        render({ rows: [], columns: COLS }, { selectedColumnIds: [] }),
      ).toMatchObject({ success: false, error: 'no_columns' })
    })

    it('renders only selected columns', () => {
      const result = render(
        { rows: ROWS, columns: COLS },
        { selectedColumnIds: ['col1'] },
      )

      expect(result.success).toBeTruthy()

      if (result.success) {
        expect(result.html).toContain('Name')
        expect(result.html).not.toContain('Email')
      }
    })

    it('renders selected columns in the specified order', () => {
      const result = render(
        { rows: ROWS, columns: COLS },
        { selectedColumnIds: ['col2', 'col1'] },
      )

      expect(result.success).toBeTruthy()

      if (result.success) {
        expect(result.html.indexOf('Email')).toBeLessThan(
          result.html.indexOf('Name'),
        )
      }
    })

    it('returns invalid_columns when a selected column does not exist', () => {
      expect(
        render(
          { rows: ROWS, columns: COLS },
          { selectedColumnIds: ['col1', 'nonexistent'] },
        ),
      ).toMatchObject({
        success: false,
        error: 'invalid_columns',
        invalidColumns: ['nonexistent'],
      })
    })

    it('collects all invalid column ids in the error', () => {
      expect(
        render(
          { rows: ROWS, columns: COLS },
          { selectedColumnIds: ['bad1', 'bad2'] },
        ),
      ).toMatchObject({
        success: false,
        error: 'invalid_columns',
        invalidColumns: ['bad1', 'bad2'],
      })
    })
  })

  describe('no_columns', () => {
    it('returns no_columns when columns array is empty', () => {
      expect(
        render({ rows: [], columns: [] }, { selectedColumnIds: [] }),
      ).toMatchObject({ success: false, error: 'no_columns' })
    })
  })

  describe('HTML output structure', () => {
    it('wraps output in a border-collapsed table with tbody', () => {
      const result = render(
        { rows: [], columns: COLS },
        { selectedColumnIds: ['col1', 'col2'] },
      )

      expect(result.success).toBeTruthy()

      if (result.success) {
        expect(result.html).toMatch(
          /^<table style="border-collapse: collapse;"><tbody>/,
        )
        expect(result.html).toMatch(/<\/tbody><\/table>$/)
      }
    })

    it('renders column names in the header row with header styling', () => {
      const result = render(
        { rows: [], columns: COLS },
        { selectedColumnIds: ['col1', 'col2'] },
      )

      expect(result.success).toBeTruthy()

      if (result.success) {
        expect(result.html).toContain(
          'background-color: #F3F4F6; font-weight: 600;',
        )
        expect(result.html).toContain('<p style="margin: 0;">Name</p>')
        expect(result.html).toContain('<p style="margin: 0;">Email</p>')
      }
    })

    it('produces only a header row when rows array is empty', () => {
      const result = render(
        { rows: [], columns: COLS },
        { selectedColumnIds: ['col1', 'col2'] },
      )

      expect(result.success).toBeTruthy()

      if (result.success) {
        expect(result.html.match(/<tr>/g)).toHaveLength(1)
      }
    })

    it('renders first data row with white background', () => {
      const result = render(
        { rows: [ROWS[0]], columns: COLS },
        { selectedColumnIds: ['col1', 'col2'] },
      )

      expect(result.success).toBeTruthy()

      if (result.success) {
        expect(result.html).toContain('background-color: #FFFFFF;')
      }
    })

    it('renders second data row with gray background', () => {
      const result = render(
        { rows: ROWS, columns: COLS },
        { selectedColumnIds: ['col1', 'col2'] },
      )

      expect(result.success).toBeTruthy()

      if (result.success) {
        expect(result.html).toContain('background-color: #F9FAFB;')
      }
    })

    it('renders cell values in the correct column order', () => {
      const result = render(
        { rows: [ROWS[0]], columns: COLS },
        { selectedColumnIds: ['col1', 'col2'] },
      )

      expect(result.success).toBeTruthy()

      if (result.success) {
        expect(result.html.indexOf('Alice')).toBeLessThan(
          result.html.indexOf('alice@example.com'),
        )
      }
    })
  })

  describe('HTML escaping', () => {
    it('escapes HTML special characters in column names', () => {
      const cols = [{ id: 'c1', name: '<script>alert(1)</script>' }]

      const result = render(
        { rows: [], columns: cols },
        { selectedColumnIds: ['c1'] },
      )

      expect(result.success).toBeTruthy()

      if (result.success) {
        expect(result.html).not.toContain('<script>')
        expect(result.html).toContain('&lt;script&gt;')
      }
    })

    it('escapes HTML special characters in cell values', () => {
      const result = render(
        {
          rows: [{ data: { col1: '<b>bold</b> & "quoted" & \'single\'' } }],
          columns: [{ id: 'col1', name: 'Content' }],
        },
        { selectedColumnIds: ['col1'] },
      )

      expect(result.success).toBeTruthy()

      if (result.success) {
        expect(result.html).not.toContain('<b>')
        expect(result.html).toContain(
          '&lt;b&gt;bold&lt;/b&gt; &amp; &quot;quoted&quot; &amp; &#039;single&#039;',
        )
      }
    })
  })

  describe('cell value serialization', () => {
    it('renders null cell values as empty strings', () => {
      const result = render(
        {
          rows: [{ data: { col1: null } }],
          columns: [{ id: 'col1', name: 'Name' }],
        },
        { selectedColumnIds: ['col1'] },
      )

      expect(result.success).toBeTruthy()

      if (result.success) {
        expect(result.html).toContain('<p style="margin: 0;"></p>')
      }
    })

    it('renders undefined cell values as empty strings', () => {
      const result = render(
        {
          rows: [{ data: {} }],
          columns: [{ id: 'col1', name: 'Name' }],
        },
        { selectedColumnIds: ['col1'] },
      )

      expect(result.success).toBeTruthy()

      if (result.success) {
        expect(result.html).toContain('<p style="margin: 0;"></p>')
      }
    })

    it('serializes object cell values as JSON (HTML-escaped)', () => {
      const result = render(
        {
          rows: [{ data: { col1: { nested: 'value' } } }],
          columns: [{ id: 'col1', name: 'Data' }],
        },
        { selectedColumnIds: ['col1'] },
      )

      expect(result.success).toBeTruthy()

      if (result.success) {
        expect(result.html).toContain('{&quot;nested&quot;:&quot;value&quot;}')
      }
    })

    it('renders boolean cell values as strings', () => {
      const result = render(
        {
          rows: [{ data: { col1: true, col2: false } }],
          columns: COLS,
        },
        { selectedColumnIds: ['col1', 'col2'] },
      )

      expect(result.success).toBeTruthy()

      if (result.success) {
        expect(result.html).toContain('<p style="margin: 0;">true</p>')
        expect(result.html).toContain('<p style="margin: 0;">false</p>')
      }
    })

    it('renders numeric cell values as strings', () => {
      const result = render(
        {
          rows: [{ data: { col1: 42, col2: 3.14 } }],
          columns: COLS,
        },
        { selectedColumnIds: ['col1', 'col2'] },
      )

      expect(result.success).toBeTruthy()

      if (result.success) {
        expect(result.html).toContain('<p style="margin: 0;">42</p>')
        expect(result.html).toContain('<p style="margin: 0;">3.14</p>')
      }
    })
  })

  it('renders a duplicated column id once', () => {
    const result = render(
      { rows: ROWS, columns: COLS },
      { selectedColumnIds: ['col1', 'col1', 'col1'] },
    )

    expect(result.success).toBeTruthy()

    if (result.success) {
      expect(result.html.match(/Alice/g)).toHaveLength(1)
    }
  })

  it('counts each newline as the <br> Postman sends', () => {
    const table = {
      rows: [{ data: { col1: 'line 1\nline 2' } }],
      columns: COLS,
    }

    const options = { selectedColumnIds: ['col1'] }
    const rendered = render(table, options)
    expect(rendered.success).toBeTruthy()
    const rawBytes = rendered.success ? Buffer.byteLength(rendered.html) : 0
    const renderer = createTableRenderer({ maxBytes: rawBytes + 2 })
    expect(render(table, { ...options, renderer })).toMatchObject({
      success: false,
      error: 'limit_exceeded',
    })
  })

  it.each([
    ['rows', { rows: new Array(2), columns: COLS }],
    [
      'columns',
      { rows: ROWS, columns: Object.assign(new Array(2), { 0: COLS[0] }) },
    ],
  ])('returns invalid_structure for sparse %s', (_name, table) => {
    expect(render(table, { selectedColumnIds: ['col1'] })).toMatchObject({
      success: false,
      error: 'invalid_structure',
    })
  })

  it('has no budget left after a table exactly fills it', () => {
    const table = { rows: ROWS, columns: COLS }
    const rendered = render(table, { selectedColumnIds: ['col1'] })
    const html = rendered.success ? rendered.html : ''

    const renderer = createTableRenderer({
      maxBytes: Buffer.byteLength(html),
    })

    expect(
      render(table, { selectedColumnIds: ['col1'], renderer }).success,
    ).toBeTruthy()
    expect(renderer.hasBudget).toBe(false)
    expect(renderer.isLimitExceeded).toBe(false)
  })
})
