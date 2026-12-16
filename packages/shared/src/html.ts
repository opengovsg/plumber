// Shared so the email preview escapes table cells exactly as the sent email does.
export const escapeHtml = (unsafe: string): string =>
  unsafe
    .replace(/&/gu, '&amp;')
    .replace(/</gu, '&lt;')
    .replace(/>/gu, '&gt;')
    .replace(/"/gu, '&quot;')
    .replace(/'/gu, '&#039;')
