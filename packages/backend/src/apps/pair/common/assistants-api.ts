import type { IGlobalVariable, IJSONObject } from '@plumber/types'
import type { AxiosRequestConfig } from 'axios'
import { z } from 'zod'

import { pairConfig } from '@/config/app-env-vars/pair'
import HttpError from '@/errors/http'
import { parseRetryAfterToMs } from '@/helpers/parse-retry-after-to-ms'

// IMPORTANT: Pair stops every call at 90s, and sends its headers at 45s. axios
// `timeout` stops counting once headers arrive, so only the abort deadline
// bounds a slow body.
export const PAIR_REQUEST_DEADLINE_MS = 120_000

export const PAIR_ERROR_CODES = [
  'UNAUTHORIZED',
  'API_KEY_EXPIRED',
  'API_DISABLED',
  'INPUT_TOO_LONG',
  'OUTPUT_SCHEMA_MISMATCH',
  'OUTPUT_TOO_LONG',
  'RATE_LIMITED',
  'TIMEOUT',
  'INTERNAL',
] as const

export type PairErrorCode = (typeof PAIR_ERROR_CODES)[number]

const pairErrorBodySchema = z.object({
  code: z.enum(PAIR_ERROR_CODES),
  message: z.string(),
})

// Plumber shows the name as the connection label, which holds 128 characters.
const MAX_ASSISTANT_NAME_LENGTH = 128

const assistantSchema = z.object({
  id: z.string().min(1),
  name: z
    .string()
    .trim()
    .min(1)
    .transform((name) => name.slice(0, MAX_ASSISTANT_NAME_LENGTH)),
  outputFieldsLastModified: z.string().nullable(),
})

export type PairAssistant = z.infer<typeof assistantSchema>

const invokeResponseSchema = z.object({
  invocationId: z.string(),
  output: z.record(z.string(), z.json()),
})

export type PairInvokeResponse = {
  invocationId: string
  output: IJSONObject
}

export type PairApiFailure =
  | {
      type: 'pair-error'
      code: PairErrorCode
      message: string
      retryAfterMs: number | null
    }
  // A response without a Pair error code, e.g. a 400 for a blank input, or a
  // proxy blocking an IP that Pair has not allowlisted.
  | { type: 'http-error'; status: number }
  // No response at all, including Plumber giving up at the deadline.
  | { type: 'network-error' }
  | { type: 'unexpected-body' }

export type PairApiResult<T> =
  | { ok: true; data: T }
  | { ok: false; failure: PairApiFailure }

const toFailure = (error: HttpError): PairApiFailure => {
  const { status, data, headers } = error.response

  if (status === undefined) {
    return { type: 'network-error' }
  }

  const errorBody = pairErrorBodySchema.safeParse(data)

  if (errorBody.success === false) {
    return { type: 'http-error', status }
  }

  return {
    type: 'pair-error',
    code: errorBody.data.code,
    message: errorBody.data.message,
    retryAfterMs: parseRetryAfterToMs(headers['retry-after']),
  }
}

const request = async (
  $: IGlobalVariable,
  apiKey: string,
  config: AxiosRequestConfig,
): Promise<PairApiResult<unknown>> => {
  const deadline = new AbortController()
  const timer = setTimeout(() => deadline.abort(), PAIR_REQUEST_DEADLINE_MS)

  try {
    const response = await $.http.request({
      ...config,
      baseURL: pairConfig.assistantsApiBaseUrl,
      headers: { Authorization: `Bearer ${apiKey}` },
      timeout: PAIR_REQUEST_DEADLINE_MS,
      signal: deadline.signal,
    })

    return { ok: true, data: response.data }
  } catch (error) {
    if (error instanceof HttpError) {
      return { ok: false, failure: toFailure(error) }
    }

    if (deadline.signal.aborted === true) {
      return { ok: false, failure: { type: 'network-error' } }
    }

    throw error
  } finally {
    clearTimeout(timer)
  }
}

export const getAssistant = async (
  $: IGlobalVariable,
  apiKey: string,
): Promise<PairApiResult<PairAssistant>> => {
  const result = await request($, apiKey, { method: 'GET', url: '/assistant' })

  if (result.ok === false) {
    return result
  }

  const assistant = assistantSchema.safeParse(result.data)

  return assistant.success === true
    ? { ok: true, data: assistant.data }
    : { ok: false, failure: { type: 'unexpected-body' } }
}

export const invokeAssistant = async (
  $: IGlobalVariable,
  {
    apiKey,
    assistantId,
    input,
  }: { apiKey: string; assistantId: string; input: string },
): Promise<PairApiResult<PairInvokeResponse>> => {
  const result = await request($, apiKey, {
    method: 'POST',
    url: '/assistants/:assistantId/invoke',
    urlPathParams: { assistantId },
    data: { input },
  })

  if (result.ok === false) {
    return result
  }

  // A call that runs past 45s fails under HTTP 200, so the body decides.
  const errorBody = pairErrorBodySchema.safeParse(result.data)

  if (errorBody.success === true) {
    return {
      ok: false,
      failure: {
        type: 'pair-error',
        code: errorBody.data.code,
        message: errorBody.data.message,
        retryAfterMs: null,
      },
    }
  }

  const response = invokeResponseSchema.safeParse(result.data)

  return response.success === true
    ? {
        ok: true,
        data: {
          invocationId: response.data.invocationId,
          output: response.data.output as IJSONObject,
        },
      }
    : { ok: false, failure: { type: 'unexpected-body' } }
}
