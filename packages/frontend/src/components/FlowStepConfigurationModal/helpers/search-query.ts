const MAX_REPORTED_QUERY_LENGTH = 50

const EMAIL_PATTERN = /[^\s@]+@[^\s@]+/
const NRIC_PATTERN = /[STFGM]\d{7}[A-Z]/i

// Phone numbers, account numbers and other ids, even when split by spaces or hyphens.
const LONG_NUMBER_PATTERN = /(?:\d[\s-]?){6,}/

/**
 * Returns the search text to send to analytics, or undefined when it may hold
 * personal data. Users sometimes paste form answers into the search box.
 */
export function getReportableSearchQuery(query: string): string | undefined {
  const trimmed = query.trim()

  if (
    !trimmed ||
    EMAIL_PATTERN.test(trimmed) ||
    NRIC_PATTERN.test(trimmed) ||
    LONG_NUMBER_PATTERN.test(trimmed)
  ) {
    return undefined
  }

  return trimmed.slice(0, MAX_REPORTED_QUERY_LENGTH)
}
