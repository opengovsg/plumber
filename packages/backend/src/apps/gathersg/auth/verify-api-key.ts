import type { IGlobalVariable } from '@plumber/types'

import HttpError from '@/errors/http'

export const verifyApiKey = async ($: IGlobalVariable): Promise<void> => {
  try {
    await $.http.post('/cases/search', {
      page: 1,
      size: 0,
    })
  } catch (error) {
    if (error instanceof HttpError && error.response?.status === 401) {
      throw new Error(
        'API key is invalid, please ensure you have copied the correct API key',
        { cause: error },
      )
    } else if (error instanceof HttpError && error.response?.status === 403) {
      throw new Error(
        'Please check that you have the correct permissions to access the Ownself Gather API e.g. view, update or tag cases',
        { cause: error },
      )
    }

    throw error
  }
}
