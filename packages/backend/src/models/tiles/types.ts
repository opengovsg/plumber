import type { CreateEntityItem } from 'electrodb'

import type { DYNAMODB_DEFAULT_PAGINATION_CURSOR } from '@/apps/tiles/common/constants'

import type { TableRow } from './dynamodb/table-row/model'

export type TableRowItem = CreateEntityItem<typeof TableRow>

export type CreateRowInput = Pick<TableRowItem, 'tableId' | 'data'>

export interface CreateRowsInput {
  tableId: string
  dataArray: TableRowItem['data'][]
}

export type UpdateRowInput = Pick<TableRowItem, 'tableId' | 'rowId' | 'data'>

export type PatchRowInput = Pick<TableRowItem, 'tableId' | 'rowId'> & {
  patchData: {
    set?: TableRowItem['data']
    add?: TableRowItem['data']
    subtract?: TableRowItem['data']
  }
}

export interface DeleteRowsInput {
  tableId: string
  rowIds: string[]
}

export type TableRowOutput = Pick<TableRowItem, 'rowId' | 'data'>

export type TableRowOutputWithTimestamps = TableRowOutput & {
  createdAt: number
  updatedAt: number
}

export enum TableRowFilterOperator {
  Equals = 'equals',
  GreaterThan = 'gt',
  GreaterThanOrEquals = 'gte',
  LessThan = 'lt',
  LessThanOrEquals = 'lte',
  BeginsWith = 'begins',
  Contains = 'contains',
  IsEmpty = 'empty',
}

export interface TableRowFilter {
  columnId: string
  operator: TableRowFilterOperator
  value?: string
}

export type DatabaseType = 'pg' | 'ddb'

export type FirstMatchingRow = {
  rowId: string
  matchCount: number
}

export interface TableOperations {
  createTableRow(input: CreateRowInput): Promise<TableRowItem>
  createTableRows(input: CreateRowsInput): Promise<string[]>
  updateTableRow(input: UpdateRowInput): Promise<void>
  patchTableRow(input: PatchRowInput): Promise<TableRowItem>
  deleteTableRows(input: DeleteRowsInput): Promise<void>
  getTableRowCount({ tableId }: { tableId: string }): Promise<number>
  findFirstMatchingRow(params: {
    tableId: string
    filters?: TableRowFilter[]
    order?: 'asc' | 'desc'
    /** DynamoDB ignores this. See getTableRows. */
    orderByCreatedAt?: boolean
    scanLimit?: number
  }): Promise<FirstMatchingRow | null>
  getTableRows(params: {
    tableId: string
    columnIds?: string[]
    filters?: TableRowFilter[]
    order?: 'asc' | 'desc'
    /**
     * Tiles migrated from DynamoDB keep random UUID row IDs, so rowId order would shuffle them.
     * DynamoDB ignores this.
     */
    orderByCreatedAt?: boolean
    stringifiedCursor?: string | typeof DYNAMODB_DEFAULT_PAGINATION_CURSOR
    scanLimit?: number
    maxRows?: number
  }): Promise<{
    rows: TableRowOutput[]
    stringifiedCursor?: string | null
  }>
  getRawRowById(params: {
    tableId: string
    rowId: string
    columnIds?: string[]
    includeTimestamps?: boolean
  }): Promise<TableRowOutput | TableRowOutputWithTimestamps | null>

  createTable(tableId: string, columnIds: string[]): Promise<void>
  createTableColumns(tableId: string, columnIds: string[]): Promise<void>
  deleteTableColumns(tableId: string, columnIds: string[]): Promise<void>
}
