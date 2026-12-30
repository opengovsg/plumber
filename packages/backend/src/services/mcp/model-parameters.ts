import type { IJSONObject, IJSONValue } from '@plumber/types'

// Chat history resends every tool result, so these keep it under the request body limit.
export const MAX_MODEL_STRING_LENGTH = 16_000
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

const collectPlaceholders = (
  projected: unknown,
  stored: unknown,
  found: Set<string>,
): Set<string> => {
  if (typeof projected === 'string') {
    if (projected !== stored) {
      found.add(projected)
    }

    return found
  }

  if (projected !== null && typeof projected === 'object') {
    for (const [key, value] of Object.entries(projected)) {
      collectPlaceholders(value, childAt(stored, key), found)
    }
  }

  return found
}

const someString = (
  value: unknown,
  predicate: (text: string) => boolean,
): boolean => {
  if (typeof value === 'string') {
    return predicate(value)
  }

  if (value !== null && typeof value === 'object') {
    return Object.values(value).some((item) => someString(item, predicate))
  }

  return false
}

/**
 * Finds a placeholder the model copied from a tool result, at any position.
 *
 * Positions shift when an edit removes a list entry, so matching by path would miss a moved placeholder.
 */
export const sendsBackProjectedValue = (
  incoming: unknown,
  projected: unknown,
  stored: unknown,
): boolean => {
  const placeholders = collectPlaceholders(projected, stored, new Set())

  return (
    placeholders.size > 0 &&
    someString(incoming, (text) => placeholders.has(text))
  )
}

/**
 * Lists the parameters the model cannot overwrite safely.
 *
 * Saving replaces a whole top-level parameter, so writing one that holds cut text drops what the model never saw.
 */
export const parametersHoldingCutText = (
  incoming: IJSONObject,
  stored: IJSONObject,
): string[] =>
  Object.keys(incoming).filter((key) =>
    someString(stored[key], (text) => text.length > MAX_MODEL_STRING_LENGTH),
  )
