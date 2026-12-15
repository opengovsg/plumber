import type { IGlobalVariable } from '@plumber/types'

import HttpError from '@/errors/http'

export const verifyApiKey = async ($: IGlobalVariable): Promise<void> => {
  try {
    await $.http.get('/v1/templates?limit=1')
  } catch (error) {
    if (error instanceof HttpError && error.response?.status === 401) {
      throw new Error(
        'API key is invalid, please ensure you have copied the correct API key',
        { cause: error },
      )
    }

    throw error
  }
}
