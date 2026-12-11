import { IGlobalVariable, IRawAction } from '@plumber/types'
import type { AxiosRequestConfig } from 'axios'
import { ZodError } from 'zod'
import { fromZodError } from 'zod-validation-error'

import HttpError from '@/errors/http'
import StepError, { GenericSolution } from '@/errors/step'
import Step from '@/models/step'

import addInterceptors from '../../common/add-interceptors'
import {
  CUSTOM_API_TIMEOUT,
  DISALLOWED_IP_RESOLVED_ERROR,
  INVALID_PROTOCOL_ERROR,
  INVALID_URL_ERROR,
  RECURSIVE_WEBHOOK_ERROR,
  REDIRECT_STATUS_CODES,
} from '../../common/constants'
import {
  DISALLOWED_HEADERS_SOLUTION,
  getDisallowedHeadersError,
} from '../../common/framing-headers'
import { safeAxiosLookup } from '../../common/ip-resolver'
import {
  getStaticSensitiveHeaderKeys,
  SENSITIVE_HEADERS_ERROR,
  SENSITIVE_HEADERS_SOLUTION,
} from '../../common/sensitive-headers'
import { INTERRUPTED_BODY_MESSAGE } from '../../common/stream-response'
import { requestSchema } from './schema'

type TMethod = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'

const getTimeoutMessage = (timeout: number) =>
  `timeout of ${timeout}ms exceeded`

// IMPORTANT: axios `timeout` stops once headers arrive. Without this, a stalled body pins the worker.
async function requestWithDeadline(
  $: IGlobalVariable,
  config: AxiosRequestConfig,
  timeout: number,
) {
  const deadline = new AbortController()
  // axios treats a timeout of 0 as no timeout, so only arm the timer for positive values.
  const timer =
    timeout > 0 ? setTimeout(() => deadline.abort(), timeout) : undefined
  try {
    return await $.http.request({ ...config, timeout, signal: deadline.signal })
  } catch (err) {
    if (deadline.signal.aborted === true) {
      // A status error already carries Retry-After, so a slow 429 body must still retry.
      if (err instanceof HttpError && err.response?.status !== undefined) {
        throw err
      }
      throw new Error(getTimeoutMessage(timeout))
    }
    throw err
  } finally {
    clearTimeout(timer)
  }
}

// Live runs strip these headers instead, so existing pipes keep running.
function throwIfDisallowedHeaders($: IGlobalVariable) {
  const rows = $.step.parameters.customHeaders
  const stepHeaderNames = Array.isArray(rows)
    ? rows
        .map((row: { key?: string | null }) => row?.key?.trim() ?? '')
        // requestSchema reports empty keys with its own error.
        .filter((key: string) => key !== '')
    : []
  const connectionHeaders = $.auth?.data?.headers
  const connectionHeaderNames =
    connectionHeaders && typeof connectionHeaders === 'object'
      ? Object.keys(connectionHeaders)
      : []
  const disallowedHeadersError = getDisallowedHeadersError([
    ...stepHeaderNames,
    ...connectionHeaderNames,
  ])

  if (!disallowedHeadersError) {
    return
  }

  throw new StepError({
    name: disallowedHeadersError,
    solution: DISALLOWED_HEADERS_SOLUTION,
    kind: 'config',
  })
}

async function throwIfStaticSensitiveHeaders($: IGlobalVariable) {
  // Read stored parameters so we can tell static secrets from step variables.
  // By the time testRun/run runs, $.step.parameters is already substituted.
  const step = await Step.query().findById($.step.id).throwIfNotFound()
  const rawHeaders =
    step.parameters?.customHeaders ?? $.step.parameters?.customHeaders
  const sensitiveKeys = getStaticSensitiveHeaderKeys(rawHeaders)

  if (sensitiveKeys.length === 0) {
    return
  }

  const headerList = sensitiveKeys.map((key) => `"${key}"`).join(', ')
  throw new StepError({
    name: `${SENSITIVE_HEADERS_ERROR}: ${headerList}`,
    solution: SENSITIVE_HEADERS_SOLUTION,
    kind: 'config',
  })
}

// HttpError always sets `response`, so only a missing status shows the request got no reply.
function describeRequestFailure(
  err: Error,
  httpError: HttpError | undefined,
): { name: string; solution: string } {
  // Node rejects the header name before sending, so the URL is not at fault.
  if (httpError?.code === 'ERR_INVALID_HTTP_TOKEN') {
    return {
      name: `Invalid custom header: ${httpError.message}`,
      solution:
        'Remove spaces and special characters from your custom header names.',
    }
  }
  if (httpError && httpError.response.status === undefined) {
    return {
      name: `Could not reach the URL: ${httpError.message}`,
      solution:
        'Check that the URL is spelled correctly, is reachable from the internet and uses a valid HTTPS certificate.',
    }
  }
  return {
    name: `Status code: ${
      httpError
        ? `${httpError.response.status} (${httpError.response.statusText})`
        : err.message
    } `,
    solution: 'Check your custom app based on the status code and retry again.',
  }
}

async function run($: IGlobalVariable) {
  const method = $.step.parameters.method as TMethod
  const url = $.step.parameters.url as string

  // Check if the step has an admin override for the timeout
  // There may be certain custom apis that need more time to respond
  // for e.g., Google Apps Script API which can run for up to 360 seconds
  const step = await Step.query().findById($.step.id).throwIfNotFound()
  const customTimeoutRaw = step.config?.adminOverride?.customApiTimeout
  const timeout =
    typeof customTimeoutRaw === 'number' ? customTimeoutRaw : CUSTOM_API_TIMEOUT

  try {
    const parsedS = requestSchema.parse($.step.parameters)
    const { customHeaders, data: parsedData } = parsedS

    addInterceptors($.http)

    let response = await requestWithDeadline(
      $,
      {
        url,
        method,
        data: parsedData,
        maxRedirects: 0,
        headers: customHeaders,
        // Prevent calling of internal IPs, e.g. aws metadata endpoint
        lookup: safeAxiosLookup,
        //  overwriting this to allow redirects to resolve
        validateStatus: (status: number) =>
          (status >= 200 && status < 300) ||
          REDIRECT_STATUS_CODES.includes(status),
        // stream the response for custom api to protect against gzip bombs
        responseType: 'stream',
        skipRedirectBody: true,
      },
      timeout,
    )

    if (!response) {
      throw new Error('No response returned')
    }

    /**
     * We handle redirects here manually so we could apply the same request interceptors
     * i.e. checking if url is recursive or resolves to internal ip
     * this means that we allow for only one hop of redirect
     */
    if (REDIRECT_STATUS_CODES.includes(response.status)) {
      if (!response.headers?.location) {
        throw new StepError({
          name: 'Status code: No location header ',
          solution:
            'Check your custom app based on the status code and retry again.',
          kind: 'config',
        })
      }

      // ref: https://github.com/follow-redirects/follow-redirects/blob/21ef28a544c5e57f4c34b8476d75f2144609a1eb/index.js#L442
      // if redirect method is GET, we need to delete the content-type header
      // and drop body
      // technically content-length header should also be dropped, but we dont set it
      // manually
      const redirectMethod =
        response.status === 301 || response.status === 302 ? 'GET' : method

      const redirectHeaders = customHeaders ? { ...customHeaders } : {}
      if (redirectMethod === 'GET' && redirectHeaders) {
        delete redirectHeaders['content-type']
        delete redirectHeaders['Content-Type']
      }

      response = await requestWithDeadline(
        $,
        {
          url: response.headers.location,
          method: redirectMethod,
          // Only include data if the redirect method is not GET
          ...(redirectMethod !== 'GET' && { data: parsedData }),
          headers: redirectHeaders,
          // Prevent calling of internal IPs, e.g. aws metadata endpoint
          lookup: safeAxiosLookup,
          maxRedirects: 0,
          // stream the response for custom api to protect against gzip bombs
          responseType: 'stream',
        },
        timeout,
      )
    }

    let responseData = response.data

    if (typeof response.data === 'string') {
      responseData = response.data.replaceAll('\u0000', '')
    }

    $.setActionItem({ raw: { data: responseData } })
  } catch (err) {
    if (err instanceof StepError) {
      throw err
    }

    if (err instanceof ZodError) {
      const firstError = fromZodError(err).details[0]
      throw new StepError({
        name: `${firstError.message}`,
        solution: GenericSolution.ReconfigureInvalidField,
        kind: 'config',
      })
    }

    if (!(err instanceof Error)) {
      throw err
    }

    if (err.message === RECURSIVE_WEBHOOK_ERROR) {
      throw new StepError({
        name: RECURSIVE_WEBHOOK_ERROR,
        solution: 'Ensure that you are not redirecting back to a plumber URL.',
        kind: 'config',
      })
    }

    if (
      [
        DISALLOWED_IP_RESOLVED_ERROR,
        INVALID_URL_ERROR,
        INVALID_PROTOCOL_ERROR,
      ].includes(err.message)
    ) {
      throw new StepError({
        name: err.message,
        solution: 'If you think this is a mistake, please contact us.',
        kind: 'config',
      })
    }

    const httpError = err instanceof HttpError ? err : undefined

    if (err.message === getTimeoutMessage(timeout)) {
      throw new StepError({
        name: `HTTP request exceeded timeout of ${timeout / 1000}s`,
        solution: 'The request took too long to respond.',
        kind: 'config',
        cause: httpError,
      })
    }

    if (err.message === INTERRUPTED_BODY_MESSAGE) {
      throw new StepError({
        name: INTERRUPTED_BODY_MESSAGE,
        solution:
          'Check that your server finishes sending the response, and retry.',
        kind: 'config',
        cause: httpError,
      })
    }

    // The user owns the endpoint, so every HTTP failure is theirs, even a retriable 429 or 504.
    throw new StepError({
      ...describeRequestFailure(err, httpError),
      kind: httpError ? 'config' : 'internal',
      cause: httpError,
    })
  }
}

const action: IRawAction = {
  name: 'Make a HTTP request',
  key: 'httpRequest',
  description: 'Makes a custom HTTP request of any method and body',
  arguments: [
    {
      label: 'Method',
      key: 'method',
      type: 'dropdown' as const,
      required: true,
      description: `The HTTP method we'll use to perform the request.`,
      value: 'GET',
      showOptionValue: false,
      options: [
        { label: 'DELETE', value: 'DELETE' },
        { label: 'GET', value: 'GET' },
        { label: 'PATCH', value: 'PATCH' },
        { label: 'POST', value: 'POST' },
        { label: 'PUT', value: 'PUT' },
      ],
    },
    {
      label: 'URL',
      key: 'url',
      type: 'string' as const,
      required: true,
      description:
        'Any URL with a querystring will be re-encoded properly. Plumber URLs (e.g. https://plumber.gov.sg/webhooks/...) are prohibited.',
      variables: true,
    },
    {
      label: 'Custom Headers',
      key: 'customHeaders',
      type: 'multirow-multicol' as const,
      required: false,
      description: 'Add custom headers here.',
      variables: true,
      addRowButtonText: 'Add',
      subFields: [
        {
          placeholder: 'Key',
          key: 'key',
          type: 'string' as const,
          required: true,
          variables: false,
          customStyle: { flex: 2 },
        },
        {
          placeholder: 'Value',
          key: 'value',
          type: 'string' as const,
          required: true,
          variables: true,
          customStyle: { flex: 3, minWidth: 0, maxWidth: '60%' },
        },
      ],
    },
    {
      label: 'Data',
      key: 'data',
      type: 'string' as const,
      required: false,
      description: 'Place raw JSON data here.',
      variables: true,
    },
  ],

  preprocessVariable(parameterKey: string, variableValue: unknown) {
    if (parameterKey === 'data' && typeof variableValue === 'string') {
      // check if the variable is a valid JSON
      if (variableValue.startsWith('{') || variableValue.endsWith('}')) {
        try {
          JSON.parse(variableValue as string)
          // its a valid JSON, don't need to do anything extra
          return variableValue
        } catch {
          // not a valid JSON, remove the " from the start and end of the string
          return JSON.stringify(variableValue).slice(1, -1)
        }
      }
      // NOTE: this removes the " from the start and end of the string
      // as it is already added in the user input
      // when user forms the JSON on the frontend:
      // {"key": "<variable>"}
      return JSON.stringify(variableValue).slice(1, -1)
    }
    return variableValue
  },

  async testRun($) {
    throwIfDisallowedHeaders($)
    await throwIfStaticSensitiveHeaders($)
    return run($)
  },

  run,
}

export default action
