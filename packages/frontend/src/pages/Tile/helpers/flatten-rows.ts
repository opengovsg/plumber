import type { ITableRow } from '@plumber/types'

import type { GenericRowData } from '../types'

export function flattenRows(rows: ITableRow[]): GenericRowData[] {
  return rows.map((row) => ({ ...row.data, rowId: row.rowId }))
}
