import { renderToStaticMarkup } from 'react-dom/server'
import { StickToBottom } from 'use-stick-to-bottom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { Message } from '@/hooks/useChatStream'
import { useAiBuilderContext } from '@/pages/AiBuilder/AiBuilderContext'

import ChatMessages from '..'

vi.mock('@opengovsg/design-system-react', () => ({
  useIsMobile: () => true,
}))

vi.mock('../StreamingMessage', () => ({ default: () => null }))

vi.mock('@/pages/AiBuilder/AiBuilderContext', () => ({
  useAiBuilderContext: vi.fn<() => { output: Record<string, unknown> }>(),
}))

vi.mock('../ChatMessage', () => ({
  default: ({
    message,
    shouldShowPreview,
  }: {
    message: Message
    shouldShowPreview: boolean
  }) => <span>{`${message.id}:${String(shouldShowPreview)}`}</span>,
}))

const reply: Message = {
  id: 'reply',
  text: 'Which field holds the email?',
  isUser: false,
  isChatReady: false,
}

const render = (): string =>
  renderToStaticMarkup(
    <StickToBottom>
      <ChatMessages
        messages={[reply]}
        currentResponse=""
        isWorking={false}
        isStreaming={false}
      />
    </StickToBottom>,
  )

const withOutput = (output: Record<string, unknown>): void => {
  vi.mocked(useAiBuilderContext).mockReturnValue({
    output,
  } as unknown as ReturnType<typeof useAiBuilderContext>)
}

describe('ChatMessages on mobile', () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  it('offers the preview after a reply that only updated a selected pipe', () => {
    withOutput({ pipeId: 'pipe-1', steps: [] })

    expect(render()).toContain('reply:true')
  })

  it('hides the preview when the chat has no pipe yet', () => {
    withOutput({})

    expect(render()).toContain('reply:false')
  })
})
