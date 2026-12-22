import { SENSITIVE_HEADER_NAMES } from '@plumber/shared'

import { STEP_VARIABLE_REGEXP } from '@/helpers/step-variable-regexp'

interface CustomHeaderRow {
  key?: string | null
  value?: string | null
}

export const SENSITIVE_HEADERS_ERROR = 'Do not store secrets in Custom Headers'

export const SENSITIVE_HEADERS_SOLUTION =
  'Create a Custom API connection and move these headers there. Connections keep credentials encrypted, while Custom Headers are stored as plain text.'

export const isSensitiveHeaderName = (key: string): boolean =>
  SENSITIVE_HEADER_NAMES.has(key.trim().toLowerCase())

/**
 * Auth headers built from a previous step's output are allowed. Connections only
 * hold static KEY=VALUE pairs, so they cannot express a token fetched at runtime.
 */
export const hasStepVariable = (value: string | null | undefined): boolean => {
  if (!value) {
    return false
  }

  return STEP_VARIABLE_REGEXP.test(value)
}

export const getStaticSensitiveHeaderKeys = (
  customHeaders: unknown,
): string[] => {
  if (!Array.isArray(customHeaders)) {
    return []
  }

  const found: string[] = []
  const seen = new Set<string>()

  for (const row of customHeaders as CustomHeaderRow[]) {
    const key = row?.key?.trim()

    if (!key || !isSensitiveHeaderName(key)) {
      continue
    }

    if (hasStepVariable(row.value)) {
      continue
    }

    const dedupeKey = key.toLowerCase()

    if (seen.has(dedupeKey)) {
      continue
    }

    seen.add(dedupeKey)
    found.push(key)
  }

  return found
}
