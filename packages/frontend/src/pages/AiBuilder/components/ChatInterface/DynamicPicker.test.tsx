// @vitest-environment jsdom
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import ThemeProvider from '@/components/ThemeProvider'

import DynamicPicker from './DynamicPicker'

const mocks = vi.hoisted(() => ({
  capture: vi.fn<(event: string, properties?: object) => void>(),
}))

vi.mock('posthog-js/react', () => ({
  usePostHog: () => ({ capture: mocks.capture }),
}))

const FORM_ID = '654ab1234abc1a012345f1e0'
const FORM_URL = `https://form.gov.sg/${FORM_ID}`
const MATCHING = { name: `${FORM_ID} - Workshop`, value: 'conn-workshop' }
const OTHER = { name: '111111111111111111111111 - Leave', value: 'conn-leave' }
const REUSED_EVENT = 'ai_builder:dynamic_picker_known_form_reused'

let container: HTMLDivElement
let root: ReturnType<typeof createRoot>
const onSelect = vi.fn<(name: string, value: string) => void>()

const renderPicker = async (response: object): Promise<void> => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response))
  await act(async () => {
    root.render(
      <ThemeProvider>
        <DynamicPicker
          question="Which form?"
          appKey="formsg"
          knownFormUrl={FORM_URL}
          isStreaming={false}
          onSelect={onSelect}
          onSkip={vi.fn<() => void>()}
          onAddConnection={vi.fn<() => void>()}
          cancelStream={vi.fn<() => void>()}
        />
      </ThemeProvider>,
    )
  })
  // Lets the fetch promise chain settle.
  await act(async () => {
    await new Promise((resolve) => {
      setTimeout(resolve, 10)
    })
  })
}

describe('DynamicPicker with a known form', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    window.matchMedia = vi.fn().mockReturnValue({
      matches: false,
      addListener: vi.fn<() => void>(),
      removeListener: vi.fn<() => void>(),
      addEventListener: vi.fn<() => void>(),
      removeEventListener: vi.fn<() => void>(),
    })
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    vi.unstubAllGlobals()
  })

  it('reuses the existing connection once and never shows the key card', async () => {
    await renderPicker({
      ok: true,
      json: async () => ({ data: [OTHER, MATCHING] }),
    })

    expect(onSelect).toHaveBeenCalledExactlyOnceWith(
      MATCHING.name,
      MATCHING.value,
    )
    expect(mocks.capture).toHaveBeenCalledExactlyOnceWith(
      REUSED_EVENT,
      expect.objectContaining({ app_key: 'formsg' }),
    )
    expect(container.textContent).not.toContain('Connect your form')
  })

  it.each([
    [
      'no connection matches',
      { ok: true, json: async () => ({ data: [OTHER] }) },
    ],
    [
      'the lookup fails',
      { ok: false, status: 500, json: async () => ({ error: 'failed' }) },
    ],
  ])('shows the key card when %s', async (_reason, response) => {
    await renderPicker(response)

    expect(onSelect).not.toHaveBeenCalled()
    expect(mocks.capture).not.toHaveBeenCalled()
    expect(container.textContent).toContain('Connect your form')
  })
})
