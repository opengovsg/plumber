import { parquetWriteBuffer } from 'hyparquet-writer'
import type { SchemaElement } from 'hyparquet-writer'
import type { Knex } from 'knex'

export type SilverColumnType = 'STRING' | 'TIMESTAMP' | 'INT64' | 'BOOLEAN'

export type SilverRow = Record<string, string | Date | number | boolean | null>

// Explicit types keep the schema stable when a column is all null.
export type ParquetColumns<Row extends SilverRow> = {
  [K in keyof Row & string]: SilverColumnType
}

export interface SilverTable<Row extends SilverRow> {
  name: string
  columns: ParquetColumns<Row>
  fetchRows: (db: Knex) => Promise<Row[]>
}

export const SILVER_PREFIX = 'silver/'
export const BRONZE_PREFIX = 'bronze/'

const COLUMN_SCHEMA: Record<SilverColumnType, Omit<SchemaElement, 'name'>> = {
  // oxlint-disable-next-line unicorn/text-encoding-identifier-case -- 'UTF8' is a Parquet ConvertedType value, not a text encoding name
  STRING: { type: 'BYTE_ARRAY', converted_type: 'UTF8' },
  // The UTC flag makes every engine read an instant. DuckDB reads a bare TIMESTAMP_MILLIS as local time.
  TIMESTAMP: {
    type: 'INT64',
    converted_type: 'TIMESTAMP_MILLIS',
    logical_type: { type: 'TIMESTAMP', isAdjustedToUTC: true, unit: 'MILLIS' },
  },
  INT64: { type: 'INT64' },
  BOOLEAN: { type: 'BOOLEAN' },
}

export function buildSilverKey(tableName: string): string {
  return `${SILVER_PREFIX}${tableName}/current.parquet`
}

// Flat under the table folder, because the PostHog source pattern silver/*/*.parquet matches one level.
// A day too large for one file spreads over part files.
export function buildSilverDayKey(
  tableName: string,
  day: string,
  part?: number,
): string {
  const suffix = part === undefined ? '' : `.part-${part}`

  return `${SILVER_PREFIX}${tableName}/day=${day}${suffix}.parquet`
}

// One file per Singapore day. A rerun of a day overwrites its file.
export function buildBronzeDayKey(tableName: string, day: string): string {
  return `${BRONZE_PREFIX}${tableName}/day=${day}/current.parquet`
}

function toParquetValue(
  type: SilverColumnType,
  value: SilverRow[string],
): SilverRow[string] | bigint {
  if (type === 'INT64' && typeof value === 'number') {
    return BigInt(value)
  }

  return value
}

export function encodeSilverTable<Row extends SilverRow>(
  table: Pick<SilverTable<Row>, 'columns'>,
  rows: Row[],
): Buffer {
  return encodeParquet(table.columns, rows)
}

export interface EncodeParquetOptions<Row extends SilverRow> {
  // Smaller groups let a reader skip more rows on a filter, using each group's min and max.
  rowGroupSize?: number
  // A bloom filter lets a reader skip a group that cannot hold an exact value.
  bloomFilterColumns?: (keyof Row & string)[]
}

export function encodeParquet<Row extends SilverRow>(
  parquetColumns: ParquetColumns<Row>,
  rows: Row[],
  { rowGroupSize, bloomFilterColumns = [] }: EncodeParquetOptions<Row> = {},
): Buffer {
  const columns = Object.entries(parquetColumns) as [string, SilverColumnType][]

  const schema: SchemaElement[] = [
    { name: 'root', num_children: columns.length },
    ...columns.map(([name, type]) => ({
      name,
      repetition_type: 'OPTIONAL' as const,
      ...COLUMN_SCHEMA[type],
    })),
  ]

  const bloomColumns = new Set<string>(bloomFilterColumns)

  const columnData = columns.map(([name, type]) => ({
    name,
    data: rows.map((row) => toParquetValue(type, row[name])),
    ...(bloomColumns.has(name) && { bloomFilter: true }),
  }))

  return Buffer.from(
    parquetWriteBuffer({
      columnData,
      schema,
      ...(rowGroupSize && { rowGroupSize }),
    }),
  )
}
