const BIG_JS_PREFIX = '[big.js] '

// Big.js throws plain Errors, so its prefix is the only way to tell them apart.
export const isBigJsError = (error: unknown): error is Error =>
  error instanceof Error && error.message.startsWith(BIG_JS_PREFIX)

// Big.js prefixes their errors with '[big.js] ', let's remove that to
// prevent confusion.
export const formatBigJsErrorMessage = (error: Error): string => {
  if (!error.message.startsWith(BIG_JS_PREFIX)) {
    return error.message
  }

  return error.message.substring(BIG_JS_PREFIX.length)
}
