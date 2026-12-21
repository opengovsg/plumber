import { z } from 'zod'

const siteBannerSchema = z.object({
  id: z.string().trim().min(1),
  state: z.enum(['scheduled', 'disruption', 'resolved']),
  when: z.string().trim().optional(),
  impact: z.string().trim().min(1),
  next: z.string().trim().optional(),
  link: z
    .object({
      label: z.string().trim().min(1),
      href: z.string().trim().min(1),
    })
    .optional(),
})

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
    siteBanner: siteBannerSchema.nullable().catch(null),
    legacyText: z.string().trim().catch(''),
  })
  .transform(({ siteBanner, legacyText }): Banner | null => {
    if (siteBanner !== null) {
      return { kind: 'structured', ...siteBanner }
    }

    if (legacyText !== '') {
      return { kind: 'legacy', id: legacyText, message: legacyText }
    }

    return null
  })
