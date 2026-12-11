// @vitest-environment jsdom
import { MockedProvider } from '@apollo/client/testing'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import ThemeProvider from '@/components/ThemeProvider'

import VisualCards from '../VisualCards'

let container: HTMLDivElement
let root: ReturnType<typeof createRoot>

function stubMatchMedia(): void {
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

async function render(isReady: boolean): Promise<void> {
  await act(async () => {
    root.render(
      <MockedProvider mocks={[]} addTypename={false}>
        <ThemeProvider>
          <VisualCards
            isReady={isReady}
            onSelectForm={vi.fn()}
            onSelectPipe={vi.fn()}
          />
        </ThemeProvider>
      </MockedProvider>,
    )
  })
}

function formCard(): HTMLElement {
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
  })

  it('keeps hidden cards out of the tab order', async () => {
    await render(false)
    expect(getComputedStyle(formCard()).visibility).toBe('hidden')

    await render(true)
    expect(getComputedStyle(formCard()).visibility).toBe('visible')
  })
})
