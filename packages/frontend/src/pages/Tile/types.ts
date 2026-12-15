import type { Cell, RowData } from '@tanstack/react-table'
import type { MutableRefObject } from 'react'

declare module '@tanstack/react-table' {
  // oxlint-disable-next-line no-unused-vars
  interface TableMeta<TData extends RowData> {
    activeCell: CellType | null
    setActiveCell: (newCell: CellType | null) => void
    highlightedCell: CellType | null
    setHighlightedCell: (cell: CellType | null) => void
    rowsUpdating: Record<string, boolean>
    rowsCreated: Set<string>
    tempRowData: MutableRefObject<GenericRowData | null>
    removeRows: (rowIds: string[]) => void
    searchString: string
    setSearchString: (searchString: string) => void
  }
}

export interface GenericRowData extends Record<string, string> {
  rowId: string
}

export type CellType = Cell<GenericRowData, string>

export type EditMode = 'edit' | 'view'
