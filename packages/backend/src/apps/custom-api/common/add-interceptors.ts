import type { AxiosInstance, AxiosResponse } from 'axios'

import HttpError from '@/errors/http'
import logger from '@/helpers/logger'

import { REDIRECT_STATUS_CODES } from './constants'
import { streamResponse } from './stream-response'

declare module 'axios' {
  interface AxiosRequestConfig {
    // Set only on the action's first request, so the followed hop's body still counts against its own deadline.
    skipRedirectBody?: boolean
  }
}

function isFollowedRedirect(response: AxiosResponse): boolean {
  return (
    response.config?.skipRedirectBody === true &&
    REDIRECT_STATUS_CODES.includes(response.status) &&
    Boolean(response.headers?.location)
  )
}

const addInterceptors = (httpClient: AxiosInstance): void => {
  httpClient.interceptors.response.use(
    async (response) => {
      if (response.data && typeof response.data.pipe === 'function') {
        // The action discards a followed redirect's body, so waiting for it could only time out.
        if (isFollowedRedirect(response)) {
          response.data.destroy()
          response.data = undefined

          return response
        }

        return await streamResponse(response)
      }

      return response
    },
    async (error) => {
      if (
        error.response?.data &&
        typeof error.response.data.pipe === 'function'
      ) {
        try {
          await streamResponse(error.response)
        } catch {
          logger.warn('Error processing error response stream:')
          // IMPORTANT: a destroyed stream is circular, so HttpError would throw on JSON.stringify.
          error.response.data = undefined
        }
      }

      throw new HttpError(error)
    },
  )
}

export default addInterceptors
