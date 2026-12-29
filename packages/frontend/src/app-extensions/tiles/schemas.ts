import { z } from 'zod'

export const tileParametersSchema = z.object({ tableId: z.string() })

export const tileLookupParametersSchema = tileParametersSchema.extend({
  filters: z
    .array(
      z.object({
        columnId: z.string(),
        operator: z.string(),
        value: z.coerce.string().catch('').default(''),
      }),
    )
    .catch([]),
})
