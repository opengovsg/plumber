import type { IField, IJSONObject, IJSONValue } from '@plumber/types'

function isJSONObject(value: IJSONValue): value is IJSONObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Replaces null attachment field values with an empty list.
 *
 * The editor saves [], but API and AI builder callers can send null for a
 * cleared field. Steps store and read attachment fields as lists.
 */
export function normalizeNullAttachments(
  fields: readonly IField[] | undefined,
  parameters: IJSONObject,
): IJSONObject {
  if (!fields?.length) {
    return parameters
  }
  const result: IJSONObject = { ...parameters }
  for (const field of fields) {
    const value = result[field.key]
    if (field.type === 'attachment' && value === null) {
      result[field.key] = []
    } else if (field.type === 'multirow' && Array.isArray(value)) {
      result[field.key] = value.map((row) =>
        isJSONObject(row)
          ? normalizeNullAttachments(field.subFields, row)
          : row,
      )
    }
  }
  return result
}
