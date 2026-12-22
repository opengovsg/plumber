const MAX_REPORTED_QUERY_LENGTH = 50

const EMAIL_PATTERN = /[^\s@]+@[^\s@]+/u
const NRIC_PATTERN = /[STFGMstfgm]\d{7}[A-Za-z]/u
// Phone numbers, account numbers and other ids, even when split by spaces or hyphens.
const LONG_NUMBER_PATTERN = /(?:\d[\s-]?){6,}/u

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
