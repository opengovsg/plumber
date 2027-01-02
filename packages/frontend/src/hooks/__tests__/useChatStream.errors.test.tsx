// @vitest-environment jsdom
import { createUIMessageStreamResponse } from 'ai'
import type { UIMessageChunk } from 'ai'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import type { Mock } from 'vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  AI_CHAT_CHALLENGED_TOAST_MESSAGE,
  AI_CHAT_GENERIC_TOAST_MESSAGE,
} from '@/pages/AiBuilder/helpers/getChatToastMessage'

import { useChatStream } from '../useChatStream'

const { toast, showSessionExpiredToast } = vi.hoisted(() => ({
  toast: Object.assign(
    vi.fn<(options: Record<string, unknown>) => string>(() => 'toast-1'),
    { close: vi.fn<(id: string) => void>() },
  ),
  showSessionExpiredToast: vi.fn<() => void>(),
}))

vi.mock('react-router-dom', () => ({
  useNavigate: () =>
    vi.fn<ReturnType<(typeof import('react-router-dom'))['useNavigate']>>(),
  useLocation: () => ({ pathname: '/ai-builder', state: {} }),
}))

vi.mock('@opengovsg/design-system-react', () => ({ useToast: () => toast }))

vi.mock('@/hooks/useSessionExpiredToast', () => ({
  useSessionExpiredToast: () => showSessionExpiredToast,
}))

vi.mock('@/pages/AiBuilder/AiBuilderContext', () => ({
  useAiBuilderContext: () => ({
    output: {},
    chatId: 'chat-1',
    ddSessionId: '',
    refetchTestExecutionSteps: vi.fn<() => Promise<void>>(),
  }),
}))

const streamResponse = (chunks: UIMessageChunk[]) =>
  createUIMessageStreamResponse({
    stream: new ReadableStream<UIMessageChunk>({
      start(controller) {
        for (const chunk of chunks) {
          controller.enqueue(chunk)
        }

        controller.close()
      },
    }),
  })

const challengeResponse = () =>
  new Response(
    '<!DOCTYPE html><html><head><title>Just a moment...</title></head></html>',
    {
      status: 403,
      headers: { 'cf-mitigated': 'challenge', 'content-type': 'text/html' },
    },
  )

describe('useChatStream errors', () => {
  let root: ReturnType<typeof createRoot>
  let hook: ReturnType<typeof useChatStream>
  let fetchMock: Mock<typeof fetch>

  const Probe = () => {
    hook = useChatStream({})

    return null
  }

  const waitForState = async (check: () => void) => {
    await vi.waitFor(async () => {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0))
      })
      check()
    })
  }

  const send = async (text: string, response: Response) => {
    fetchMock.mockResolvedValueOnce(response)
    const calls = fetchMock.mock.calls.length
    act(() => hook.sendMessage(text))
    await waitForState(() => {
      expect(fetchMock).toHaveBeenCalledTimes(calls + 1)
      expect(hook.isStreaming).toBe(false)
    })
  }

  beforeEach(() => {
    vi.clearAllMocks()
    ;(
      globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = true
    root = createRoot(document.createElement('div'))
    fetchMock = vi.fn<typeof fetch>()
    vi.stubGlobal('fetch', fetchMock)
    act(() => root.render(<Probe />))
  })

  afterEach(() => {
    act(() => root.unmount())
    vi.unstubAllGlobals()
  })

  it('keeps the recovery steps and the conversation until a challenged message is sent again', async () => {
    await send('Add a step', challengeResponse())

    expect(toast).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        title: AI_CHAT_CHALLENGED_TOAST_MESSAGE,
        duration: null,
        isClosable: true,
      }),
    )
    expect(hook.messages.map(({ text }) => text)).toStrictEqual(['Add a step'])
    expect(toast.close).not.toHaveBeenCalled()

    await send(
      'Add a step again',
      streamResponse([
        { type: 'start', messageId: 'reply' },
        { type: 'text-start', id: 'text' },
        { type: 'text-delta', id: 'text', delta: 'Done' },
        { type: 'text-end', id: 'text' },
        { type: 'finish' },
      ]),
    )

    expect(toast.close).toHaveBeenCalledExactlyOnceWith('toast-1')
    expect(toast).toHaveBeenCalledOnce()
    expect(hook.messages.map(({ text }) => text)).toStrictEqual([
      'Add a step',
      'Add a step again',
      'Done',
    ])
  })

  it.each([
    {
      name: 'an HTML page that is not a challenge',
      response: () =>
        new Response('<html><body>502 Bad Gateway</body></html>', {
          status: 502,
          headers: { 'content-type': 'text/html' },
        }),
      title: AI_CHAT_GENERIC_TOAST_MESSAGE,
    },
    {
      name: 'a JSON 403 from the backend',
      response: () => Response.json({ error: 'No access' }, { status: 403 }),
      title: 'No access',
    },
    {
      name: 'a plain-text stream error',
      response: () =>
        streamResponse([{ type: 'error', errorText: 'The AI is busy.' }]),
      title: 'The AI is busy.',
    },
  ])('shows a 5-second toast for $name', async ({ response, title }) => {
    await send('Add a step', response())

    expect(toast).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ title, duration: 5000 }),
    )
  })

  it('shows only the session-expired toast for a 401', async () => {
    await send('Add a step', new Response('{}', { status: 401 }))

    expect(showSessionExpiredToast).toHaveBeenCalledOnce()
    expect(toast).not.toHaveBeenCalled()
  })

  it('shows no toast when the user stops the request', async () => {
    fetchMock.mockImplementationOnce(
      (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () =>
            reject(new DOMException('Stopped', 'AbortError')),
          )
        }),
    )
    act(() => hook.sendMessage('Add a step'))
    await waitForState(() => expect(fetchMock).toHaveBeenCalledOnce())
    await act(async () => hook.cancelStream())
    await waitForState(() => expect(hook.isStreaming).toBe(false))

    expect(toast).not.toHaveBeenCalled()
  })
})
