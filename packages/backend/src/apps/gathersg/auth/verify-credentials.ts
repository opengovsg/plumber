import type { IGlobalVariable } from '@plumber/types'
import { ZodError } from 'zod'
import { fromZodError } from 'zod-validation-error'

import type { AuthData } from './auth-data'
import { validateAuthData } from './auth-data'
import { verifyApiKey } from './verify-api-key'

const verifyCredentials = async ($: IGlobalVariable) => {
  try {
    const authData: AuthData = validateAuthData($)
    await verifyApiKey($)
    await $.auth.set({
      screenName: authData.screenName,
    })
  } catch (error) {
    if (error instanceof ZodError) {
      // Auth data validation failed: throws message from first error
      throw new TypeError(fromZodError(error).details[0].message, {
        cause: error,
      })
    }

    throw error
  }
}

export default verifyCredentials
