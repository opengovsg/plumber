/**
 * Matches one step variable, with an optional hex-encoded modifier.
 *
 * Format: {{step.<uuid>.<path>}} or {{step.<uuid>.<path>|<hexModifier>}}
 *
 * Examples:
 * - {{step.abc-123-def.data}}
 * - {{step.abc-123-def.data|7461626c653a636f6c31}} (with hex-encoded "table:col1")
 *
 * IMPORTANT: do not add the `i` flag. With `u`, case folding lets `ſ` match `s`.
 * Every check that decides whether a value is a variable must use this exact grammar.
 */
export const STEP_VARIABLE_REGEXP =
  /\{\{step\.[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}(?:\.[\da-zA-Z\-_ ]+)+(?:\|[a-fA-F0-9]+)?\}\}/u
