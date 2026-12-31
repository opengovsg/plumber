import { z } from 'zod'

export const tableParametersSchema = z.object({
  fileId: z.string(),
  tableId: z.string(),
})

export const tableLookupParametersSchema = tableParametersSchema.extend({
  filters: z
    .array(
      z
        .object({
          lookupColumn: z.string(),
          lookupValue: z.coerce.string().catch('').default(''),
        })
        // Excel lookups only match equal values. A blank value finds empty cells.
        .transform(({ lookupColumn, lookupValue }) => ({
          column: lookupColumn,
          operator: lookupValue === '' ? 'empty' : 'equals',
          value: lookupValue,
        })),
    )
    .catch([]),
})
