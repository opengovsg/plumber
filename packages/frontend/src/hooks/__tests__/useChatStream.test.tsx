import { convertToModelMessages, createUIMessageStreamResponse } from 'ai'
import type { UIMessageChunk } from 'ai'
// @vitest-environment jsdom
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import type { Mock } from 'vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

import { MAX_MESSAGES } from '@/pages/AiBuilder/constants'

import { useChatStream } from '../useChatStream'
import type { Message } from '../useChatStream'

const capture = vi.hoisted(() =>
  vi.fn<(event: string, properties?: Record<string, unknown>) => void>(),
)

vi.mock('posthog-js/react', () => ({ usePostHog: () => ({ capture }) }))

vi.mock('react-router-dom', () => ({
  useNavigate: () =>
    vi.fn<ReturnType<(typeof import('react-router-dom'))['useNavigate']>>(),
  useLocation: () => ({ pathname: '/ai-builder', state: {} }),
}))

vi.mock('@opengovsg/design-system-react', () => ({
  useToast: () =>
    vi.fn<
      ReturnType<(typeof import('@opengovsg/design-system-react'))['useToast']>
    >(),
}))

vi.mock('@/hooks/useSessionExpiredToast', () => ({
  useSessionExpiredToast: () =>
    vi.fn<
      ReturnType<
        (typeof import('@/hooks/useSessionExpiredToast'))['useSessionExpiredToast']
      >
    >(),
}))

vi.mock('@/pages/AiBuilder/AiBuilderContext', () => ({
  useAiBuilderContext: () => ({
    output: {},
    chatId: 'chat-1',
    ddSessionId: '',
    refetchTestExecutionSteps:
      vi.fn<
        ReturnType<
          (typeof import('@/pages/AiBuilder/AiBuilderContext'))['useAiBuilderContext']
        >['refetchTestExecutionSteps']
      >(),
  }),
}))

describe('useChatStream Retry', () => {
  let root: ReturnType<typeof createRoot>
  let container: HTMLDivElement
  let hook: ReturnType<typeof useChatStream>
  let fetchMock: Mock<typeof fetch>

  beforeEach(() => {
    ;(
      globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = true
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    fetchMock = vi.fn<typeof fetch>()
    vi.stubGlobal('fetch', fetchMock)
    capture.mockReset()
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    vi.unstubAllGlobals()
  })

  const waitForState = async (check: () => void) => {
    await vi.waitFor(async () => {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0))
      })
      check()
    })
  }

  it('resends completed tool results after stopping the final turn without adding a message', async () => {
    const initialMessages: Message[] = Array.from(
      { length: MAX_MESSAGES - 2 },
      (_, index) => ({
        id: `saved-${index}`,
        text: 'Earlier message',
        isUser: index % 2 === 0,
        isChatReady: false,
      }),
    )

    const Probe = () => {
      hook = useChatStream({ initialMessages })

      return null
    }

    act(() => root.render(<Probe />))

    fetchMock.mockImplementation((_input, init) => {
      const stream = new ReadableStream<UIMessageChunk>({
        start(controller) {
          init?.signal?.addEventListener('abort', () => {
            controller.error(new DOMException('Stopped', 'AbortError'))
          })
          controller.enqueue({ type: 'start', messageId: 'stopped-turn' })
          controller.enqueue({ type: 'start-step' })
          controller.enqueue({
            type: 'tool-input-available',
            toolCallId: 'created-pipe',
            toolName: 'create_pipe',
            input: { name: 'My pipe' },
          })
          controller.enqueue({
            type: 'tool-output-available',
            toolCallId: 'created-pipe',
            output: { pipeId: 'existing-pipe' },
          })
          controller.enqueue({
            type: 'tool-input-available',
            toolCallId: 'unfinished-call',
            toolName: 'get_flow',
            input: { pipeId: 'existing-pipe' },
          })
        },
      })

      return Promise.resolve(createUIMessageStreamResponse({ stream }))
    })

    act(() => hook.sendMessage('Create a pipe'))
    await waitForState(() => expect(hook.isStreaming).toBe(true))
    await act(async () => hook.cancelStream())
    await waitForState(() => expect(hook.canRetryLastTurn).toBe(true))
    expect(capture).toHaveBeenCalledWith('ai_builder:stream_stopped')

    act(() => hook.retryLastTurn())
    expect(capture).toHaveBeenCalledWith('ai_builder:retry_clicked', {
      trace_id: undefined,
    })
    await waitForState(() => expect(fetchMock).toHaveBeenCalledTimes(2))

    const retryBody = JSON.parse(
      z.string().parse(fetchMock.mock.calls[1][1]?.body),
    )

    expect(retryBody.messages).toHaveLength(MAX_MESSAGES)
    expect(retryBody.messages.at(-1)).toMatchObject({
      id: 'stopped-turn',
      role: 'assistant',
      parts: expect.arrayContaining([
        expect.objectContaining({
          type: 'tool-create_pipe',
          toolCallId: 'created-pipe',
          state: 'output-available',
          output: { pipeId: 'existing-pipe' },
        }),
      ]),
    })

    const modelMessages = convertToModelMessages(retryBody.messages, {
      ignoreIncompleteToolCalls: true,
    })

    expect(modelMessages).toContainEqual({
      role: 'tool',
      content: [
        expect.objectContaining({
          toolCallId: 'created-pipe',
          toolName: 'create_pipe',
          output: { type: 'json', value: { pipeId: 'existing-pipe' } },
        }),
      ],
    })
    expect(JSON.stringify(modelMessages)).not.toContain('unfinished-call')
    expect(hook.canRetryLastTurn).toBe(false)

    await act(async () => hook.cancelStream())
    await waitForState(() => expect(hook.isStreaming).toBe(false))
  })

  it('reports a step-limit pause once per turn', async () => {
    const Probe = () => {
      hook = useChatStream({})

      return null
    }

    act(() => root.render(<Probe />))

    fetchMock.mockImplementation(() => {
      const stream = new ReadableStream<UIMessageChunk>({
        start(controller) {
          controller.enqueue({
            type: 'start',
            messageId: 'paused-turn',
            messageMetadata: { traceId: 'trace-1' },
          })
          controller.enqueue({ type: 'text-start', id: 'text-1' })
          controller.enqueue({
            type: 'text-delta',
            id: 'text-1',
            delta: 'Working on it',
          })
          controller.enqueue({ type: 'text-end', id: 'text-1' })
          controller.enqueue({
            type: 'finish',
            messageMetadata: { traceId: 'trace-1', finishReason: 'tool-calls' },
          })
          controller.close()
        },
      })

      return Promise.resolve(createUIMessageStreamResponse({ stream }))
    })

    act(() => hook.sendMessage('Build a pipe'))
    await waitForState(() => expect(hook.hasHitStepLimit).toBe(true))
    act(() => root.render(<Probe />))

    const stepLimitCalls = capture.mock.calls.filter(
      ([event]) => event === 'ai_builder:step_limit_reached',
    )

    expect(stepLimitCalls).toStrictEqual([
      ['ai_builder:step_limit_reached', { trace_id: 'trace-1' }],
    ])
    expect(capture).not.toHaveBeenCalledWith('ai_builder:stream_stopped')
  })

  it('leaves the retry trace empty when the stopped turn sent no metadata', async () => {
    const Probe = () => {
      hook = useChatStream({})

      return null
    }

    act(() => root.render(<Probe />))

    fetchMock
      .mockImplementationOnce(() => {
        const stream = new ReadableStream<UIMessageChunk>({
          start(controller) {
            controller.enqueue({
              type: 'start',
              messageId: 'earlier-turn',
              messageMetadata: { traceId: 'trace-earlier' },
            })
            controller.enqueue({ type: 'finish' })
            controller.close()
          },
        })

        return Promise.resolve(createUIMessageStreamResponse({ stream }))
      })
      .mockImplementationOnce((_input, init) => {
        const stream = new ReadableStream<UIMessageChunk>({
          start(controller) {
            init?.signal?.addEventListener('abort', () => {
              controller.error(new DOMException('Stopped', 'AbortError'))
            })
          },
        })

        return Promise.resolve(createUIMessageStreamResponse({ stream }))
      })

    act(() => hook.sendMessage('First'))
    await waitForState(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    await waitForState(() => expect(hook.isStreaming).toBe(false))
    act(() => hook.sendMessage('Second'))
    await waitForState(() => expect(hook.isStreaming).toBe(true))
    await act(async () => hook.cancelStream())
    await waitForState(() => expect(hook.isStreaming).toBe(false))

    fetchMock.mockImplementation(() => new Promise(() => undefined))
    act(() => hook.retryLastTurn())

    expect(capture).toHaveBeenCalledWith('ai_builder:retry_clicked', {
      trace_id: undefined,
    })
  })

  it('reports each retry with the trace of the attempt it retries', async () => {
    const Probe = () => {
      hook = useChatStream({})

      return null
    }

    act(() => root.render(<Probe />))

    const stoppableStream = (init?: RequestInit, traceId?: string) => {
      const stream = new ReadableStream<UIMessageChunk>({
        start(controller) {
          init?.signal?.addEventListener('abort', () => {
            controller.error(new DOMException('Stopped', 'AbortError'))
          })

          if (traceId) {
            controller.enqueue({
              type: 'start',
              messageId: 'final-turn',
              messageMetadata: { traceId },
            })
          }
        },
      })

      return Promise.resolve(createUIMessageStreamResponse({ stream }))
    }

    fetchMock
      .mockImplementationOnce((_input, init) =>
        stoppableStream(init, 'trace-first-attempt'),
      )
      .mockImplementation((_input, init) => stoppableStream(init))

    act(() => hook.sendMessage('Build a pipe'))
    await waitForState(() => expect(hook.isStreaming).toBe(true))
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    await act(async () => hook.cancelStream())
    await waitForState(() => expect(hook.isStreaming).toBe(false))

    act(() => hook.retryLastTurn())
    await waitForState(() => expect(hook.isStreaming).toBe(true))
    await act(async () => hook.cancelStream())
    await waitForState(() => expect(hook.isStreaming).toBe(false))

    act(() => hook.retryLastTurn())

    const retryTraces = capture.mock.calls
      .filter(([event]) => event === 'ai_builder:retry_clicked')
      .map(([, properties]) => properties?.trace_id)

    expect(retryTraces).toStrictEqual(['trace-first-attempt', undefined])

    await act(async () => hook.cancelStream())
  })
})
