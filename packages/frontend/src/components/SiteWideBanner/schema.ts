import { z } from 'zod'

import { isSafeInternalPath } from '@/helpers/post-login-redirect'

const ABSOLUTE_HTTP_URL_REGEX = /^https?:\/\//i

// IMPORTANT: browsers resolve an href without a scheme against the current page.
const isAbsoluteHttpUrl = (href: string): boolean => {
  if (!ABSOLUTE_HTTP_URL_REGEX.test(href)) {
    return false
  }

  // URL.canParse is missing in older browsers, where calling it would throw.
  try {
    return Boolean(new URL(href))
  } catch {
    return false
  }
}

const isValidHref = (href: string): boolean =>
  isSafeInternalPath(href) || isAbsoluteHttpUrl(href)

const siteBannerSchema = z.object({
  id: z.string().trim().min(1),
  state: z.enum(['scheduled', 'disruption', 'resolved', 'test']),
  when: z.string().trim().optional(),
  impact: z.string().trim().min(1),
  next: z.string().trim().optional(),
  link: z
    .object({
      label: z.string().trim().min(1),
      href: z.string().trim().refine(isValidHref),
    })
    .optional()
    // A bad link must not hide the notice itself.
    .catch(undefined),
  // Overrides the default of the state. A bad value must not hide the notice.
  dismissible: z.boolean().optional().catch(undefined),
})

// LaunchDarkly rejects null as a JSON variation, so staff turn the banner off with {}.
const noBannerSchema = z
  .object({})
  .strict()
  .transform(() => null)

export type SiteBannerState = z.infer<typeof siteBannerSchema>['state']

export type Banner =
  | ({ kind: 'structured' } & z.infer<typeof siteBannerSchema>)
  | { kind: 'legacy'; id: string; message: string }

/**
 * LaunchDarkly does not check the shape of JSON flags. A malformed value
 * must hide the banner, not crash every page.
 */
export const bannerFlagsSchema = z
  .object({
    // Kept apart from null, so a malformed notice never shows outdated legacy text.
    siteBanner: noBannerSchema
      .or(siteBannerSchema.nullish())
      .or(z.unknown().transform(() => 'invalid' as const)),
    legacyText: z.string().trim().catch(''),
  })
  .transform(({ siteBanner, legacyText }): Banner | null => {
    if (siteBanner === 'invalid') {
      return null
    }

    if (siteBanner) {
      return { kind: 'structured', ...siteBanner }
    }

    if (legacyText !== '') {
      return { kind: 'legacy', id: legacyText, message: legacyText }
    }

    return null
  })
