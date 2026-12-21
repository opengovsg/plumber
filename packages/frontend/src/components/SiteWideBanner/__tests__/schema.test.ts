import { describe, expect, it } from 'vitest'

import { bannerFlagsSchema } from '../schema'

const SCHEDULED = {
  id: 'maintenance-2026-12-20',
  state: 'scheduled',
  when: 'Sat 20 Dec, 10 PM to 12 AM (SGT).',
  impact: 'Pipes pause during this time.',
  link: { label: 'Learn more', href: 'https://example.com' },
}

describe('banner flag parsing', () => {
  it('parses a valid site banner', () => {
    expect(
      bannerFlagsSchema.parse({ siteBanner: SCHEDULED, legacyText: '' }),
    ).toStrictEqual({ kind: 'structured', ...SCHEDULED })
  })

  it('prefers the site banner over the legacy text', () => {
    expect(
      bannerFlagsSchema.parse({ siteBanner: SCHEDULED, legacyText: 'Old' }),
    ).toMatchObject({ kind: 'structured' })
  })

  it('falls back to the legacy text when the site banner is off', () => {
    expect(
      bannerFlagsSchema.parse({ siteBanner: null, legacyText: 'Old notice' }),
    ).toStrictEqual({ kind: 'legacy', id: 'Old notice', message: 'Old notice' })
  })

  it.each([
    ['an unknown state', { ...SCHEDULED, state: 'new' }],
    ['a missing id', { ...SCHEDULED, id: undefined }],
    ['a blank impact', { ...SCHEDULED, impact: '  ' }],
    ['a string', 'Pipes are down'],
  ])('shows nothing for %s', (_, siteBanner) => {
    expect(bannerFlagsSchema.parse({ siteBanner, legacyText: '' })).toBeNull()
  })

  it('shows nothing when both flags are empty', () => {
    expect(
      bannerFlagsSchema.parse({ siteBanner: null, legacyText: undefined }),
    ).toBeNull()
  })
})
