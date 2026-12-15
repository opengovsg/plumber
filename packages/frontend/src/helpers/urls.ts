/**
 * We dont want to open relative links which auto-resolve to the current domain
 */
export const makeExternalLink = (url: string) =>
  ['http://', 'https://', 'mailto:', 'tel:', 'sms:'].some((prefix) =>
    url.startsWith(prefix),
  )
    ? url
    : `https://${url}`
