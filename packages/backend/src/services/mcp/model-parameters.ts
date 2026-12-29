import type { IJSONObject, IJSONValue } from '@plumber/types'

// Chat history resends every tool result, so these keep it under the request body limit.
export const MAX_MODEL_STRING_LENGTH = 4000
export const MAX_MODEL_PARAMETER_BYTES = 64 * 1024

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

export const cutLongParameterText = (parameters: IJSONObject): IJSONObject =>
  cutLongStrings(parameters) as IJSONObject

const childAt = (value: unknown, key: string | number): unknown =>
  value !== null && typeof value === 'object'
    ? (value as Record<string | number, unknown>)[key]
    : undefined

/**
 * Finds a value the model copied from a tool result where the result had replaced the stored text.
 *
 * Compares by field path, so a user's own literal text, such as "[REDACTED]", still saves.
 */
export const sendsBackProjectedValue = (
  incoming: unknown,
  projected: unknown,
  stored: unknown,
): boolean => {
  if (typeof incoming === 'string') {
    return incoming === projected && projected !== stored
  }

  if (incoming === null || typeof incoming !== 'object') {
    return false
  }

  return Object.entries(incoming).some(([key, value]) =>
    sendsBackProjectedValue(
      value,
      childAt(projected, key),
      childAt(stored, key),
    ),
  )
}
