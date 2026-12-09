import type { ITableColumnMetadata } from '@plumber/types'
import type { ColumnDef } from '@tanstack/react-table'
import { createColumnHelper } from '@tanstack/react-table'

import CheckboxHeaderCell from '../components/TableHeader/CheckboxHeaderCell'
import ColumnHeaderCell from '../components/TableHeader/ColumnHeaderCell'
import NewColumnHeaderCell from '../components/TableHeader/NewColumnHeaderCell'
import CheckboxCell from '../components/TableRow/CheckboxCell'
import NoopCell from '../components/TableRow/NoopCell'
import TableCell from '../components/TableRow/TableCell'
import { NEW_COLUMN_ID, SELECT_COLUMN_ID } from '../constants'
import type { GenericRowData } from '../types'

const columnHelper = createColumnHelper<GenericRowData>()

export const generateColumns = (
  columns: ITableColumnMetadata[],
  isViewOnly = false,
): ColumnDef<GenericRowData, unknown>[] => {
  const accessorColumns = columns.map(({ id, name, config }) =>
    columnHelper.accessor(id, {
      id,
      header: ({ header }) => (
        <ColumnHeaderCell
          columnName={name}
          header={header}
          columnWidth={header.getSize()}
          sortDir={header.column.getIsSorted()}
          isFiltered={header.column.getIsFiltered()}
        />
      ),
      cell: TableCell,
      minSize: 150,
      size: config?.width ?? 200,
      enableSorting: true,
      enableMultiSort: false,
      sortingFn: 'alphanumeric',
      enableColumnFilter: true,
      filterFn: 'includesString',
    }),
  )

  const selectColumn = columnHelper.display({
    id: SELECT_COLUMN_ID,
    header: CheckboxHeaderCell,
    cell: CheckboxCell,
    size: 60,
  })

  const generatedColumns = [selectColumn, ...accessorColumns]

  if (!isViewOnly) {
    const addNewColumn = columnHelper.display({
      id: NEW_COLUMN_ID,
      header: NewColumnHeaderCell,
      cell: NoopCell,
      size: 50,
    })

    generatedColumns.push(addNewColumn)
  }

  return generatedColumns
}
