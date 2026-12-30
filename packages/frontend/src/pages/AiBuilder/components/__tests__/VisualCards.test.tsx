// @vitest-environment jsdom
import { MockedProvider } from '@apollo/client/testing'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import ThemeProvider from '@/components/ThemeProvider'

import VisualCards from '../VisualCards'

let container: HTMLDivElement
let root: ReturnType<typeof createRoot>

const stubMatchMedia = (): void => {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => undefined,
    removeListener: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia
}

const render = async (isReady: boolean): Promise<void> => {
  await act(async () => {
    root.render(
      <MockedProvider mocks={[]} addTypename={false}>
        <ThemeProvider>
          <VisualCards
            isReady={isReady}
            onSelectForm={vi.fn<
              (label: string, connectionId: string) => void
            >()}
            onSelectPipe={vi.fn<(name: string, pipeId: string) => void>()}
          />
        </ThemeProvider>
      </MockedProvider>,
    )
  })
}

const formCard = (): HTMLElement => {
  return document.body.querySelector(
    'button[aria-label="Start from a form"]',
  ) as HTMLElement
}

describe('VisualCards', () => {
  beforeEach(() => {
    stubMatchMedia()
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    vi.unstubAllGlobals()
  })

  it('closes the open picker when the user presses its card again', async () => {
    // Opening the form picker loads the user's forms.
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, json: async () => ({ data: [] }) })),
    )
    await render(true)
    const card = formCard()
    await act(async () => {
      card.click()
    })
    expect(card.getAttribute('aria-expanded')).toBe('true')

    const search = document.body.querySelector(
      'input[placeholder="Search forms"]',
    ) as HTMLInputElement

    await act(async () => {
      search.focus()
    })

    // A browser moves focus on mousedown and fires click later, with a render in between.
    await act(async () => {
      card.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
      card.focus()
    })
    await act(async () => {
      card.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
      card.click()
    })

    expect(card.getAttribute('aria-expanded')).toBe('false')
  })

  it('keeps hidden cards out of the tab order', async () => {
    await render(false)
    expect(getComputedStyle(formCard()).visibility).toBe('hidden')

    await render(true)
    expect(getComputedStyle(formCard()).visibility).toBe('visible')
  })
})
