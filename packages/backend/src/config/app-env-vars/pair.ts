import { z } from 'zod'

const pairConfigSchema = z.object({
  assistantsApiBaseUrl: z.url({
    error: 'PAIR_ASSISTANTS_API_BASE_URL env var needs to be a URL',
  }),
})

export const pairConfig = Object.freeze(
  pairConfigSchema.parse({
    assistantsApiBaseUrl: process.env.PAIR_ASSISTANTS_API_BASE_URL,
  }),
)
