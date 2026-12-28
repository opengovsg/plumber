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

  it.each([[{}], [null], [undefined]])(
    'falls back to the legacy text when the site banner is %j',
    (siteBanner) => {
      expect(
        bannerFlagsSchema.parse({ siteBanner, legacyText: 'Old notice' }),
      ).toStrictEqual({
        kind: 'legacy',
        id: 'Old notice',
        message: 'Old notice',
      })
    },
  )

  it('shows nothing for {} without legacy text', () => {
    expect(
      bannerFlagsSchema.parse({ siteBanner: {}, legacyText: '' }),
    ).toBeNull()
  })

  it.each([
    ['an unknown state', { ...SCHEDULED, state: 'new' }],
    ['a missing id', { ...SCHEDULED, id: undefined }],
    ['a blank impact', { ...SCHEDULED, impact: '  ' }],
    ['a string', 'Pipes are down'],
  ])('shows nothing for %s, even with legacy text', (_, siteBanner) => {
    expect(
      bannerFlagsSchema.parse({ siteBanner, legacyText: 'Old notice' }),
    ).toBeNull()
  })

  it('ignores a dismissible value that is not a boolean', () => {
    const siteBanner = { ...SCHEDULED, dismissible: 'no' }

    expect(
      bannerFlagsSchema.parse({ siteBanner, legacyText: '' }),
    ).toMatchObject({ kind: 'structured', dismissible: undefined })
  })

  it.each([
    '/executions',
    '/executions?status=failure#top',
    'https://guide.plumber.gov.sg/help',
    'http://example.com',
  ])('keeps the link %s', (href) => {
    const siteBanner = { ...SCHEDULED, link: { label: 'Learn more', href } }

    expect(
      bannerFlagsSchema.parse({ siteBanner, legacyText: '' }),
    ).toMatchObject({ link: { label: 'Learn more', href } })
  })

  it.each([
    'guide.plumber.gov.sg/help',
    '//guide.plumber.gov.sg/help',
    'https:guide.plumber.gov.sg/help',
    'https://',
    'javascript:alert(1)',
    '',
  ])('drops the link "%s" but keeps the notice', (href) => {
    const siteBanner = { ...SCHEDULED, link: { label: 'Learn more', href } }

    expect(
      bannerFlagsSchema.parse({ siteBanner, legacyText: '' }),
    ).toMatchObject({
      kind: 'structured',
      impact: SCHEDULED.impact,
      link: undefined,
    })
  })

  it('shows nothing when both flags are empty', () => {
    expect(
      bannerFlagsSchema.parse({ siteBanner: null, legacyText: undefined }),
    ).toBeNull()
  })
})
