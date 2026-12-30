// @vitest-environment jsdom
import { MockedProvider, type MockedResponse } from '@apollo/client/testing'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import ThemeProvider from '@/components/ThemeProvider'
import { SEARCH_START_PIPES } from '@/graphql/queries/ai-builder/get-start-pipes'

import VisualCards from '../VisualCards'

const { capture } = vi.hoisted(() => ({
  capture: vi.fn<(event: string, props?: Record<string, unknown>) => void>(),
}))

vi.mock('posthog-js/react', () => ({ usePostHog: () => ({ capture }) }))

const WIDE_SCREEN_PX = 1280
const NARROW_SCREEN_PX = 375
const EM_PX = 16
const MEDIA_WIDTH = /\((min|max)-width:\s*([\d.]+)(em|px)\)/g

const PIPE_SEARCH_MOCK: MockedResponse = {
  request: { query: SEARCH_START_PIPES },
  variableMatcher: () => true,
  result: {
    data: {
      getFlows: {
        edges: [
          { node: { id: 'pipe-1', name: 'Leave approvals', active: false } },
        ],
      },
    },
  },
}

let container: HTMLDivElement
let root: ReturnType<typeof createRoot>

const flushMacrotask = (): Promise<void> => {
  return new Promise((resolve) => setTimeout(resolve, 2))
}

const waitUntil = async (
  predicate: () => boolean,
  attempts = 80,
): Promise<boolean> => {
  for (let i = 0; i < attempts && !predicate(); i++) {
    await flushMacrotask()
  }

  return predicate()
}

// Chakra reads breakpoints through matchMedia, which jsdom does not implement.
const stubScreenWidth = (widthPx: number): void => {
  const matchesWidth = (query: string): boolean => {
    const bounds = [...query.matchAll(MEDIA_WIDTH)]

    if (bounds.length === 0) {
      return false
    }

    return bounds.every(([, side, value, unit]) => {
      const px = Number(value) * (unit === 'em' ? EM_PX : 1)

      return side === 'min' ? widthPx >= px : widthPx <= px
    })
  }

  window.matchMedia = ((query: string) => ({
    matches: matchesWidth(query),
    media: query,
    onchange: null,
    addListener: () => undefined,
    removeListener: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia
}

const onSelectForm = vi.fn<(label: string, connectionId: string) => void>()
const onSelectPipe = vi.fn<(name: string, pipeId: string) => void>()

const render = async ({
  isReady = true,
  isFaded = false,
  showPipeCard = true,
}: {
  isReady?: boolean
  isFaded?: boolean
  showPipeCard?: boolean
} = {}): Promise<void> => {
  await act(async () => {
    root.render(
      <MockedProvider mocks={[PIPE_SEARCH_MOCK]} addTypename={false}>
        <ThemeProvider>
          <VisualCards
            isReady={isReady}
            isFaded={isFaded}
            showPipeCard={showPipeCard}
            onSelectForm={onSelectForm}
            onSelectPipe={onSelectPipe}
          />
        </ThemeProvider>
      </MockedProvider>,
    )
  })
  await act(async () => {
    await flushMacrotask()
  })
}

const capturesOf = (event: string): unknown[] => {
  return capture.mock.calls
    .filter(([name]) => name === event)
    .map(([, props]) => props)
}

const card = (label: string): HTMLElement => {
  return document.body.querySelector(
    `button[aria-label="${label}"]`,
  ) as HTMLElement
}

const rowWithText = (text: string): HTMLButtonElement | undefined => {
  return [...document.body.querySelectorAll('button')].find(
    (el) => el.textContent?.trim() === text,
  )
}

describe('VisualCards PostHog events', () => {
  beforeEach(() => {
    stubScreenWidth(WIDE_SCREEN_PX)
    capture.mockReset()
    onSelectForm.mockReset()
    onSelectPipe.mockReset()
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    document.body.innerHTML = ''
    vi.unstubAllGlobals()
  })

  it('captures start_cards_shown once, with the pipe card', async () => {
    await render()
    await render()

    expect(capturesOf('ai_builder:start_cards_shown')).toStrictEqual([
      { has_pipe_card: true },
    ])
  })

  it('captures start_cards_shown without the pipe card for users with no draft pipes', async () => {
    await render({ showPipeCard: false })

    expect(capturesOf('ai_builder:start_cards_shown')).toStrictEqual([
      { has_pipe_card: false },
    ])
  })

  it('waits for the cards to be ready before capturing start_cards_shown', async () => {
    await render({ isReady: false })
    expect(capturesOf('ai_builder:start_cards_shown')).toStrictEqual([])

    await render({ isReady: true })
    expect(capturesOf('ai_builder:start_cards_shown')).toStrictEqual([
      { has_pipe_card: true },
    ])
  })

  it('does not capture start_cards_shown on narrow screens, where the cards are hidden', async () => {
    stubScreenWidth(NARROW_SCREEN_PX)
    await render()

    expect(capturesOf('ai_builder:start_cards_shown')).toStrictEqual([])
  })

  it('waits for the composer to lose focus before capturing start_cards_shown', async () => {
    await render({ isReady: true, isFaded: true })
    expect(capturesOf('ai_builder:start_cards_shown')).toStrictEqual([])

    await render({ isReady: true, isFaded: false })
    await render({ isReady: true, isFaded: true })
    await render({ isReady: true, isFaded: false })
    expect(capturesOf('ai_builder:start_cards_shown')).toStrictEqual([
      { has_pipe_card: true },
    ])
  })

  it('records the pipe card on later events when a fresh check adds it', async () => {
    await render({ showPipeCard: false })
    await render({ showPipeCard: true })

    expect(capturesOf('ai_builder:start_cards_shown')).toStrictEqual([
      { has_pipe_card: false },
    ])

    await act(async () => {
      card('Continue a draft pipe').click()
    })
    expect(
      await waitUntil(() => rowWithText('Leave approvals') !== undefined),
    ).toBe(true)
    await act(async () => {
      rowWithText('Leave approvals')?.click()
    })

    expect(capturesOf('ai_builder:start_card_opened')).toStrictEqual([
      { card: 'pipe', has_pipe_card: true },
    ])
    expect(capturesOf('ai_builder:start_card_selected')).toStrictEqual([
      { card: 'pipe', has_pipe_card: true },
    ])
  })

  it('captures the form card being opened and a form being selected', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({ data: [{ name: 'Leave form', value: 'c-1' }] }),
      })),
    )
    await render()

    await act(async () => {
      card('Start from a form').click()
    })
    expect(capturesOf('ai_builder:start_card_opened')).toStrictEqual([
      { card: 'form', has_pipe_card: true },
    ])

    expect(await waitUntil(() => rowWithText('Leave form') !== undefined)).toBe(
      true,
    )
    await act(async () => {
      rowWithText('Leave form')?.click()
    })

    expect(capturesOf('ai_builder:start_card_selected')).toStrictEqual([
      { card: 'form', has_pipe_card: true },
    ])
    expect(onSelectForm).toHaveBeenCalledWith('Leave form', 'c-1')
  })

  it('captures the pipe card being opened and a pipe being selected', async () => {
    await render()

    await act(async () => {
      card('Continue a draft pipe').click()
    })
    expect(capturesOf('ai_builder:start_card_opened')).toStrictEqual([
      { card: 'pipe', has_pipe_card: true },
    ])

    expect(
      await waitUntil(() => rowWithText('Leave approvals') !== undefined),
    ).toBe(true)
    await act(async () => {
      rowWithText('Leave approvals')?.click()
    })

    expect(capturesOf('ai_builder:start_card_selected')).toStrictEqual([
      { card: 'pipe', has_pipe_card: true },
    ])
    expect(onSelectPipe).toHaveBeenCalledWith('Leave approvals', 'pipe-1')
  })

  it('does not capture start_card_opened when the user closes a card', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, json: async () => ({ data: [] }) })),
    )
    await render()
    const formCard = card('Start from a form')

    await act(async () => {
      formCard.click()
    })
    await act(async () => {
      formCard.click()
    })

    expect(formCard.getAttribute('aria-expanded')).toBe('false')
    expect(capturesOf('ai_builder:start_card_opened')).toStrictEqual([
      { card: 'form', has_pipe_card: true },
    ])
  })
})
