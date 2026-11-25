//
// Small, best effort mapping.
//
// If this gets too unwieldy, we can consider moving to something like
// unidecode-plus. Decided not to use it for now due to weird licensing (hybrid
// MIT and Perl), and that validating _all_ its replacements is too time
// consuming.
//
const UNICODE_TO_ASCII_MAP: Record<number, string> = {
  //
  // Dashes
  //
  0x20_10: `-`, // General Punctuation
  0x20_11: `-`,
  0x20_12: `-`,
  0x20_13: `-`,
  0x20_14: `-`,
  0x20_15: `-`,

  //
  // Single Quotes
  //
  0x20_18: `'`, // General Punctuation
  0x20_19: `'`,

  //
  // Commas
  //
  0x30_01: `,`, // CJK
  0xff_64: `,`, // Halfwidth and fullwidth

  //
  // Dots
  //
  0x30_02: `.`, // CJK
  0xff_61: `.`, // Halfwidth and fullwidth
}

function replacer(inputChar: string): string {
  const codePoint = inputChar.codePointAt(0)

  if (codePoint === undefined) {
    return inputChar
  }

  // Edge case: Latin range of halfwidth and fullwidth can be converted
  // mathematically.
  if (codePoint >= 0xff_01 && codePoint <= 0xff_5e) {
    return String.fromCodePoint(codePoint + 0x20 - 0xff_00)
  }

  const replacementChar = UNICODE_TO_ASCII_MAP[codePoint]

  return replacementChar ?? inputChar
}

export function normalizeSpecialChars(input: string): string {
  // Process all non-latin characters.
  return input.replaceAll(/[^\u{0020}-\u{007F}]/gu, replacer)
}
