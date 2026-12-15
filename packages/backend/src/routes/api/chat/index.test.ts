import { trace } from '@opentelemetry/api'
import type { Request, Response } from 'express'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  writerWrite: vi.fn(),
  // streamText's mock can't await onFinish itself (it must return
  // { toUIMessageStream } synchronously, matching the real SDK's contract),
  // so it stashes the promise here for tests to await before asserting on
  // anything onFinish does asynchronously (Flow/Connection lookups, writes).
  onFinishPromise: Promise.resolve() as Promise<unknown>,
  observationSpan: { end: vi.fn() },
  finishUsage: {
    steps: [] as unknown[],
    totalUsage: { inputTokens: 0, cachedInputTokens: 0 },
  },
  findAccessibleFlow: vi.fn(),
  listConnections: vi.fn(),
}))

vi.mock('@ai-sdk/mcp', () => ({
  experimental_createMCPClient: vi.fn(),
}))

vi.mock('ai', async (importOriginal) => {
  const actual = await importOriginal<typeof import('ai')>()

  return {
    ...actual,
    streamText: vi
      .fn()
      .mockImplementation(
        ({
          onFinish,
        }: {
          onFinish?: (event: { text: string }) => Promise<void>
        }) => {
          if (onFinish) {
            mocks.onFinishPromise = onFinish({ text: '', ...mocks.finishUsage })
          }

          return { toUIMessageStream: vi.fn().mockReturnValue({}) }
        },
      ),
    createUIMessageStream: vi
      .fn()
      .mockImplementation(
        ({ execute }: { execute: (arg: { writer: unknown }) => unknown }) => {
          void execute({
            writer: { merge: vi.fn(), write: mocks.writerWrite },
          })

          return {}
        },
      ),
    createUIMessageStreamResponse: vi.fn().mockReturnValue(new Response()),
    convertToModelMessages: vi.fn((msgs) => msgs),
  }
})

vi.mock('@/models/flow', () => ({
  default: { query: vi.fn() },
}))

vi.mock('@/models/connection', () => ({
  default: { query: vi.fn() },
}))

vi.mock('@/services/mcp/list-connections', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/services/mcp/list-connections')>()
  return {
    ...actual,
    listConnectionsService: mocks.listConnections,
  }
})

vi.mock('@/helpers/ai/get-prompt', () => ({
  getPrompt: vi.fn().mockResolvedValue({
    prompt: 'You are a helpful assistant. Support: {{SUPPORT_FORM_URL}}',
    toJSON: () => ({}),
  }),
}))

vi.mock('@/helpers/build-system-prompt', () => ({
  buildSystemPrompt: vi.fn((prompt: string) => prompt),
}))

vi.mock('@/helpers/launch-darkly', () => ({
  getAllLdFlags: vi.fn().mockResolvedValue({}),
  getRestrictedAppKeys: vi.fn().mockReturnValue([]),
}))

vi.mock('@/helpers/ai/get-ai-builder-flag', () => ({
  getAiBuilderFlag: vi.fn().mockReturnValue({
    enabled: true,
    config: {
      chatPromptName: 'chat',
      chatSummaryPromptName: 'chat-summary',
      version: 'production',
      disabledMcpServers: [],
    },
  }),
}))

vi.mock('@/helpers/pair', () => ({
  model: { modelId: 'mock-model' },
}))

vi.mock('@/helpers/stream', () => ({
  pipeWebResponseToExpress: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('@/helpers/mcp-bridge-tools', () => ({
  createMcpBridgeTools: vi.fn().mockReturnValue({ plumber_tool: vi.fn() }),
}))

vi.mock('jsonwebtoken', () => ({
  default: { sign: vi.fn().mockReturnValue('mock-internal-token') },
}))

vi.mock('@langfuse/tracing', () => ({
  // Mirrors the real observe: the span ends when the handler settles unless endOnExit is false.
  observe: vi.fn(
    (fn: (...args: unknown[]) => unknown, options?: { endOnExit?: boolean }) =>
      async (...args: unknown[]) => {
        try {
          return await fn(...args)
        } finally {
          if (options?.endOnExit !== false) {
            mocks.observationSpan.end()
          }
        }
      },
  ),
  getActiveTraceId: vi.fn().mockReturnValue('trace-123'),
  updateActiveObservation: vi.fn(),
  updateActiveTrace: vi.fn(),
}))

vi.mock('@opentelemetry/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@opentelemetry/api')>()

  return {
    ...actual,
    trace: {
      ...actual.trace,
      getActiveSpan: vi.fn().mockReturnValue({ end: vi.fn() }),
    },
  }
})

import { experimental_createMCPClient } from '@ai-sdk/mcp'
import { buildPipeSubjectSentence, parsePipeId } from '@plumber/shared'
import { convertToModelMessages, createUIMessageStream, streamText } from 'ai'
import type { StreamTextTransform, TextStreamPart, ToolSet } from 'ai'

import { getAiBuilderFlag } from '@/helpers/ai/get-ai-builder-flag'
import { getPrompt } from '@/helpers/ai/get-prompt'
import { getAllLdFlags } from '@/helpers/launch-darkly'
import logger from '@/helpers/logger'
import { pipeWebResponseToExpress } from '@/helpers/stream'
import Connection from '@/models/connection'

// @ts-expect-error top-level await is supported by Vitest's ESM runner
const { default: router } = await import('./index')

const makeReq = (body = {}) => ({
  body: {
    messages: [{ role: 'user', parts: [{ type: 'text', text: 'hello' }] }],
    ...body,
  },
  context: {
    currentUser: {
      id: 'user-1',
      email: 'test@example.com',
      withAccessibleFlows: () => ({
        findOne: mocks.findAccessibleFlow,
      }),
    },
  },
})

const makeRes = () => ({
  status: vi.fn().mockReturnThis(),
  json: vi.fn(),
  headersSent: false,
  end: vi.fn(),
})

import { createMcpBridgeTools } from '@/helpers/mcp-bridge-tools'

// Runs the route's support URL transform over a model reply that writes the placeholder.
const streamSupportLink = async (): Promise<string> => {
  const [[{ experimental_transform }]] = vi.mocked(streamText).mock.calls

  const transform = (
    experimental_transform as StreamTextTransform<ToolSet>[]
  )[1]({ tools: {}, stopStream: () => {} })

  const reader = new ReadableStream<TextStreamPart<ToolSet>>({
    start(controller) {
      controller.enqueue({
        type: 'text-delta',
        id: 't1',
        text: '{{SUPPORT_FORM_URL}}',
      })
      controller.enqueue({ type: 'text-end', id: 't1' })
      controller.close()
    },
  })
    .pipeThrough(transform)
    .getReader()

  let text = ''

  for (;;) {
    const { done, value } = await reader.read()

    if (done) {
      return text
    }

    if (value.type === 'text-delta') {
      text += value.text
    }
  }
}

describe('chat handler — GitBook MCP integration', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('passes merged gitbook + bridge tools and stopWhen to streamText when MCP client connects', async () => {
    const mockGitbookTools = {
      search_documentation: vi.fn(),
      get_page: vi.fn(),
    }

    const mockBridgeTools = { list_apps: vi.fn() }
    const mockClose = vi.fn().mockResolvedValue(undefined)
    vi.mocked(experimental_createMCPClient).mockResolvedValue({
      tools: vi.fn().mockResolvedValue(mockGitbookTools),
      close: mockClose,
    } as unknown as Awaited<ReturnType<typeof experimental_createMCPClient>>)
    vi.mocked(createMcpBridgeTools).mockReturnValue(
      mockBridgeTools as unknown as ReturnType<typeof createMcpBridgeTools>,
    )

    const handler = router.stack[0].route!.stack[0].handle
    // oxlint-disable-next-line typescript/no-explicit-any
    await handler(makeReq() as any, makeRes() as any, vi.fn())

    expect(streamText).toHaveBeenCalledWith(
      expect.objectContaining({
        tools: { ...mockGitbookTools, ...mockBridgeTools },
        stopWhen: expect.anything(),
      }),
    )
    expect(mockClose).toHaveBeenCalledOnce()

    expect(createUIMessageStream).toHaveBeenCalledWith(
      expect.objectContaining({
        onError: expect.any(Function),
      }),
    )

    const toUIMessageStream =
      vi.mocked(streamText).mock.results[0]?.value?.toUIMessageStream

    expect(toUIMessageStream).toHaveBeenCalledWith(
      expect.objectContaining({
        onError: expect.any(Function),
      }),
    )
  })

  it('calls streamText with only bridge tools and logs error when GitBook MCP client fails', async () => {
    const mockBridgeTools = { plumber_tool: vi.fn() }
    vi.mocked(experimental_createMCPClient).mockRejectedValue(
      new Error('connection refused'),
    )
    vi.mocked(createMcpBridgeTools).mockReturnValue(
      mockBridgeTools as unknown as ReturnType<typeof createMcpBridgeTools>,
    )

    const handler = router.stack[0].route!.stack[0].handle
    // oxlint-disable-next-line typescript/no-explicit-any
    await handler(makeReq() as any, makeRes() as any, vi.fn())

    expect(streamText).toHaveBeenCalledWith(
      expect.objectContaining({
        tools: { ...mockBridgeTools },
      }),
    )
  })

  it('streams the support form URL with the chat ID pre-filled', async () => {
    const handler = router.stack[0].route!.stack[0].handle
    await handler(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      makeReq({ chatId: '123e4567-e89b-12d3-a456-426614174000' }) as any,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      makeRes() as any,
      vi.fn(),
    )

    await expect(streamSupportLink()).resolves.toBe(
      'https://form.gov.sg/64929532701266001209ac32?6a979221b8ae314641032f5c=123e4567-e89b-12d3-a456-426614174000',
    )
  })

  it('streams the bare support form URL when chatId is absent', async () => {
    const handler = router.stack[0].route!.stack[0].handle
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await handler(makeReq() as any, makeRes() as any, vi.fn())

    await expect(streamSupportLink()).resolves.toBe(
      'https://form.gov.sg/64929532701266001209ac32',
    )
  })

  it('wires the cache checkpoints and support URL transform into streamText', async () => {
    const handler = router.stack[0].route!.stack[0].handle
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await handler(makeReq() as any, makeRes() as any, vi.fn())

    const [[{ messages, prepareStep, experimental_transform }]] =
      vi.mocked(streamText).mock.calls

    expect(messages![0]).toStrictEqual(
      expect.objectContaining({
        role: 'system',
        content: expect.stringContaining('Support: {{SUPPORT_FORM_URL}}'),
        providerOptions: {
          anthropic: { cacheControl: { type: 'ephemeral' } },
        },
      }),
    )
    expect(prepareStep).toStrictEqual(expect.any(Function))
    expect(experimental_transform).toHaveLength(3)
  })

  it('passes tools to streamText in name order', async () => {
    vi.mocked(createMcpBridgeTools).mockReturnValueOnce({
      update_step: vi.fn(),
      create_pipe: vi.fn(),
    } as unknown as ReturnType<typeof createMcpBridgeTools>)
    vi.mocked(experimental_createMCPClient).mockResolvedValueOnce({
      tools: vi
        .fn()
        .mockResolvedValue({ search_docs: vi.fn(), get_page: vi.fn() }),
      close: vi.fn().mockResolvedValue(undefined),
    } as unknown as Awaited<ReturnType<typeof experimental_createMCPClient>>)
    const handler = router.stack[0].route!.stack[0].handle
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await handler(makeReq() as any, makeRes() as any, vi.fn())

    const [[{ tools }]] = vi.mocked(streamText).mock.calls
    expect(Object.keys(tools ?? {})).toStrictEqual([
      'create_pipe',
      'get_page',
      'search_docs',
      'update_step',
    ])
  })
})

describe('chat handler — GitBook MCP disabled', () => {
  const mockBridgeTools = { plumber_tool: vi.fn() }

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(getAiBuilderFlag).mockReturnValue({
      enabled: true,
      config: {
        chatPromptName: 'chat',
        chatSummaryPromptName: 'chat-summary',
        version: 'production',
        disabledMcpServers: ['gitbook'],
      },
    })
    vi.mocked(createMcpBridgeTools).mockReturnValue(
      mockBridgeTools as unknown as ReturnType<typeof createMcpBridgeTools>,
    )
    vi.mocked(experimental_createMCPClient).mockResolvedValue({
      tools: vi.fn().mockResolvedValue({ search_documentation: vi.fn() }),
      close: vi.fn().mockResolvedValue(undefined),
    } as unknown as Awaited<ReturnType<typeof experimental_createMCPClient>>)
  })

  it('does not call the GitBook MCP client and streams with bridge tools only', async () => {
    const infoSpy = vi.spyOn(logger, 'info').mockReturnValue(logger)
    const errorSpy = vi.spyOn(logger, 'error').mockReturnValue(logger)
    const warnSpy = vi.spyOn(logger, 'warn').mockReturnValue(logger)

    const handler = router.stack[0].route!.stack[0].handle
    const res = makeRes()
    // oxlint-disable-next-line typescript/no-explicit-any
    await handler(makeReq() as any, res as any, vi.fn())

    expect(experimental_createMCPClient).not.toHaveBeenCalled()
    expect(streamText).toHaveBeenCalledWith(
      expect.objectContaining({
        tools: mockBridgeTools,
      }),
    )
    expect(res.status).not.toHaveBeenCalled()
    expect(infoSpy).toHaveBeenCalledWith(
      'Starting AI chat stream',
      expect.objectContaining({ disabledMcpServers: ['gitbook'] }),
    )
    expect(errorSpy).not.toHaveBeenCalled()
    expect(warnSpy).not.toHaveBeenCalled()

    infoSpy.mockRestore()
    errorSpy.mockRestore()
    warnSpy.mockRestore()
  })

  it('streams a conversation that already contains a completed GitBook dynamic-tool part', async () => {
    const actual = await vi.importActual<typeof import('ai')>('ai')
    vi.mocked(convertToModelMessages).mockImplementationOnce(
      actual.convertToModelMessages,
    )

    const handler = router.stack[0].route!.stack[0].handle
    const res = makeRes()
    await handler(
      makeReq({
        messages: [
          {
            role: 'user',
            parts: [
              {
                type: 'text',
                text: 'what data classification can plumber handle?',
              },
            ],
          },
          {
            role: 'assistant',
            parts: [
              { type: 'step-start' },
              {
                type: 'dynamic-tool',
                toolCallId: 'tool-123',
                toolName: 'searchDocumentation',
                state: 'output-available',
                input: { query: 'data classification' },
                output: {
                  content: [
                    {
                      type: 'text',
                      text: 'Plumber handles Restricted and Sensitive-Normal.',
                    },
                  ],
                },
              },
              {
                type: 'text',
                text: 'Plumber handles Restricted and Sensitive-Normal data.',
              },
            ],
          },
          {
            role: 'user',
            parts: [{ type: 'text', text: 'thanks' }],
          },
        ],
      }) as unknown as Request,
      res as unknown as Response,
      vi.fn(),
    )

    expect(res.status).not.toHaveBeenCalled()
    expect(experimental_createMCPClient).not.toHaveBeenCalled()
    expect(streamText).toHaveBeenCalledWith(
      expect.objectContaining({
        tools: mockBridgeTools,
        messages: expect.arrayContaining([
          expect.objectContaining({
            role: 'tool',
            content: expect.arrayContaining([
              expect.objectContaining({
                type: 'tool-result',
                toolCallId: 'tool-123',
                toolName: 'searchDocumentation',
              }),
            ]),
          }),
        ]),
      }),
    )
  })
})

describe('chat handler continuation', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('retains completed tool results and drops interrupted calls on Continue', async () => {
    const actual = await vi.importActual<typeof import('ai')>('ai')
    vi.mocked(convertToModelMessages).mockImplementationOnce(
      actual.convertToModelMessages,
    )
    const pipeId = '123e4567-e89b-12d3-a456-426614174000'
    const handler = router.stack[0].route!.stack[0].handle
    await handler(
      makeReq({
        messages: [
          {
            role: 'user',
            parts: [{ type: 'text', text: 'Create a pipe' }],
          },
          {
            role: 'assistant',
            parts: [
              { type: 'step-start' },
              {
                type: 'tool-create_pipe',
                toolCallId: 'create-1',
                state: 'output-available',
                input: { name: 'My pipe', steps: [] },
                output: { pipeId },
              },
              {
                type: 'tool-get_flow',
                toolCallId: 'interrupted-1',
                state: 'input-available',
                input: { pipeId },
              },
            ],
          },
          {
            role: 'user',
            parts: [
              { type: 'text', text: 'Please continue from where you stopped.' },
            ],
          },
        ],
      }) as unknown as Request,
      makeRes() as unknown as Response,
      vi.fn(),
    )

    expect(streamText).toHaveBeenCalledWith(
      expect.objectContaining({
        messages: [
          expect.objectContaining({ role: 'system' }),
          { role: 'user', content: [{ type: 'text', text: 'Create a pipe' }] },
          {
            role: 'assistant',
            content: [
              {
                type: 'tool-call',
                toolCallId: 'create-1',
                toolName: 'create_pipe',
                input: { name: 'My pipe', steps: [] },
              },
            ],
          },
          {
            role: 'tool',
            content: [
              {
                type: 'tool-result',
                toolCallId: 'create-1',
                toolName: 'create_pipe',
                output: { type: 'json', value: { pipeId } },
              },
            ],
          },
          {
            role: 'user',
            content: [
              { type: 'text', text: 'Please continue from where you stopped.' },
            ],
          },
        ],
      }),
    )
  })

  it('allows 20 model steps and signals tool-call pauses in finish metadata', async () => {
    const handler = router.stack[0].route!.stack[0].handle
    await handler(
      makeReq() as unknown as Request,
      makeRes() as unknown as Response,
      vi.fn(),
    )

    const [{ stopWhen }] = vi.mocked(streamText).mock.calls[0]
    const condition = Array.isArray(stopWhen) ? stopWhen[0] : stopWhen

    // Only the step count matters to the SDK condition.
    const steps = Array.from({ length: 19 }, () => ({})) as Parameters<
      NonNullable<typeof condition>
    >[0]['steps']

    const stopsAfter19Steps = await condition?.({ steps })
    expect(stopsAfter19Steps).toBe(false)

    const stopsAfter20Steps = await condition?.({ steps: [...steps, steps[0]] })
    expect(stopsAfter20Steps).toBe(true)

    const { toUIMessageStream } = vi.mocked(streamText).mock.results[0].value
    const { messageMetadata } = toUIMessageStream.mock.calls[0][0]
    expect(
      messageMetadata({ part: { type: 'finish', finishReason: 'tool-calls' } }),
    ).toStrictEqual({
      traceId: 'trace-123',
      model: 'mock-model',
      finishReason: 'tool-calls',
    })
    expect(
      messageMetadata({ part: { type: 'text-delta', text: 'Working' } }),
    ).not.toHaveProperty('finishReason')
  })
})

describe('chat handler — data-columnTable emission', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    // Explicitly reset the flag mock's return value in case block order
    // changes in the future — vi.clearAllMocks() does not reset it.
    vi.mocked(getAiBuilderFlag).mockReturnValue({
      enabled: true,
      config: {
        chatPromptName: 'chat',
        chatSummaryPromptName: 'chat-summary',
        version: 'production',
        disabledMcpServers: [],
      },
    })
  })

  it('emits data-columnTable when the response contains a COLUMN_TABLE_DATA block', async () => {
    const columnTableText = `Some intro text
<!-- COLUMN_TABLE_DATA
Q: Which columns should be included?
STEP_ID: 123e4567-e89b-12d3-a456-426614174000
FIELD: columns
- ID: col1, NAME: Name, DRAFT: John, INCLUDE: true
-->`

    vi.mocked(streamText).mockImplementationOnce((({
      onFinish,
    }: {
      onFinish?: (event: { text: string }) => Promise<void>
    }) => {
      if (onFinish) {
        mocks.onFinishPromise = onFinish({
          text: columnTableText,
          ...mocks.finishUsage,
        })
      }

      return { toUIMessageStream: vi.fn().mockReturnValue({}) }
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    }) as unknown as typeof streamText)

    const handler = router.stack[0].route!.stack[0].handle
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await handler(makeReq() as any, makeRes() as any, vi.fn())
    await mocks.onFinishPromise

    expect(mocks.writerWrite).toHaveBeenCalledWith({
      type: 'data-columnTable',
      data: {
        question: 'Which columns should be included?',
        stepId: '123e4567-e89b-12d3-a456-426614174000',
        field: 'columns',
        rows: [{ id: 'col1', name: 'Name', draft: 'John', include: true }],
      },
    })
  })
})

describe('chat handler — data-pipeState connectionLabel resolution', () => {
  const PIPE_ID = '123e4567-e89b-12d3-a456-426614174000'

  const mockFlowSteps = (steps: unknown[]) => {
    mocks.findAccessibleFlow.mockResolvedValue({
      $relatedQuery: vi.fn().mockReturnValue({
        orderBy: vi.fn().mockResolvedValue(steps),
      }),
    })
  }

  const mockConnections = (connections: unknown[]) => {
    vi.mocked(Connection.query).mockReturnValue({
      findByIds: vi.fn().mockResolvedValue(connections),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any)
  }

  const getWrittenPipeState = () => {
    const call = mocks.writerWrite.mock.calls.find(
      ([part]) => part.type === 'data-pipeState',
    )

    return call?.[0].data
  }

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(getAiBuilderFlag).mockReturnValue({
      enabled: true,
      config: {
        chatPromptName: 'chat',
        chatSummaryPromptName: 'chat-summary',
        version: 'production',
        disabledMcpServers: [],
      },
    })
    // Simulate a create_pipe (or similar) tool call having already set the
    // active pipe, the same way onPipeChange is invoked in real usage.
    vi.mocked(createMcpBridgeTools).mockImplementation(
      (_user, _traceId, onPipeChange) => {
        onPipeChange?.(PIPE_ID)

        return { plumber_tool: vi.fn() } as unknown as ReturnType<
          typeof createMcpBridgeTools
        >
      },
    )
  })

  it('includes connectionLabel resolved from the connection screenName', async () => {
    mockFlowSteps([
      {
        id: 'step-1',
        appKey: 'slack',
        key: 'sendMessageToChannel',
        type: 'action',
        position: 1,
        status: 'completed',
        parameters: { channel: 'general' },
        connectionId: 'conn-1',
      },
    ])
    mockConnections([
      { id: 'conn-1', formattedData: { screenName: 'My Workspace' } },
    ])

    const handler = router.stack[0].route!.stack[0].handle
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await handler(makeReq() as any, makeRes() as any, vi.fn())
    await mocks.onFinishPromise

    expect(getWrittenPipeState()).toStrictEqual(
      expect.objectContaining({
        pipeId: PIPE_ID,
        steps: [
          expect.objectContaining({
            id: 'step-1',
            parameters: { channel: 'general' },
            connectionId: 'conn-1',
            connectionLabel: 'My Workspace',
          }),
        ],
      }),
    )
  })

  it('sets connectionLabel to null when the step has no connection assigned', async () => {
    mockFlowSteps([
      {
        id: 'step-1',
        appKey: 'formsg',
        key: 'newSubmission',
        type: 'trigger',
        position: 1,
        status: 'incomplete',
        parameters: {},
        connectionId: null,
      },
    ])
    mockConnections([])

    const handler = router.stack[0].route!.stack[0].handle
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await handler(makeReq() as any, makeRes() as any, vi.fn())
    await mocks.onFinishPromise

    expect(getWrittenPipeState().steps).toStrictEqual([
      expect.objectContaining({ connectionId: null, connectionLabel: null }),
    ])
    expect(vi.mocked(Connection.query)).not.toHaveBeenCalled()
  })

  it('sets connectionLabel to null when the referenced connection no longer exists', async () => {
    mockFlowSteps([
      {
        id: 'step-1',
        appKey: 'slack',
        key: 'sendMessageToChannel',
        type: 'action',
        position: 1,
        status: 'incomplete',
        parameters: {},
        connectionId: 'conn-deleted',
      },
    ])
    // Dangling reference: the connection was deleted/inaccessible.
    mockConnections([])

    const handler = router.stack[0].route!.stack[0].handle
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await handler(makeReq() as any, makeRes() as any, vi.fn())
    await mocks.onFinishPromise

    expect(getWrittenPipeState().steps).toStrictEqual([
      expect.objectContaining({
        connectionId: 'conn-deleted',
        connectionLabel: null,
      }),
    ])
  })

  it('dedupes connection lookups when multiple steps share the same connectionId', async () => {
    mockFlowSteps([
      {
        id: 'step-1',
        appKey: 'slack',
        key: 'sendMessageToChannel',
        type: 'action',
        position: 1,
        status: 'completed',
        parameters: {},
        connectionId: 'conn-1',
      },
      {
        id: 'step-2',
        appKey: 'slack',
        key: 'sendMessageToChannel',
        type: 'action',
        position: 2,
        status: 'completed',
        parameters: {},
        connectionId: 'conn-1',
      },
    ])

    const findByIds = vi
      .fn()
      .mockResolvedValue([
        { id: 'conn-1', formattedData: { screenName: 'My Workspace' } },
      ])

    vi.mocked(Connection.query).mockReturnValue({
      findByIds,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any)

    const handler = router.stack[0].route!.stack[0].handle
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await handler(makeReq() as any, makeRes() as any, vi.fn())
    await mocks.onFinishPromise

    expect(findByIds).toHaveBeenCalledOnce()
    expect(findByIds).toHaveBeenCalledWith(['conn-1'])
    expect(
      getWrittenPipeState().steps.map(
        (s: { connectionLabel: string | null }) => s.connectionLabel,
      ),
    ).toStrictEqual(['My Workspace', 'My Workspace'])
  })
})

describe('chat handler — observation span lifecycle', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

  const deferred = <T = void>() => {
    let resolve!: (value: T) => void
    let reject!: (reason: unknown) => void

    const promise = new Promise<T>((res, rej) => {
      resolve = res
      reject = rej
    })

    return { promise, resolve, reject }
  }

  // The real response stream closes only after onFinish has finished.
  const mockDrain = (drained: Promise<void>) => {
    vi.mocked(pipeWebResponseToExpress).mockImplementationOnce(async () => {
      await mocks.onFinishPromise
      await drained
    })
  }

  const startHandler = (next = vi.fn()) => {
    const handler = router.stack[0].route!.stack[0].handle

    // oxlint-disable-next-line typescript/no-explicit-any
    return handler(makeReq() as any, makeRes() as any, next) as Promise<void>
  }

  it('ends the observation span once, only after the response stream drains', async () => {
    const drain = deferred()
    mockDrain(drain.promise)

    const handled = startHandler()
    await flush()

    // onFinish has run, but the stream is still open.
    expect(mocks.observationSpan.end).not.toHaveBeenCalled()

    drain.resolve()
    await handled

    expect(mocks.observationSpan.end).toHaveBeenCalledOnce()
    // Never end the AI SDK's own ai.streamText span from the callbacks.
    expect(trace.getActiveSpan).not.toHaveBeenCalled()
  })

  it('waits for onFinish processing after a non-terminal onError', async () => {
    const flowLookup = deferred<null>()
    mocks.findAccessibleFlow.mockReturnValueOnce(flowLookup.promise)
    vi.mocked(createMcpBridgeTools).mockImplementationOnce(
      (_user, _traceId, onPipeChange) => {
        onPipeChange?.('123e4567-e89b-12d3-a456-426614174000')
        return {} as ReturnType<typeof createMcpBridgeTools>
      },
    )
    vi.mocked(streamText).mockImplementationOnce((({
      onFinish,
      onError,
    }: {
      onFinish: (event: object) => Promise<void>
      onError: (event: { error: unknown }) => void
    }) => {
      onError({ error: new Error('boom') })
      mocks.onFinishPromise = onFinish({ text: '', ...mocks.finishUsage })

      return { toUIMessageStream: vi.fn().mockReturnValue({}) }
    }) as unknown as typeof streamText)
    mockDrain(Promise.resolve())

    const handled = startHandler()
    await flush()

    // onError has fired, but onFinish is still loading the pipe state.
    expect(mocks.observationSpan.end).not.toHaveBeenCalled()

    flowLookup.resolve(null)
    await handled

    expect(mocks.findAccessibleFlow).toHaveBeenCalledOnce()
    expect(mocks.observationSpan.end).toHaveBeenCalledOnce()
  })

  it('ends the span once when the handler fails before streamText starts', async () => {
    vi.mocked(getPrompt).mockRejectedValueOnce(new Error('prompt down'))

    await startHandler()

    expect(streamText).not.toHaveBeenCalled()
    expect(mocks.observationSpan.end).toHaveBeenCalledOnce()
  })

  it('ends the span once when the handler rejects before the try block', async () => {
    const error = new Error('ld down')
    vi.mocked(getAllLdFlags).mockRejectedValueOnce(error)
    const next = vi.fn()

    await startHandler(next)

    expect(next).toHaveBeenCalledExactlyOnceWith(error)

    expect(streamText).not.toHaveBeenCalled()
    expect(mocks.observationSpan.end).toHaveBeenCalledOnce()
  })
})

describe('chat handler — selected pipe preview seeding', () => {
  const PIPE_ID = '123e4567-e89b-12d3-a456-426614174000'

  function selectionMessage() {
    const pipeId = parsePipeId(PIPE_ID)
    if (!pipeId) {
      throw new Error('fixture is not a pipe id')
    }
    return {
      role: 'user',
      parts: [
        {
          type: 'text',
          text: buildPipeSubjectSentence({
            displayName: 'Leave form',
            pipeId,
            place: 'opening',
          }),
        },
      ],
    }
  }

  function writtenPartTypes() {
    return mocks.writerWrite.mock.calls.map(([part]) => part.type)
  }

  function finishWithText(text: string) {
    const finish = ({
      onFinish,
    }: {
      onFinish?: (event: { text: string }) => Promise<void>
    }) => {
      if (onFinish) {
        mocks.onFinishPromise = onFinish({ text })
      }
      return { toUIMessageStream: vi.fn().mockReturnValue({}) }
    }
    vi.mocked(streamText).mockImplementationOnce(
      finish as unknown as typeof streamText,
    )
  }

  async function runTurn(messages: unknown[]) {
    const handler = router.stack[0].route!.stack[0].handle
    // oxlint-disable-next-line typescript/no-explicit-any
    await handler(makeReq({ messages }) as any, makeRes() as any, vi.fn())
    await mocks.onFinishPromise
  }

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(getAiBuilderFlag).mockReturnValue({
      enabled: true,
      config: {
        chatPromptName: 'chat',
        chatSummaryPromptName: 'chat-summary',
        version: 'production',
        disabledMcpServers: [],
      },
    })
    const bridgeTools = { plumber_tool: vi.fn() }
    vi.mocked(createMcpBridgeTools).mockReturnValue(
      bridgeTools as unknown as ReturnType<typeof createMcpBridgeTools>,
    )
    mocks.findAccessibleFlow.mockResolvedValue({
      active: false,
      $relatedQuery: vi.fn().mockReturnValue({
        orderBy: vi.fn().mockResolvedValue([]),
      }),
    })
  })

  it('opens the selected pipe on the selection turn', async () => {
    await runTurn([selectionMessage()])

    const pipeState = mocks.writerWrite.mock.calls.find(
      ([part]) => part.type === 'data-pipeState',
    )
    expect(pipeState?.[0].data.pipeId).toBe(PIPE_ID)
  })

  it('emits the selected pipe before a pipe a tool touches later in the turn', async () => {
    const OTHER_PIPE_ID = '223e4567-e89b-12d3-a456-426614174000'
    vi.mocked(createMcpBridgeTools).mockImplementationOnce(
      (_user, _traceId, onPipeChange) => {
        onPipeChange?.(OTHER_PIPE_ID)
        return {} as ReturnType<typeof createMcpBridgeTools>
      },
    )

    await runTurn([selectionMessage()])

    const pipeIds = mocks.writerWrite.mock.calls
      .filter(([part]) => part.type === 'data-pipeState')
      .map(([part]) => part.data.pipeId)
    expect(pipeIds).toEqual([PIPE_ID, OTHER_PIPE_ID])
  })

  it('keeps a workflow proposal when no pipe tool ran', async () => {
    finishWithText('<!-- WORKFLOW_METADATA {} -->')

    await runTurn([selectionMessage()])

    expect(writtenPartTypes()).toContain('data-isChatReady')
    expect(writtenPartTypes()).not.toContain('data-pipeState')
  })

  it('drops the connected-form reminder while a selected pipe is editable', async () => {
    mocks.listConnections.mockResolvedValue([
      { id: 'conn-1', verified: true, label: 'Leave form' },
    ])
    const formMessage = {
      role: 'user',
      parts: [
        {
          type: 'text',
          text: 'I\'ve connected my FormSG form "Leave form" (id: conn-1).',
        },
      ],
    }
    function systemPrompt() {
      const call = vi.mocked(streamText).mock.lastCall
      return call?.[0].messages
        ?.filter((m) => m.role === 'system')
        .map((m) => m.content)
        .join('\n\n')
    }

    await runTurn([formMessage])
    expect(systemPrompt()).toContain('connection_id "conn-1"')

    await runTurn([formMessage, selectionMessage()])
    expect(systemPrompt()).not.toContain('connection_id "conn-1"')
  })
})
