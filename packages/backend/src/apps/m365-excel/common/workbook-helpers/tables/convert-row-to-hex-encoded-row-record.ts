import z from 'zod'

export const hexEncodedRowRecordSchema = z.record(
  z.string().regex(/[\da-f]/iu),
  z.object({
    value: z.string(),
    columnName: z.string(),
  }),
)

export type HexEncodedRowRecord = z.infer<typeof hexEncodedRowRecordSchema>

export const convertRowToHexEncodedRowRecord = (args: {
  row: string[]
  columns: string[]
  includeColumnName?: boolean
}): HexEncodedRowRecord => {
  const { row, columns } = args
  const result: HexEncodedRowRecord = Object.create(null)

  for (const [cellIndex, cell] of row.entries()) {
    const cellColumnName = columns[cellIndex]
    const hexEncodedColumnName = Buffer.from(cellColumnName).toString('hex')

    result[hexEncodedColumnName] = {
      value: cell,
      columnName: cellColumnName,
    }
  }

  return result
}

export const hexEncodedRowObjectSchema = z.record(
  z.string().regex(/[\da-f]/iu),
  z.string(),
)

export type HexEncodedRowObject = z.infer<typeof hexEncodedRowObjectSchema>

export const convertRowToHexKeyedObject = (args: {
  row: string[]
  columns: string[]
}): HexEncodedRowObject => {
  const { row, columns } = args
  const result: HexEncodedRowObject = Object.create(null)

  for (const [cellIndex, cell] of row.entries()) {
    const cellColumnName = columns[cellIndex]
    const hexEncodedColumnName = Buffer.from(cellColumnName).toString('hex')

    result[hexEncodedColumnName] = cell
  }

  return result
}
