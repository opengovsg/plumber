import type { IJSONObject, IJSONValue } from '@plumber/types'

// Chat history resends every tool result, so these keep it under the request body limit.
export const MAX_MODEL_STRING_LENGTH = 4000
export const MAX_MODEL_PARAMETER_BYTES = 64 * 1024

const TRUNCATED_VALUE_REGEXP = /\[TRUNCATED: \d+ characters\]$/u

const cutLongStrings = (value: IJSONValue): IJSONValue => {
  if (typeof value === 'string') {
    return value.length > MAX_MODEL_STRING_LENGTH
      ? `${value.slice(0, MAX_MODEL_STRING_LENGTH)}[TRUNCATED: ${value.length} characters]`
      : value
  }

  if (Array.isArray(value)) {
    return value.map(cutLongStrings)
  }

  if (value === null || typeof value !== 'object') {
    return value
  }

  return Object.fromEntries(
    Object.entries(value).map(([key, nested]) => [key, cutLongStrings(nested)]),
  )
}

export type ModelParameters =
  | { parameters: IJSONObject; parametersOmitted?: never }
  | { parameters: Record<string, never>; parametersOmitted: true }

/** Shares one size budget across the steps of a single tool result. */
export const createModelParameterBudget = () => {
  let usedBytes = 0

  return (parameters: IJSONObject): ModelParameters => {
    const cut = cutLongStrings(parameters) as IJSONObject
    const bytes = Buffer.byteLength(JSON.stringify(cut))

    if (usedBytes + bytes > MAX_MODEL_PARAMETER_BYTES) {
      return { parameters: {}, parametersOmitted: true }
    }

    usedBytes += bytes

    return { parameters: cut }
  }
}

export const isTruncatedValue = (value: string): boolean =>
  TRUNCATED_VALUE_REGEXP.test(value)

/** Checks every string in a value, including those nested in arrays and objects. */
export const someString = (
  value: unknown,
  predicate: (text: string) => boolean,
): boolean => {
  if (typeof value === 'string') {
    return predicate(value)
  }

  if (Array.isArray(value)) {
    return value.some((item) => someString(item, predicate))
  }

  if (value !== null && typeof value === 'object') {
    return Object.values(value).some((item) => someString(item, predicate))
  }

  return false
}
