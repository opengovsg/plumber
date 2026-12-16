import type { LocaleOptions } from 'luxon'
import { DateTime } from 'luxon'

declare module 'luxon' {
  interface DateTime {
    toPlumberFormat(fmt: string, opts?: LocaleOptions): string
    /**
     * @deprecated
     * Use toPlumberFormat instead.
     */
    toFormat(fmt: string, opts?: LocaleOptions): string
  }
}

DateTime.prototype.toPlumberFormat = function toPlumberFormat(
  fmt: string,
  opts?: LocaleOptions,
): string {
  return this.toFormat(fmt, {
    locale: 'en-SG',
    ...opts,
  }).replace(/Sept(?!e)/u, 'Sep')
}
