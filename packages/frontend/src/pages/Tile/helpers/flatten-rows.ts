import type { ITableRow } from '@plumber/types'

import type { GenericRowData } from '../types'

export const flattenRows = (rows: ITableRow[]): GenericRowData[] =>
  rows.map((row) => ({ ...row.data, rowId: row.rowId }))
