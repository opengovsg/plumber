import { z } from 'zod'

import { requireEnv } from './require-env'

const SES_FROM_ADDRESS_DOMAIN = '@plumber.gov.sg'

const sesFromAddressSchema = z
  .email()
  .refine((value) => value.endsWith(SES_FROM_ADDRESS_DOMAIN), {
    error: `must end with ${SES_FROM_ADDRESS_DOMAIN}`,
  })
  .refine((value) => value === value.toLowerCase(), {
    error: 'must be lowercase',
  })

// SES matches addresses case-insensitively, so it would not reject a mixed-case sender.
export const parseSesFromAddress = (value: string | undefined): string => {
  const result = sesFromAddressSchema.safeParse(
    requireEnv('SES_FROM_ADDRESS', value),
  )
  if (result.success === false) {
    throw new Error(
      `SES_FROM_ADDRESS is invalid: ${z.prettifyError(result.error)}`,
    )
  }

  return result.data
}
