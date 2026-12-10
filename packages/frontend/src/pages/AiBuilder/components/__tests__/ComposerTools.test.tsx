// @vitest-environment jsdom
import { MockedProvider } from '@apollo/client/testing'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import ThemeProvider from '@/components/ThemeProvider'

import ComposerTools from '../ComposerTools'

const NO_PIPES_TIP = 'You have no draft pipes to continue. Create a pipe first.'

let container: HTMLDivElement
let root: ReturnType<typeof createRoot>

function flushMacrotask(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 2))
}

async function waitFor(predicate: () => boolean, attempts = 80): Promise<void> {
  for (let i = 0; i < attempts && !predicate(); i++) {
    await flushMacrotask()
  }
  expect(predicate()).toBe(true)
}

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

async function renderAndOpen(hasPipes: boolean): Promise<void> {
  await act(async () => {
    root.render(
      <MockedProvider mocks={[]} addTypename={false}>
        <ThemeProvider>
          <ComposerTools
            onSelectForm={vi.fn()}
            onSelectPipe={vi.fn()}
            hasPipes={hasPipes}
          />
        </ThemeProvider>
      </MockedProvider>,
    )
  })
  const plus = document.body.querySelector(
    'button[aria-label="Add a form or pipe"]',
  ) as HTMLButtonElement
  await act(async () => {
    plus.click()
  })
  await waitFor(() => pipeRow() !== undefined)
}

function pipeRow(): HTMLButtonElement | undefined {
  return [...document.body.querySelectorAll('button')].find(
    (el) => el.textContent?.trim() === 'Continue a pipe',
  )
}

describe('ComposerTools pipe option', () => {
  beforeEach(() => {
    stubMatchMedia()
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    document.body.innerHTML = ''
  })

  it('is disabled with a tooltip when the user has no pipes', async () => {
    await renderAndOpen(false)

    const row = pipeRow()
    expect(row?.disabled).toBe(true)

    await act(async () => {
      row?.parentElement?.dispatchEvent(
        new MouseEvent('pointerover', { bubbles: true }),
      )
    })
    await waitFor(() => document.body.textContent?.includes(NO_PIPES_TIP))
  })

  it('opens the pipe search when the user has pipes', async () => {
    await renderAndOpen(true)

    const row = pipeRow()
    expect(row?.disabled).toBe(false)
    await act(async () => {
      row?.click()
    })
    await waitFor(
      () =>
        document.body.querySelector('input[placeholder="Search pipes"]') !==
        null,
    )
  })
})
