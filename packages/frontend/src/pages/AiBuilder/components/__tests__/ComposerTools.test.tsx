// @vitest-environment jsdom
import { MockedProvider, type MockedResponse } from '@apollo/client/testing'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import ThemeProvider from '@/components/ThemeProvider'
import {
  GET_START_PIPES,
  SEARCH_START_PIPES,
} from '@/graphql/queries/ai-builder/get-start-pipes'

import ComposerTools from '../ComposerTools'
import { useStartPipes } from '../pickerData'

const NO_PIPES_TIP = 'You have no draft pipes to continue. Create a pipe first.'

let container: HTMLDivElement
let root: ReturnType<typeof createRoot>

const flushMacrotask = (): Promise<void> => {
  return new Promise((resolve) => setTimeout(resolve, 2))
}

const waitFor = async (
  predicate: () => boolean,
  attempts = 80,
): Promise<void> => {
  for (let i = 0; i < attempts && !predicate(); i++) {
    await flushMacrotask()
  }

  expect(predicate()).toBe(true)
}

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

// Wires the composer to the real draft check, as the start page does.
const StartPageComposer = () => {
  const { hasPipes } = useStartPipes(true)

  return (
    <ComposerTools
      onSelectForm={vi.fn<(label: string, connectionId: string) => void>()}
      onSelectPipe={vi.fn<(name: string, pipeId: string) => void>()}
      hasPipes={hasPipes}
    />
  )
}

const renderAndOpen = async (
  hasPipes: boolean | 'from-check',
  mocks: MockedResponse[] = [],
): Promise<void> => {
  await act(async () => {
    root.render(
      <MockedProvider mocks={mocks} addTypename={false}>
        <ThemeProvider>
          {hasPipes === 'from-check' ? (
            <StartPageComposer />
          ) : (
            <ComposerTools
              onSelectForm={vi.fn<
                (label: string, connectionId: string) => void
              >()}
              onSelectPipe={vi.fn<(name: string, pipeId: string) => void>()}
              hasPipes={hasPipes}
            />
          )}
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

// A browser moves focus on mousedown and fires click later, with a render in between.
const pressLikeAUser = async (button: HTMLElement): Promise<void> => {
  await act(async () => {
    button.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    button.focus()
  })
  await act(async () => {
    button.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
    button.click()
  })
}

const pipeRow = (): HTMLButtonElement | undefined => {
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

  it('closes the panel when the user presses the plus again', async () => {
    await renderAndOpen(true)

    const plus = document.body.querySelector(
      'button[aria-label="Add a form or pipe"]',
    ) as HTMLButtonElement

    await waitFor(() => plus.getAttribute('aria-expanded') === 'true')
    // The panel takes focus when it opens.
    await act(async () => {
      pipeRow()?.focus()
    })

    await pressLikeAUser(plus)

    expect(plus.getAttribute('aria-expanded')).toBe('false')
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

  it('keeps pipe search reachable when the draft check fails', async () => {
    await renderAndOpen('from-check', [
      { request: { query: GET_START_PIPES }, error: new Error('Network down') },
      {
        request: { query: SEARCH_START_PIPES },
        variableMatcher: () => true,
        result: {
          data: {
            getFlows: {
              edges: [
                {
                  node: {
                    id: 'pipe-1',
                    name: 'Leave approvals',
                    active: false,
                  },
                },
              ],
            },
          },
        },
      },
    ])

    await waitFor(() => pipeRow()?.disabled === false)
    await act(async () => {
      pipeRow()?.click()
    })
    await waitFor(
      () => document.body.textContent?.includes('Leave approvals') === true,
    )
  })
})
