// @vitest-environment jsdom
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it } from 'vitest'

import ThemeProvider from '@/components/ThemeProvider'
import { SITE_BANNER_FLAG } from '@/config/flags'
import { LaunchDarklyContext } from '@/contexts/LaunchDarkly'
import type { LaunchDarklyContextData } from '@/contexts/LaunchDarkly'

import SiteWideBanner from '..'

let root: Root | undefined

interface FlagValues {
  [SITE_BANNER_FLAG]?: unknown
}

const renderBanner = (flags: FlagValues) => {
  const container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)

  const flagValues = new Map<string, unknown>(Object.entries(flags))

  const contextValue: LaunchDarklyContextData = {
    error: null,
    getFlagValue: (key, defaultValue) => flagValues.get(key) ?? defaultValue,
  }

  flushSync(() =>
    root?.render(
      <ThemeProvider>
        <MemoryRouter>
          <LaunchDarklyContext.Provider value={contextValue}>
            <SiteWideBanner />
            <main data-testid="page" />
          </LaunchDarklyContext.Provider>
        </MemoryRouter>
      </ThemeProvider>,
    ),
  )
}

const getNotice = () =>
  document.querySelector('aside[aria-label="Site notice"]')

const getCloseButton = () =>
  document.querySelector<HTMLButtonElement>('button[aria-label="Close notice"]')

describe(SiteWideBanner, () => {
  afterEach(() => {
    root?.unmount()
    root = undefined
    document.body.replaceChildren()
    sessionStorage.clear()
    localStorage.clear()
  })

  it('shows the state label and the written copy', () => {
    renderBanner({
      [SITE_BANNER_FLAG]: {
        id: 'resolved-1',
        state: 'resolved',
        when: '2:10 PM to 3:05 PM (SGT).',
        impact: 'Some pipes may have failed in this time.',
        link: { label: 'Retry failed executions', href: '/executions' },
      },
    })

    expect(getNotice()?.textContent).toBe(
      'Fixed. 2:10 PM to 3:05 PM (SGT). Some pipes may have failed in this time. Retry failed executions',
    )
    expect(document.querySelector('a')?.getAttribute('href')).toBe(
      '/executions',
    )
  })

  it.each([
    { state: 'scheduled', label: 'Scheduled maintenance.' },
    { state: 'disruption', label: 'Service disruption.' },
    { state: 'resolved', label: 'Fixed.' },
    { state: 'test', label: 'You are currently in test mode.' },
  ])('ends the $state label with a full stop', ({ state, label }) => {
    renderBanner({
      [SITE_BANNER_FLAG]: { id: 'notice-1', state, impact: 'Pipes pause.' },
    })

    expect(getNotice()?.textContent?.trim()).toBe(`${label} Pipes pause.`)
  })

  it('opens external links in a new tab', () => {
    renderBanner({
      [SITE_BANNER_FLAG]: {
        id: 'scheduled-1',
        state: 'scheduled',
        impact: 'Pipes pause during this time.',
        link: { label: 'Learn more', href: 'https://example.com' },
      },
    })

    const link = document.querySelector('a')
    expect(link?.getAttribute('target')).toBe('_blank')
    expect(link?.getAttribute('rel')).toContain('noopener')
  })

  it('shows the notice without a link when the href is invalid', () => {
    renderBanner({
      [SITE_BANNER_FLAG]: {
        id: 'disruption-1',
        state: 'disruption',
        impact: 'Pipes are not running.',
        link: { label: 'Learn more', href: 'guide.plumber.gov.sg/help' },
      },
    })

    expect(getNotice()?.textContent).toContain('Pipes are not running.')
    expect(document.querySelector('a')).toBeNull()
  })

  it('stays hidden after closing until the id changes', () => {
    const banner = {
      id: 'scheduled-1',
      state: 'scheduled',
      impact: 'Pipes pause during this time.',
    }

    renderBanner({ [SITE_BANNER_FLAG]: banner })

    flushSync(() => getCloseButton()?.click())
    expect(getNotice()).toBeNull()

    // A new tab starts with an empty sessionStorage.
    root?.unmount()
    sessionStorage.clear()
    renderBanner({ [SITE_BANNER_FLAG]: banner })
    expect(getNotice()).toBeNull()

    root?.unmount()
    renderBanner({ [SITE_BANNER_FLAG]: { ...banner, id: 'scheduled-2' } })
    expect(getNotice()).not.toBeNull()
  })

  it.each([
    { state: 'scheduled', dismissible: undefined, canClose: true },
    { state: 'resolved', dismissible: undefined, canClose: true },
    { state: 'disruption', dismissible: undefined, canClose: false },
    { state: 'test', dismissible: undefined, canClose: false },
    { state: 'scheduled', dismissible: false, canClose: false },
    { state: 'disruption', dismissible: true, canClose: true },
  ])(
    'sets whether $state can close when dismissible is $dismissible',
    ({ state, dismissible, canClose }) => {
      renderBanner({
        [SITE_BANNER_FLAG]: {
          id: 'notice-1',
          state,
          dismissible,
          impact: 'Pipes are not running.',
        },
      })

      expect(getNotice()).not.toBeNull()
      expect(getCloseButton() !== null).toBe(canClose)
    },
  )

  it('shows a closed notice again once it can no longer be closed', () => {
    const banner = {
      id: 'scheduled-1',
      state: 'scheduled',
      impact: 'Pipes pause during this time.',
    }

    renderBanner({ [SITE_BANNER_FLAG]: banner })
    flushSync(() => getCloseButton()?.click())
    expect(getNotice()).toBeNull()

    root?.unmount()
    renderBanner({ [SITE_BANNER_FLAG]: { ...banner, dismissible: false } })
    expect(getNotice()).not.toBeNull()
  })

  it('shows the test mode notice', () => {
    renderBanner({
      [SITE_BANNER_FLAG]: {
        id: 'test-mode',
        state: 'test',
        impact: 'Do not run real use cases here.',
      },
    })

    expect(getNotice()?.textContent?.trim()).toBe(
      'You are currently in test mode. Do not run real use cases here.',
    )
  })

  it('keeps a notice hidden that was closed before', () => {
    localStorage.setItem('plumber.hide-banner', 'scheduled-1')

    renderBanner({
      [SITE_BANNER_FLAG]: {
        id: 'scheduled-1',
        state: 'scheduled',
        impact: 'Pipes pause during this time.',
      },
    })

    expect(getNotice()).toBeNull()
  })

  it.each([
    ['{}', {}],
    ['null', null],
    ['a missing flag', undefined],
    ['an unknown state', { id: 'notice-1', state: 'new', impact: 'Pause.' }],
    ['a string', 'Pipes are down'],
  ])('shows no banner for %s', (_, siteBanner) => {
    renderBanner({ [SITE_BANNER_FLAG]: siteBanner })

    expect(document.querySelector('[data-testid="page"]')).not.toBeNull()
    expect(getNotice()).toBeNull()
  })
})
