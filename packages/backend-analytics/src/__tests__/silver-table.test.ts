import { parquetMetadata, parquetReadObjects } from 'hyparquet'
import { describe, expect, it } from 'vitest'

import { buildSilverKey, encodeSilverTable } from '../silver-table'
import type { SilverRow, SilverTable } from '../silver-table'
import { flowTransferTable } from '../tables/flow-transfer'
import type { FlowTransferRow } from '../tables/flow-transfer'

const toArrayBuffer = (buffer: Buffer): ArrayBuffer =>
  buffer.buffer.slice(
    buffer.byteOffset,
    buffer.byteOffset + buffer.byteLength,
  ) as ArrayBuffer

const rows: FlowTransferRow[] = [
  {
    transfer_id: 'transfer-1',
    flow_id: 'flow-1',
    old_owner_user_id: 'user-old',
    new_owner_user_id: 'user-new',
    status: 'approved',
    created_at: new Date('2026-10-01T02:00:00.000Z'),
    updated_at: new Date('2026-10-02T03:00:00.000Z'),
  },
  {
    transfer_id: 'transfer-2',
    flow_id: 'flow-2',
    old_owner_user_id: 'user-a',
    new_owner_user_id: 'user-b',
    status: 'pending',
    created_at: new Date('2026-10-05T00:00:00.000Z'),
    updated_at: new Date('2026-10-05T00:00:00.000Z'),
  },
]

describe(encodeSilverTable, () => {
  it('reads back the same rows it wrote', async () => {
    const file = toArrayBuffer(encodeSilverTable(flowTransferTable, rows))

    const readBack = await parquetReadObjects({ file })

    expect(readBack).toHaveLength(rows.length)
    expect(readBack[0]).toStrictEqual(rows[0])
    expect(readBack[1]).toStrictEqual(rows[1])
  })

  it('writes every declared column with its type when there are no rows', () => {
    const file = toArrayBuffer(encodeSilverTable(flowTransferTable, []))

    const metadata = parquetMetadata(file)

    expect(Number(metadata.num_rows)).toBe(0)
    expect(metadata.schema.slice(1).map((column) => column.name)).toStrictEqual(
      Object.keys(flowTransferTable.columns),
    )
    const createdAt = metadata.schema.find((c) => c.name === 'created_at')
    expect(createdAt?.converted_type).toBe('TIMESTAMP_MILLIS')
  })

  it('marks timestamps as UTC instants', () => {
    const file = toArrayBuffer(encodeSilverTable(flowTransferTable, rows))

    const createdAt = parquetMetadata(file).schema.find(
      (c) => c.name === 'created_at',
    )

    expect(createdAt?.logical_type).toStrictEqual({
      type: 'TIMESTAMP',
      isAdjustedToUTC: true,
      unit: 'MILLIS',
    })
  })

  it('writes integers, booleans and nulls', async () => {
    interface MixedRow extends SilverRow {
      id: string
      count: number | null
      flag: boolean | null
    }

    const mixedTable: SilverTable<MixedRow> = {
      name: 'mixed',
      columns: { id: 'STRING', count: 'INT64', flag: 'BOOLEAN' },
      fetchRows: async () => [],
    }

    const mixedRows: MixedRow[] = [
      { id: 'a', count: 3, flag: true },
      { id: 'b', count: null, flag: null },
    ]

    const readBack = await parquetReadObjects({
      file: toArrayBuffer(encodeSilverTable(mixedTable, mixedRows)),
    })

    expect(readBack).toStrictEqual([
      { id: 'a', count: 3n, flag: true },
      { id: 'b', count: null, flag: null },
    ])
  })
})

describe(buildSilverKey, () => {
  it('writes one fixed file per table under silver/', () => {
    expect(buildSilverKey('flow_transfer')).toBe(
      'silver/flow_transfer/current.parquet',
    )
  })
})
