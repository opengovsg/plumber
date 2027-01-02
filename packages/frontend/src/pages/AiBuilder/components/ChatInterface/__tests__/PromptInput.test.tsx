// @vitest-environment jsdom
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import PromptInput from '../PromptInput'

vi.mock('posthog-js/react', () => ({
  usePostHog: () => ({ capture: vi.fn<() => void>() }),
}))

vi.mock('@/pages/AiBuilder/AiBuilderContext', () => ({
  useAiBuilderContext: () => ({ steps: [] }),
}))

describe('PromptInput after a failed send', () => {
  let root: ReturnType<typeof createRoot>
  let container: HTMLDivElement
  const sendMessage = vi.fn<(message: string) => void>()
  const onTypedSend = vi.fn<(message: string) => void>()

  const render = (failedPrompt: string | null) =>
    act(() =>
      root.render(
        <PromptInput
          isStreaming={false}
          sendMessage={sendMessage}
          onTypedSend={onTypedSend}
          failedPrompt={failedPrompt}
          cancelStream={() => {}}
        />,
      ),
    )

  const textarea = () => {
    const element = container.querySelector('textarea')

    if (!element) {
      throw new Error('The composer is missing')
    }

    return element
  }

  const type = (text: string) =>
    act(() => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        'value',
      )?.set?.call(textarea(), text)
      textarea().dispatchEvent(new Event('input', { bubbles: true }))
    })

  const pressEnter = () =>
    act(() => {
      textarea().dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
      )
    })

  beforeEach(() => {
    vi.clearAllMocks()
    ;(
      globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = true
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    render(null)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
  })

  it('restores the message each time the same send fails', () => {
    type('Add a step')
    pressEnter()
    expect(onTypedSend).toHaveBeenCalledExactlyOnceWith('Add a step')
    expect(textarea().value).toBe('')

    render('Add a step')
    expect(textarea().value).toBe('Add a step')

    pressEnter()
    expect(sendMessage).toHaveBeenCalledTimes(2)
    render(null)
    expect(textarea().value).toBe('')

    render('Add a step')
    expect(textarea().value).toBe('Add a step')
  })

  it('keeps text typed while the failed request was running', () => {
    type('A newer message')
    render('Add a step')
    expect(textarea().value).toBe('A newer message')
  })

  it('lets the user clear the restored message', () => {
    render('Add a step')
    type('')
    expect(textarea().value).toBe('')
  })
})
