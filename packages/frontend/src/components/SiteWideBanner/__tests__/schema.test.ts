import { describe, expect, it } from 'vitest'

import { siteBannerFlagSchema } from '../schema'

const SCHEDULED = {
  id: 'maintenance-2026-12-20',
  state: 'scheduled',
  when: 'Sat 20 Dec, 10 PM to 12 AM (SGT).',
  impact: 'Pipes pause during this time.',
  link: { label: 'Learn more', href: 'https://example.com' },
}

describe('banner flag parsing', () => {
  it('parses a valid site banner', () => {
    expect(siteBannerFlagSchema.parse(SCHEDULED)).toStrictEqual(SCHEDULED)
  })

  it.each([[{}], [null], [undefined]])('shows nothing for %j', (siteBanner) => {
    expect(siteBannerFlagSchema.parse(siteBanner)).toBeNull()
  })

  it.each([
    ['an unknown state', { ...SCHEDULED, state: 'new' }],
    ['a missing id', { ...SCHEDULED, id: undefined }],
    ['a blank impact', { ...SCHEDULED, impact: '  ' }],
    ['a string', 'Pipes are down'],
  ])('shows nothing for %s', (_, siteBanner) => {
    expect(siteBannerFlagSchema.parse(siteBanner)).toBeNull()
  })

  it('ignores a dismissible value that is not a boolean', () => {
    const siteBanner = { ...SCHEDULED, dismissible: 'no' }

    expect(siteBannerFlagSchema.parse(siteBanner)).toMatchObject({
      dismissible: undefined,
    })
  })

  it.each([
    '/executions',
    '/executions?status=failure#top',
    'https://guide.plumber.gov.sg/help',
    'http://example.com',
  ])('keeps the link %s', (href) => {
    const siteBanner = { ...SCHEDULED, link: { label: 'Learn more', href } }

    expect(siteBannerFlagSchema.parse(siteBanner)).toMatchObject({
      link: { label: 'Learn more', href },
    })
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

    expect(siteBannerFlagSchema.parse(siteBanner)).toMatchObject({
      impact: SCHEDULED.impact,
      link: undefined,
    })
  })
})
