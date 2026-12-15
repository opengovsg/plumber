import { z } from 'zod'

export const authDataSchema = z.object({
  apiKey: z
    .string()
    .trim()
    .min(1, 'Enter the API key from Pair')
    .max(256, 'This API key is too long'),
})

export const connectedAuthDataSchema = authDataSchema.extend({
  assistantId: z.string().min(1),
  outputFieldsLastModified: z.string().nullable(),
})

export type ConnectedAuthData = z.infer<typeof connectedAuthDataSchema>
