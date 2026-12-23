import type {
  ITableCollaborator,
  ITableColumnMetadata,
  ITableRow,
} from '@plumber/types'
import type { MutableRefObject } from 'react'
import React, {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'

import type { DatabaseType } from '@/graphql/__generated__/graphql'

import { flattenRows } from '../helpers/flatten-rows'
import type { EditMode, GenericRowData } from '../types'

interface TableContextProps {
  tableId: string
  tableName: string
  databaseType: DatabaseType
  flattenedData: GenericRowData[]
  tableColumns: ITableColumnMetadata[]
  filteredDataRef: MutableRefObject<GenericRowData[]>
  allDataRef: MutableRefObject<GenericRowData[]>
  mode: EditMode
  setMode: (mode: EditMode) => void
  hasEditPermission: boolean
  isPasswordProtected?: boolean
  viewOnlyKey?: string
  collaborators?: ITableCollaborator[]
  role?: string
  isMigrating: boolean
  isFetching: boolean
  isThroughputError: boolean
  refetch: () => Promise<void>
}

const TableContext = createContext<TableContextProps | undefined>(undefined)

export const useTableContext = () => {
  const context = useContext(TableContext)

  if (!context) {
    throw new Error(
      'useTableContext must be used within a TableContextProvider',
    )
  }

  return context
}

interface TableContextProviderProps {
  tableId: string
  tableName: string
  databaseType: DatabaseType
  tableColumns: ITableColumnMetadata[]
  tableRows: ITableRow[]
  children: React.ReactNode
  isPasswordProtected?: boolean
  viewOnlyKey?: string
  collaborators?: ITableCollaborator[]
  // If null, the tile is accessed by a shareable link
  role?: string
  isMigrating?: boolean
  isFetching: boolean
  isThroughputError: boolean
  refetch: () => Promise<void>
}

export const TableContextProvider = ({
  tableId,
  tableName,
  databaseType,
  tableColumns,
  tableRows,
  children,
  isPasswordProtected,
  viewOnlyKey,
  collaborators,
  role,
  isMigrating = false,
  isFetching,
  isThroughputError,
  refetch,
}: TableContextProviderProps) => {
  const flattenedData = useMemo(() => flattenRows(tableRows), [tableRows])
  const filteredDataRef = useRef<GenericRowData[]>([])
  const allDataRef = useRef<GenericRowData[]>(flattenedData)
  const hasEditPermission =
    (role === 'editor' || role === 'owner') && !isMigrating

  const [mode, setMode] = useState<EditMode>(
    hasEditPermission ? 'edit' : 'view',
  )

  useEffect(() => {
    setMode(hasEditPermission ? 'edit' : 'view')
  }, [hasEditPermission])

  return (
    <TableContext.Provider
      value={{
        tableId,
        tableName,
        databaseType,
        flattenedData,
        tableColumns,
        allDataRef,
        filteredDataRef,
        mode,
        setMode,
        hasEditPermission,
        isPasswordProtected,
        viewOnlyKey,
        collaborators,
        role,
        isMigrating,
        isFetching,
        isThroughputError,
        refetch,
      }}
    >
      {children}
    </TableContext.Provider>
  )
}
