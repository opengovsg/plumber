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

const navigate = vi.hoisted(() =>
  vi.fn<
    (
      to: import('react-router-dom').To,
      options?: import('react-router-dom').NavigateOptions,
    ) => void
  >(),
)

vi.mock('react-router-dom', () => ({
  useNavigate: () => navigate,
  useLocation: () => ({ pathname: '/ai-builder', state: {} }),
}))

const toast = vi.hoisted(() =>
  vi.fn<
    ReturnType<(typeof import('@opengovsg/design-system-react'))['useToast']>
  >(),
)

vi.mock('@opengovsg/design-system-react', () => ({ useToast: () => toast }))

vi.mock('@/hooks/useSessionExpiredToast', () => ({
  useSessionExpiredToast: () =>
    vi.fn<
      ReturnType<
        (typeof import('@/hooks/useSessionExpiredToast'))['useSessionExpiredToast']
      >
    >(),
}))

const context = vi.hoisted(() => ({
  output: {} as Record<string, unknown>,
  flowName: 'Build with AI',
  parameterLabelsByStepId: {} as Record<string, Record<string, string>>,
}))

vi.mock('@/pages/AiBuilder/AiBuilderContext', () => ({
  useAiBuilderContext: () => ({
    output: context.output,
    flowName: context.flowName,
    parameterLabelsByStepId: context.parameterLabelsByStepId,
    chatId: 'chat-1',
    ddSessionId: '',
    refetchTestExecutionSteps: vi
      .fn<
        ReturnType<
          (typeof import('@/pages/AiBuilder/AiBuilderContext'))['useAiBuilderContext']
        >['refetchTestExecutionSteps']
      >()
      .mockResolvedValue(undefined),
  }),
}))

describe('useChatStream', () => {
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

    act(() => hook.retryLastTurn())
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

  it('shows the size-limit banner instead of a toast when the request is too large', async () => {
    const Probe = () => {
      hook = useChatStream({})

      return null
    }

    act(() => root.render(<Probe />))
    fetchMock.mockResolvedValue(new Response('Too large', { status: 413 }))

    act(() => hook.sendMessage('Add a step'))
    await waitForState(() => expect(hook.hasExceededSizeLimit).toBe(true))
    expect(toast).not.toHaveBeenCalled()
    // The draft keeps the flag, so a refresh restores the banner.
    await waitForState(() =>
      expect(navigate.mock.lastCall?.[1]?.state.exceededSizeLimit).toBe(true),
    )

    act(() => hook.resetChat())
    await waitForState(() => expect(hook.hasExceededSizeLimit).toBe(false))

    const RestoredProbe = () => {
      hook = useChatStream({ initialExceededSizeLimit: true })

      return null
    }

    act(() => root.render(<RestoredProbe />))
    expect(hook.hasExceededSizeLimit).toBe(true)
  })

  it('resends pipe step ids as a user message when a new chat starts', async () => {
    context.output = {
      pipeId: 'pipe-1',
      steps: [{ id: 'step-1', appKey: 'formsg', key: 'new', type: 'trigger' }],
    }

    const Probe = () => {
      hook = useChatStream({})

      return null
    }

    act(() => root.render(<Probe />))
    fetchMock.mockResolvedValue(new Response('Too large', { status: 413 }))

    const firstMessage = (call: number) =>
      JSON.parse(z.string().parse(fetchMock.mock.calls[call]?.[1]?.body))
        .messages[0]

    act(() => hook.sendMessage('Add a step'))
    await waitForState(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    act(() => hook.sendMessage('Add another step'))
    await waitForState(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    act(() => hook.resetChat())
    act(() => hook.sendMessage('Continue building my pipe.'))
    await waitForState(() => expect(fetchMock).toHaveBeenCalledTimes(3))

    for (const call of [0, 1, 2]) {
      expect(firstMessage(call)).toMatchObject({
        id: 'pipe-context-resync',
        role: 'user',
        parts: [
          {
            text: expect.stringMatching(/Pipe id: pipe-1[\s\S]*step-1/),
          },
        ],
      })
    }

    context.output = {}
  })

  it('rebuilds the resync when the pipe gains a step, and counts it towards the message limit', async () => {
    context.output = {
      pipeId: 'pipe-1',
      steps: [{ id: 'step-1', appKey: 'formsg', key: 'new', type: 'trigger' }],
    }

    const initialMessages: Message[] = Array.from(
      { length: MAX_MESSAGES - 3 },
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
    fetchMock.mockResolvedValue(new Response('Too large', { status: 413 }))

    const resyncText = (call: number) =>
      JSON.parse(
        z.string().parse(fetchMock.mock.calls[call]?.[1]?.body),
      ).messages.find((m: { id: string }) => m.id === 'pipe-context-resync')
        .parts[0].text

    act(() => hook.sendMessage('Add a step'))
    await waitForState(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    expect(resyncText(0)).not.toContain('step-2')

    context.output = {
      pipeId: 'pipe-1',
      steps: [
        { id: 'step-1', appKey: 'formsg', key: 'new', type: 'trigger' },
        { id: 'step-2', appKey: 'slack', key: 'send', type: 'action' },
      ],
    }
    act(() => root.render(<Probe />))
    act(() => hook.sendMessage('Add another step'))
    await waitForState(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    expect(resyncText(1)).toContain('step-2')

    // 147 saved + 2 sent + the resync reaches the backend's limit.
    await waitForState(() => expect(hook.hasReachedLimit).toBe(true))
    context.output = {}
  })

  it('sends the pipe id even when the pipe has no configured steps', async () => {
    context.output = {
      pipeId: 'pipe-1',
      steps: [{ id: 'step-1', type: 'trigger' }],
    }

    const Probe = () => {
      hook = useChatStream({})

      return null
    }

    act(() => root.render(<Probe />))
    fetchMock.mockResolvedValue(new Response('Too large', { status: 413 }))

    act(() => hook.sendMessage('Set up a trigger'))
    await waitForState(() => expect(fetchMock).toHaveBeenCalledTimes(1))

    const [first] = JSON.parse(
      z.string().parse(fetchMock.mock.calls[0]?.[1]?.body),
    ).messages

    expect(first.id).toBe('pipe-context-resync')
    expect(first.parts[0].text).toContain('Pipe id: pipe-1')
    expect(first.parts[0].text).not.toContain('step-1')
    context.output = {}
  })

  it('keeps the saved draft when a turn without a pipe snapshot finishes on a restored draft', async () => {
    context.output = { pipeId: 'pipe-1', steps: [] }
    context.flowName = 'My pipe'
    context.parameterLabelsByStepId = { 'step-1': { channel: '#ops' } }

    const Probe = () => {
      hook = useChatStream({})

      return null
    }

    act(() => root.render(<Probe />))
    fetchMock.mockImplementation(() => {
      const stream = new ReadableStream<UIMessageChunk>({
        start(controller) {
          controller.enqueue({ type: 'start', messageId: 'reply' })
          controller.enqueue({ type: 'text-start', id: 'text-1' })
          controller.enqueue({
            type: 'text-delta',
            id: 'text-1',
            delta: 'Which form?',
          })
          controller.enqueue({ type: 'text-end', id: 'text-1' })
          controller.enqueue({ type: 'finish' })
          controller.close()
        },
      })

      return Promise.resolve(createUIMessageStreamResponse({ stream }))
    })

    act(() => hook.sendMessage('Add a step'))
    await waitForState(() => expect(navigate).toHaveBeenCalled())

    expect(navigate.mock.lastCall?.[1]?.state).toMatchObject({
      output: { pipeId: 'pipe-1' },
      flowName: 'My pipe',
      parameterLabelsByStepId: { 'step-1': { channel: '#ops' } },
    })
    context.output = {}
    context.flowName = 'Build with AI'
    context.parameterLabelsByStepId = {}
  })
})
