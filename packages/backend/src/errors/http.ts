import type { IJSONObject } from '@plumber/types'
import type {
  AxiosError,
  AxiosResponse,
  InternalAxiosRequestConfig,
} from 'axios'
import get from 'lodash.get'

import {
  getRetryAfterDelayInMs,
  parseRetryAfter,
} from '@/helpers/parse-retry-after-to-ms'
import type { RetryAfter } from '@/helpers/parse-retry-after-to-ms'

import BaseError from './base'

// error.response is only present on AxiosError when the server actually
// replied, so status/statusText/config can genuinely be absent here.
type SanitisedAxiosResponse = Omit<
  AxiosResponse,
  'status' | 'statusText' | 'config' | 'headers'
> & {
  status?: number
  statusText?: string
  // Readonly because `retryAfter` is parsed from it. Change it with `setRetryAfter`.
  headers: Readonly<AxiosResponse['headers']>
  config?: SanitisedRequestConfig
}

export type SanitisedRequestConfig = Pick<
  InternalAxiosRequestConfig,
  'method' | 'url' | 'baseURL'
>

function toOrigin(url: string): string | undefined {
  try {
    return new URL(url).origin
  } catch {
    return undefined
  }
}

// Absolute URLs come from users (e.g. custom API), so their paths can hold secrets.
function sanitiseUrl(url: string): string {
  return toOrigin(url) ?? url.split(/[?#]/)[0]
}

/**
 * Logged errors must not leak request bodies or credentials (e.g. the Telegram
 * bot token in `baseURL`).
 */
function sanitiseRequestConfig(
  config: InternalAxiosRequestConfig | undefined,
): SanitisedRequestConfig | undefined {
  if (!config) {
    return undefined
  }
  return {
    method: config.method,
    url:
      config.url === undefined || config.urlWasAbsolute === true
        ? undefined
        : sanitiseUrl(config.url),
    baseURL:
      config.baseURL === undefined ? undefined : toOrigin(config.baseURL),
  }
}

const RETRY_AFTER_LIMIT_MS = 12 * 60 * 60 * 1000 // 12 hours
const RETRIABLE_ERROR_SUBSTRINGS = ['ETIMEDOUT', 'ECONNRESET']

const RETRIABLE_STATUS_CODES = new Set([
  504,
  429, // Some 429s may not have Retry-After
])

export type HttpRetryInfo =
  | { retriable: true; delayInMs: number | 'default' }
  // A wait over the limit fails at once instead of falling back to the status.
  | { retriable: false; reason: 'retry-after-too-long'; retryAfterMs: number }
  | { retriable: false; reason: 'not-retriable' }

export default class HttpError extends BaseError {
  response: SanitisedAxiosResponse
  code?: string
  resolvedIp?: string
  private retryAfter: RetryAfter | null

  constructor(error: AxiosError) {
    const computedError =
      (error.response?.data as IJSONObject) || (error.message as string)

    super(computedError)

    //
    // Only preserve selected headers to avoid storing sensitive data.
    //
    const headers: Record<string, string> = {}

    if (error.response?.headers?.['retry-after']) {
      headers['retry-after'] = error.response?.headers?.['retry-after']
    }

    // remove unnecessary info and circular reference when logging
    this.response = {
      data: error.response?.data,
      status: error.response?.status,
      statusText: error.response?.statusText,
      config: sanitiseRequestConfig(error.config),
      headers,
    }

    // Pass code along
    this.code = error.code

    // add resolved ip for debugging
    this.resolvedIp = error.request?.socket?.remoteAddress

    this.retryAfter = parseRetryAfter(headers['retry-after'])
  }

  /**
   * Lets an app's `requestErrorHandler` change the wait (e.g. Telegram adds a
   * buffer) without leaving `retryAfter` stale.
   */
  setRetryAfter(retryAfter: string): void {
    this.response.headers = {
      ...this.response.headers,
      'retry-after': retryAfter,
    }
    this.retryAfter = parseRetryAfter(retryAfter)
  }

  /**
   * Call when deciding the retry, so time spent recording the failed step
   * does not lengthen the wait for a Retry-After date.
   */
  getRetryInfo(): HttpRetryInfo {
    const retryAfterMs =
      this.retryAfter === null ? null : getRetryAfterDelayInMs(this.retryAfter)

    if (retryAfterMs !== null) {
      return retryAfterMs <= RETRY_AFTER_LIMIT_MS
        ? { retriable: true, delayInMs: retryAfterMs }
        : { retriable: false, reason: 'retry-after-too-long', retryAfterMs }
    }

    const { status } = this.response

    if (status !== undefined && RETRIABLE_STATUS_CODES.has(status)) {
      return { retriable: true, delayInMs: 'default' }
    }

    const errorString = JSON.stringify(get(this, 'details.error', ''))

    if (
      RETRIABLE_ERROR_SUBSTRINGS.some((substring) =>
        errorString.includes(substring),
      )
    ) {
      return { retriable: true, delayInMs: 'default' }
    }

    return { retriable: false, reason: 'not-retriable' }
  }
}

// axios also sets codes like ERR_CANCELED for requests Plumber failed to send, which are Plumber bugs.
const NETWORK_ERROR_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ECONNABORTED',
  'ETIMEDOUT',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EPIPE',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EPROTO',
  'CERT_HAS_EXPIRED',
])

export function isNetworkErrorCode(code: unknown): boolean {
  return typeof code === 'string' && NETWORK_ERROR_CODES.has(code)
}

export function isNetworkError(error: HttpError): boolean {
  return error.response.status === undefined && isNetworkErrorCode(error.code)
}
