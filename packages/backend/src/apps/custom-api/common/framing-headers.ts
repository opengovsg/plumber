// A user-set value can desync a socket, so a later request on it lands inside the user's request.
const FRAMING_HEADER_NAMES = new Set([
  'content-length',
  'transfer-encoding',
  'connection',
  'keep-alive',
  'upgrade',
  'expect',
  'te',
  'trailer',
  'host',
])

// axios parses any other name as raw header lines, which can hide a framing header.
const HEADER_NAME_TOKEN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/

export const DISALLOWED_HEADERS_SOLUTION = 'Remove these headers.'

export function isFramingHeaderName(name: string): boolean {
  const normalized = name.trim().toLowerCase()
  return FRAMING_HEADER_NAMES.has(normalized) || normalized.startsWith('proxy-')
}

function isHeaderNameToken(name: string): boolean {
  return HEADER_NAME_TOKEN.test(name.trim())
}

export function isAllowedHeaderName(name: string): boolean {
  return isHeaderNameToken(name) && !isFramingHeaderName(name)
}

export function getDisallowedHeadersError(
  names: Iterable<string>,
): string | undefined {
  const disallowedNames = Array.from(names).filter(
    (name) => !isAllowedHeaderName(name),
  )
  // A malformed name can hold a credential, and step errors are logged and shown to collaborators.
  const framingNames = disallowedNames.filter(isHeaderNameToken)
  const hasMalformedNames = framingNames.length < disallowedNames.length

  const sentences: string[] = []
  if (framingNames.length > 0) {
    const headerList = framingNames.map((name) => `"${name}"`).join(', ')
    sentences.push(`These headers are not allowed: ${headerList}`)
  }
  if (hasMalformedNames) {
    sentences.push('Some header names contain spaces, colons or other symbols')
  }

  return sentences.length > 0 ? sentences.join('. ') : undefined
}
