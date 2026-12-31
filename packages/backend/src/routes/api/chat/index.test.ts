import { once } from 'node:events'

import type { JSONRPCRequest, JSONRPCResponse, MCPTransport } from '@ai-sdk/mcp'
import { experimental_createMCPClient } from '@ai-sdk/mcp'
import type { LanguageModelV2StreamPart } from '@ai-sdk/provider'
import { TextPromptClient } from '@langfuse/client'
import {
  context,
  diag,
  DiagLogLevel,
  propagation,
  trace,
} from '@opentelemetry/api'
import type { DiagLogFunction } from '@opentelemetry/api'
import { node } from '@opentelemetry/sdk-node'
import {
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from '@opentelemetry/sdk-trace-base'
import { buildPipeSubjectSentence, parsePipeId } from '@plumber/shared'
import {
  parseJsonEventStream,
  simulateReadableStream,
  uiMessageChunkSchema,
} from 'ai'
import type { UIMessageChunk } from 'ai'
import type { NextFunction, Response } from 'express'
import type { QueryResultRow } from 'pg'
import type { Mock, MockInstance } from 'vitest'
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'
import { z } from 'zod'

import { AI_CHAT_GENERIC_ERROR_MESSAGE } from '@/helpers/ai/get-ai-chat-error-message'
import { getPrompt } from '@/helpers/ai/get-prompt'
import { getAllLdFlags, getRestrictedAppKeys } from '@/helpers/launch-darkly'
import { logger } from '@/helpers/logger'
import { createMcpBridgeTools } from '@/helpers/mcp-bridge-tools'
import { model } from '@/helpers/pair'
import Connection from '@/models/connection'
import User from '@/models/user'
import { REDACTED_VALUE } from '@/services/mcp/get-flow'
import { buildExpressResponse } from '@/test/express-response'
import { recordModelQueries } from '@/test/record-queries'
import type { QueryRecording } from '@/test/record-queries'

import router from './index'
import type { ChatRequest } from './schema'

// GitBook is a remote MCP server.
vi.mock('@ai-sdk/mcp', async (importOriginal) => ({
  ...(await importOriginal()),
  experimental_createMCPClient:
    vi.fn<(typeof import('@ai-sdk/mcp'))['experimental_createMCPClient']>(),
}))

// Loading the real module starts a LaunchDarkly client that calls LaunchDarkly.
vi.mock('@/helpers/launch-darkly', () => ({
  getAllLdFlags:
    vi.fn<(typeof import('@/helpers/launch-darkly'))['getAllLdFlags']>(),
  getRestrictedAppKeys:
    vi.fn<(typeof import('@/helpers/launch-darkly'))['getRestrictedAppKeys']>(),
}))

// Prompts come from Langfuse.
vi.mock('@/helpers/ai/get-prompt', () => ({
  getPrompt: vi.fn<(typeof import('@/helpers/ai/get-prompt'))['getPrompt']>(),
}))

// The bridge tools stay real. Tests reach its onPipeChange callback without running a pipe-changing tool.
vi.mock('@/helpers/mcp-bridge-tools', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/helpers/mcp-bridge-tools')>()

  return {
    ...actual,
    createMcpBridgeTools: vi.fn<typeof actual.createMcpBridgeTools>(
      actual.createMcpBridgeTools,
    ),
  }
})

const USER_ID = '7c9e6679-7425-40de-944b-e07fc1f90ae7'
const PIPE_ID = '0b5f4c1e-2f1a-4c55-9a3e-6d1f0e8b7a21'
const CONNECTION_ID = '5a8d9c7e-1b2f-4e3a-8c6d-9f0e1a2b3c4d'
const DELETED_CONNECTION_ID = 'e1f2a3b4-c5d6-4e7f-8a9b-0c1d2e3f4a5b'
const FORM_CONNECTION_ID = '9d8c7b6a-5f4e-4d3c-8b2a-1f0e9d8c7b6a'
const CHAT_ID = '123e4567-e89b-12d3-a456-426614174000'

const CACHE_CONTROL = { anthropic: { cacheControl: { type: 'ephemeral' } } }

const currentUser = User.fromJson({ id: USER_ID, email: 'test@example.com' })

const helloMessages: ChatRequest['messages'] = [
  { role: 'user', parts: [{ type: 'text', text: 'hello' }] },
]

const aiBuilderFlags = (disabledMcpServers: string[] = []) => ({
  'ai-builder': {
    enabled: true,
    config: {
      chatPromptName: 'chat',
      chatSummaryPromptName: 'chat-summary',
      version: 'production',
      disabledMcpServers,
    },
  },
})

const chatPrompt = new TextPromptClient({
  name: 'chat',
  version: 1,
  prompt: 'You are a helpful assistant. Support: {{SUPPORT_FORM_URL}}',
  config: {},
  labels: ['production'],
  tags: [],
  type: 'text',
})

const importRealBridgeTools = async () => {
  const { createMcpBridgeTools: createRealBridgeTools } = await vi.importActual<
    typeof import('@/helpers/mcp-bridge-tools')
  >('@/helpers/mcp-bridge-tools')

  return createRealBridgeTools
}

// Listed out of name order, so a missing sort shows.
const GITBOOK_TOOLS = [
  { name: 'search_documentation', inputSchema: { type: 'object' } },
  { name: 'get_page', inputSchema: { type: 'object' } },
]

const GITBOOK_TOOL_NAMES = GITBOOK_TOOLS.map(({ name }) => name)

const initializeParams = z.object({ protocolVersion: z.string() })

const answerGitbook = ({
  method,
  params,
}: JSONRPCRequest): JSONRPCResponse['result'] => {
  if (method === 'initialize') {
    const { protocolVersion } = initializeParams.parse(params)

    return {
      protocolVersion,
      capabilities: { tools: {} },
      serverInfo: { name: 'gitbook', version: '1.0.0' },
    }
  }

  if (method === 'tools/list') {
    return { tools: GITBOOK_TOOLS }
  }

  return { content: [{ type: 'text', text: 'Plumber guide page' }] }
}

// Answers the MCP handshake, tools/list and tools/call in memory, so a real client runs without calling GitBook.
const inMemoryGitbook = (): MCPTransport => {
  const transport: MCPTransport = {
    start: () => Promise.resolve(),
    close: () => Promise.resolve(),
    send: (message) => {
      if ('method' in message && 'id' in message) {
        transport.onmessage?.({
          jsonrpc: '2.0',
          id: message.id,
          result: answerGitbook(message),
        })
      }

      return Promise.resolve()
    },
  }

  return transport
}

const connectInMemoryGitbook = async () => {
  const { experimental_createMCPClient: createRealMcpClient } =
    await vi.importActual<typeof import('@ai-sdk/mcp')>('@ai-sdk/mcp')

  return createRealMcpClient({ transport: inMemoryGitbook() })
}

const USAGE = { inputTokens: 1, outputTokens: 1, totalTokens: 2 }

const textReply = (text: string): LanguageModelV2StreamPart[] => [
  { type: 'stream-start', warnings: [] },
  { type: 'text-start', id: 'text-1' },
  { type: 'text-delta', id: 'text-1', delta: text },
  { type: 'text-end', id: 'text-1' },
  { type: 'finish', finishReason: 'stop', usage: USAGE },
]

const toolCallReply = (toolName: string): LanguageModelV2StreamPart[] => [
  { type: 'stream-start', warnings: [] },
  { type: 'tool-input-start', id: 'call-1', toolName },
  { type: 'tool-input-delta', id: 'call-1', delta: '{}' },
  { type: 'tool-input-end', id: 'call-1' },
  { type: 'tool-call', toolCallId: 'call-1', toolName, input: '{}' },
  { type: 'finish', finishReason: 'tool-calls', usage: USAGE },
]

// Replaces the reply's finish usage. cacheWrites goes where Bedrock Anthropic reports it.
const withUsage = (
  parts: LanguageModelV2StreamPart[],
  usage: { inputTokens: number; cachedInputTokens: number },
  cacheWrites?: number,
): LanguageModelV2StreamPart[] =>
  parts.map((part) =>
    part.type === 'finish'
      ? {
          ...part,
          usage: { ...usage, outputTokens: 1, totalTokens: undefined },
          ...(cacheWrites !== undefined && {
            providerMetadata: {
              anthropic: { cacheCreationInputTokens: cacheWrites },
            },
          }),
        }
      : part,
  )

const modelReply = (parts: LanguageModelV2StreamPart[]) =>
  Promise.resolve({
    stream: simulateReadableStream({
      chunks: parts,
      initialDelayInMs: null,
      chunkDelayInMs: null,
    }),
  })

// Dispatches 'held' at the model's finish part and waits for 'release', so the reply stays open.
const heldModelReply = (
  parts: LanguageModelV2StreamPart[],
  gate: EventTarget,
) => {
  const pending = [...parts]

  return Promise.resolve({
    stream: new ReadableStream<LanguageModelV2StreamPart>({
      pull: async (controller) => {
        const part = pending.shift()

        if (!part) {
          controller.close()

          return
        }

        if (part.type === 'finish') {
          const released = once(gate, 'release')
          gate.dispatchEvent(new Event('held'))
          await released
        }

        controller.enqueue(part)
      },
    }),
  })
}

const COLUMN_TABLE_REPLY = `Some intro text
<!-- COLUMN_TABLE_DATA
Q: Which columns should be included?
STEP_ID: 123e4567-e89b-12d3-a456-426614174000
FIELD: columns
- ID: col1, NAME: Name, DRAFT: John, INCLUDE: true
-->`

const stepRow = (row: QueryResultRow): QueryResultRow => ({
  flow_id: PIPE_ID,
  type: 'action',
  parameters: {},
  ...row,
})

// Connections store formattedData encrypted, so the row carries what the real model encrypts.
const connectionRow = (id: string, screenName: string): QueryResultRow => {
  const connection = Connection.fromJson({
    id,
    key: 'slack',
    formattedData: { screenName },
  })

  connection.encryptData()

  return { id, key: 'slack', data: connection.data }
}

const formConnectionRow = (): QueryResultRow => {
  const connection = Connection.fromJson({
    id: FORM_CONNECTION_ID,
    key: 'formsg',
    formattedData: { screenName: 'Leave form' },
  })

  connection.encryptData()

  return {
    id: FORM_CONNECTION_ID,
    key: 'formsg',
    verified: true,
    data: connection.data,
  }
}

const selectionMessage = (): ChatRequest['messages'][number] => {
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
          pipeId,
          place: 'opening',
        }),
      },
    ],
  }
}

const formConnectedMessage: ChatRequest['messages'][number] = {
  role: 'user',
  parts: [
    {
      type: 'text',
      text: `I've connected my FormSG form "Leave form" (id: ${FORM_CONNECTION_ID}).`,
    },
  ],
}

const spanExporter = new InMemorySpanExporter()

const tracerProvider = new node.NodeTracerProvider({
  spanProcessors: [new SimpleSpanProcessor(spanExporter)],
})

const finishedSpans = (name: string) =>
  spanExporter.getFinishedSpans().filter((span) => span.name === name)

const skipToNextRoute: NextFunction = () => {}

const ignoreDiagnostic: DiagLogFunction = () => {}

const chatRoute = router.stack.find(({ route }) => route)?.route?.stack[0]

describe('chat route', () => {
  let res: Response
  let write: MockInstance<Response['write']>
  let end: MockInstance<Response['end']>
  let status: MockInstance<Response['status']>
  let doStream: MockInstance<typeof model.doStream>

  let closeGitbook: MockInstance<
    Awaited<ReturnType<typeof connectInMemoryGitbook>>['close']
  >

  let modelQueries: QueryRecording
  let pipeRow: QueryResultRow
  let stepRows: QueryResultRow[]
  let connectionRows: QueryResultRow[]
  let formConnectionRows: QueryResultRow[]
  let chatSpansAtPipeLookup: number[]
  let createRealBridgeTools: typeof createMcpBridgeTools
  let bridgeToolNames: string[]

  const postChat = async (
    body: Partial<ChatRequest> = {},
    next: NextFunction = skipToNextRoute,
  ): Promise<void> => {
    if (!chatRoute) {
      throw new Error('chat router has no route')
    }

    const { req } = res
    req.body = { messages: helloMessages, ...body }
    req.context = { req, res, currentUser, isAdminOperation: false }

    await chatRoute.handle(req, res, next)
  }

  const streamedBody = (): string =>
    [...write.mock.calls, ...end.mock.calls]
      .map(([chunk]) => String(chunk ?? ''))
      .join('')

  // Reads the body the way the frontend's chat transport does.
  const streamedChunks = async (): Promise<UIMessageChunk[]> => {
    const chunks: UIMessageChunk[] = []

    for await (const result of parseJsonEventStream({
      stream: new Blob([streamedBody()]).stream(),
      schema: uiMessageChunkSchema,
    })) {
      if (!result.success) {
        throw result.error
      }

      chunks.push(result.value)
    }

    return chunks
  }

  const streamedText = async (): Promise<string> => {
    const chunks = await streamedChunks()

    return chunks
      .flatMap((chunk) => (chunk.type === 'text-delta' ? [chunk.delta] : []))
      .join('')
  }

  const streamedData = async (type: `data-${string}`): Promise<unknown[]> => {
    const chunks = await streamedChunks()

    return chunks.flatMap((chunk) =>
      chunk.type === type && 'data' in chunk ? [chunk.data] : [],
    )
  }

  const sentPrompt = (call = 0) => doStream.mock.calls[call]?.[0].prompt ?? []

  const connectionQueries = () =>
    modelQueries.queries.filter(({ statement }) =>
      statement.startsWith('select connections.* from connections'),
    )

  const sentToolNames = (call = 0) =>
    (doStream.mock.calls[call]?.[0].tools ?? []).map(({ name }) => name)

  const replyWith = (parts: LanguageModelV2StreamPart[]) => {
    // oxlint-disable-next-line vitest/prefer-mock-return-shorthand -- each model call needs a fresh stream, and mockReturnValue would hand every call the same one.
    doStream.mockImplementation(() => modelReply(parts))
  }

  // A pipe-changing tool such as create_pipe reports its pipe the same way.
  const reportActivePipe = () => {
    vi.mocked(createMcpBridgeTools).mockImplementation(
      (user, traceId, onPipeChange, onStepUpdate) => {
        onPipeChange?.(PIPE_ID)

        return createRealBridgeTools(user, traceId, onPipeChange, onStepUpdate)
      },
    )
  }

  beforeAll(async () => {
    tracerProvider.register()
    createRealBridgeTools = await importRealBridgeTools()
    bridgeToolNames = Object.keys(createRealBridgeTools(currentUser, ''))
  })

  beforeEach(async () => {
    vi.resetAllMocks()
    vi.mocked(getAllLdFlags).mockResolvedValue(aiBuilderFlags())
    vi.mocked(getRestrictedAppKeys).mockReturnValue([])
    vi.mocked(getPrompt).mockResolvedValue(chatPrompt)
    vi.mocked(createMcpBridgeTools).mockImplementation(createRealBridgeTools)

    const gitbook = await connectInMemoryGitbook()
    closeGitbook = vi.spyOn(gitbook, 'close')
    vi.mocked(experimental_createMCPClient).mockResolvedValue(gitbook)

    doStream = vi.spyOn(model, 'doStream')
    replyWith(textReply('Hello there'))

    res = buildExpressResponse()
    write = vi.spyOn(res, 'write')
    end = vi.spyOn(res, 'end')
    status = vi.spyOn(res, 'status')

    pipeRow = { name: 'Leave form', active: false }
    stepRows = []
    connectionRows = []
    formConnectionRows = []
    chatSpansAtPipeLookup = []

    modelQueries = recordModelQueries(({ statement, bindings }) => {
      if (statement.startsWith('select flows.*')) {
        chatSpansAtPipeLookup.push(finishedSpans('ai-chat-stream').length)

        return {
          rows:
            bindings.includes(PIPE_ID) && bindings.includes(USER_ID)
              ? [{ ...pipeRow, id: PIPE_ID, user_id: USER_ID, role: 'owner' }]
              : [],
        }
      }

      if (statement.startsWith('select steps.* from steps')) {
        return { rows: bindings.includes(PIPE_ID) ? stepRows : [] }
      }

      if (
        statement.startsWith('select connections.* from connections') &&
        bindings.includes('formsg')
      ) {
        return { rows: formConnectionRows }
      }

      if (statement.startsWith('select connections.* from connections')) {
        return {
          rows: connectionRows.filter(({ id }) => bindings.includes(id)),
        }
      }
    })
  })

  afterEach(() => {
    modelQueries.restore()
    vi.restoreAllMocks()
    spanExporter.reset()
  })

  afterAll(async () => {
    await tracerProvider.shutdown()
    trace.disable()
    context.disable()
    propagation.disable()
  })

  describe('GitBook MCP integration', () => {
    it('passes merged gitbook + bridge tools to the model and closes the MCP client', async () => {
      await postChat()

      expect(new Set(sentToolNames())).toStrictEqual(
        new Set([...GITBOOK_TOOL_NAMES, ...bridgeToolNames]),
      )
      expect(closeGitbook).toHaveBeenCalledOnce()
    })

    it('streams the generic error message instead of a raw model error', async () => {
      doStream.mockRejectedValue(
        new Error('litellm.APIError: Bedrock fallback dump'),
      )

      await postChat()

      await expect(streamedChunks()).resolves.toContainEqual({
        type: 'error',
        errorText: AI_CHAT_GENERIC_ERROR_MESSAGE,
      })
      expect(streamedBody()).not.toContain('litellm')
    })

    it('streams the generic error message instead of a raw error from building the stream', async () => {
      vi.mocked(createMcpBridgeTools).mockImplementationOnce(() => {
        throw new Error('litellm.APIError: Bedrock fallback dump')
      })

      await postChat()

      await expect(streamedChunks()).resolves.toContainEqual({
        type: 'error',
        errorText: AI_CHAT_GENERIC_ERROR_MESSAGE,
      })
      expect(streamedBody()).not.toContain('litellm')
    })

    it('passes only the bridge tools and logs an error when GitBook MCP client fails', async () => {
      const logError = vi.spyOn(logger, 'error')
      vi.mocked(experimental_createMCPClient).mockRejectedValue(
        new Error('connection refused'),
      )

      await postChat()

      expect(new Set(sentToolNames())).toStrictEqual(new Set(bridgeToolNames))
      expect(logError).toHaveBeenCalledWith(
        'Failed to connect to GitBook MCP server',
        expect.objectContaining({ error: 'connection refused' }),
      )
    })

    it('streams the support form URL with the chat ID pre-filled', async () => {
      replyWith(textReply('{{SUPPORT_FORM_URL}}'))

      await postChat({ chatId: CHAT_ID })

      await expect(streamedText()).resolves.toBe(
        `https://form.gov.sg/64929532701266001209ac32?6a979221b8ae314641032f5c=${CHAT_ID}`,
      )
    })

    it('streams the bare support form URL when chatId is absent', async () => {
      replyWith(textReply('{{SUPPORT_FORM_URL}}'))

      await postChat()

      await expect(streamedText()).resolves.toBe(
        'https://form.gov.sg/64929532701266001209ac32',
      )
    })

    it('marks the system prompt and the latest message as cache checkpoints', async () => {
      await postChat()

      const prompt = sentPrompt()
      const [latest] = prompt.slice(-1)

      expect(prompt[0]).toStrictEqual(
        expect.objectContaining({
          role: 'system',
          content: expect.stringContaining('Support: {{SUPPORT_FORM_URL}}'),
          providerOptions: CACHE_CONTROL,
        }),
      )
      expect(latest).toStrictEqual(
        expect.objectContaining({
          role: 'user',
          providerOptions: CACHE_CONTROL,
        }),
      )
    })

    it('repairs a malformed streamed tool name and streams the reply word by word', async () => {
      doStream
        .mockReturnValueOnce(modelReply(toolCallReply('get_page" />')))
        .mockReturnValueOnce(modelReply(textReply('Found the guide page')))

      await postChat()

      const chunks = await streamedChunks()

      expect(chunks).toContainEqual(
        expect.objectContaining({
          type: 'tool-output-available',
          toolCallId: 'call-1',
        }),
      )
      expect(
        new Set(
          chunks.flatMap((chunk) =>
            'toolName' in chunk ? [chunk.toolName] : [],
          ),
        ),
      ).toStrictEqual(new Set(['get_page']))
      expect(
        chunks.flatMap((chunk) =>
          chunk.type === 'text-delta' ? [chunk.delta] : [],
        ),
      ).toStrictEqual(['Found ', 'the ', 'guide ', 'page'])
    })

    it('passes tools to the model in name order', async () => {
      await postChat()

      const names = sentToolNames()

      expect(names).toStrictEqual(expect.arrayContaining(GITBOOK_TOOL_NAMES))
      expect(
        names.filter((name, index) => index > 0 && names[index - 1] > name),
      ).toStrictEqual([])
    })
  })

  describe('GitBook MCP disabled', () => {
    beforeEach(() => {
      vi.mocked(getAllLdFlags).mockResolvedValue(aiBuilderFlags(['gitbook']))
    })

    it('does not call the GitBook MCP client and streams with bridge tools only', async () => {
      const logInfo = vi.spyOn(logger, 'info')
      const logError = vi.spyOn(logger, 'error')
      const logWarn = vi.spyOn(logger, 'warn')

      await postChat()

      expect(experimental_createMCPClient).not.toHaveBeenCalled()
      expect(new Set(sentToolNames())).toStrictEqual(new Set(bridgeToolNames))
      expect(status).not.toHaveBeenCalled()
      expect(logInfo).toHaveBeenCalledWith(
        'Starting AI chat stream',
        expect.objectContaining({ disabledMcpServers: ['gitbook'] }),
      )
      expect(logError).not.toHaveBeenCalled()
      expect(logWarn).not.toHaveBeenCalled()
    })

    it('streams a conversation that already contains a completed GitBook dynamic-tool part', async () => {
      await postChat({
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
      })

      expect(status).not.toHaveBeenCalled()
      expect(experimental_createMCPClient).not.toHaveBeenCalled()
      expect(new Set(sentToolNames())).toStrictEqual(new Set(bridgeToolNames))
      expect(sentPrompt()).toContainEqual(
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
      )
    })
  })

  describe('continuation', () => {
    it('retains completed tool results and drops interrupted calls on Continue', async () => {
      await postChat({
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
                output: { pipeId: CHAT_ID },
              },
              {
                type: 'tool-get_flow',
                toolCallId: 'interrupted-1',
                state: 'input-available',
                input: { pipeId: CHAT_ID },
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
      })

      // oxlint-disable-next-line vitest/prefer-strict-equal -- the SDK sets unused providerOptions keys to undefined. toEqual ignores them, as the old toHaveBeenCalledWith did.
      expect(sentPrompt()).toEqual([
        expect.objectContaining({ role: 'system' }),
        {
          role: 'user',
          content: [{ type: 'text', text: 'Create a pipe' }],
          providerOptions: CACHE_CONTROL,
        },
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
              output: { type: 'json', value: { pipeId: CHAT_ID } },
            },
          ],
        },
        {
          role: 'user',
          content: [
            { type: 'text', text: 'Please continue from where you stopped.' },
          ],
          providerOptions: CACHE_CONTROL,
        },
      ])
    })

    it('allows 20 model steps and signals tool-call pauses in finish metadata', async () => {
      replyWith(toolCallReply('get_page'))

      await postChat()

      expect(doStream).toHaveBeenCalledTimes(20)

      const [chatSpan] = finishedSpans('ai-chat-stream')
      const { traceId } = chatSpan.spanContext()
      const chunks = await streamedChunks()

      const metadataBeforeFinish = chunks.flatMap((chunk) =>
        chunk.type !== 'finish' && 'messageMetadata' in chunk
          ? [chunk.messageMetadata]
          : [],
      )

      expect(metadataBeforeFinish).toContainEqual({
        traceId,
        model: model.modelId,
      })
      expect(metadataBeforeFinish).not.toContainEqual(
        expect.objectContaining({ finishReason: expect.anything() }),
      )
      expect(chunks).toContainEqual({
        type: 'finish',
        messageMetadata: {
          traceId,
          model: model.modelId,
          finishReason: 'tool-calls',
          lastCallInputUsage: USAGE.inputTokens,
          peakCallInputUsage: USAGE.inputTokens,
        },
      })
    })

    it('reports the last and peak model call prompt size', async () => {
      const logInfo = vi.spyOn(logger, 'info')
      doStream
        .mockReturnValueOnce(
          modelReply(
            withUsage(
              toolCallReply('get_page'),
              { inputTokens: 10, cachedInputTokens: 1000 },
              90,
            ),
          ),
        )
        .mockReturnValueOnce(
          modelReply(
            withUsage(textReply('Done'), {
              inputTokens: 5,
              cachedInputTokens: 600,
            }),
          ),
        )

      await postChat()

      const callUsage = { lastCallInputUsage: 605, peakCallInputUsage: 1100 }

      await expect(streamedChunks()).resolves.toContainEqual(
        expect.objectContaining({
          type: 'finish',
          messageMetadata: expect.objectContaining(callUsage),
        }),
      )
      expect(logInfo).toHaveBeenCalledWith(
        'Stream finished',
        expect.objectContaining({ finishReason: 'stop', ...callUsage }),
      )
    })

    it('omits the last call when the final model request fails', async () => {
      const logInfo = vi.spyOn(logger, 'info')
      doStream
        .mockReturnValueOnce(
          modelReply(
            withUsage(toolCallReply('get_page'), {
              inputTokens: 100,
              cachedInputTokens: 1000,
            }),
          ),
        )
        .mockRejectedValueOnce(new Error('Bedrock throttled'))

      await postChat()
      await streamedChunks()

      expect(logInfo).toHaveBeenCalledWith(
        'Stream finished',
        expect.objectContaining({ peakCallInputUsage: 1100 }),
      )
      expect(logInfo).not.toHaveBeenCalledWith(
        'Stream finished',
        expect.objectContaining({ lastCallInputUsage: expect.anything() }),
      )
    })
  })

  describe('data-columnTable emission', () => {
    it('emits data-columnTable when the response contains a COLUMN_TABLE_DATA block', async () => {
      replyWith(textReply(COLUMN_TABLE_REPLY))

      await postChat()

      await expect(streamedData('data-columnTable')).resolves.toStrictEqual([
        {
          question: 'Which columns should be included?',
          stepId: '123e4567-e89b-12d3-a456-426614174000',
          field: 'columns',
          rows: [{ id: 'col1', name: 'Name', draft: 'John', include: true }],
        },
      ])
    })
  })

  describe('data-pipeState connectionLabel resolution', () => {
    beforeEach(() => {
      reportActivePipe()
    })

    it('includes connectionLabel resolved from the connection screenName', async () => {
      stepRows = [
        stepRow({
          id: 'step-1',
          app_key: 'slack',
          key: 'sendMessageToChannel',
          position: 1,
          status: 'completed',
          parameters: { channel: 'general' },
          connection_id: CONNECTION_ID,
        }),
      ]
      connectionRows = [connectionRow(CONNECTION_ID, 'My Workspace')]

      await postChat()

      await expect(streamedData('data-pipeState')).resolves.toStrictEqual([
        {
          pipeId: PIPE_ID,
          steps: [
            expect.objectContaining({
              id: 'step-1',
              parameters: { channel: 'general' },
              connectionId: CONNECTION_ID,
              connectionLabel: 'My Workspace',
            }),
          ],
        },
      ])
    })

    it('sets connectionLabel to null when the step has no connection assigned', async () => {
      stepRows = [
        stepRow({
          id: 'step-1',
          app_key: 'formsg',
          key: 'newSubmission',
          type: 'trigger',
          position: 1,
          status: 'incomplete',
          connection_id: null,
        }),
      ]

      await postChat()

      await expect(streamedData('data-pipeState')).resolves.toStrictEqual([
        {
          pipeId: PIPE_ID,
          steps: [
            expect.objectContaining({
              connectionId: null,
              connectionLabel: null,
            }),
          ],
        },
      ])
      expect(connectionQueries()).toHaveLength(0)
    })

    it('sets connectionLabel to null when the referenced connection no longer exists', async () => {
      stepRows = [
        stepRow({
          id: 'step-1',
          app_key: 'slack',
          key: 'sendMessageToChannel',
          position: 1,
          status: 'incomplete',
          connection_id: DELETED_CONNECTION_ID,
        }),
      ]

      await postChat()

      await expect(streamedData('data-pipeState')).resolves.toStrictEqual([
        {
          pipeId: PIPE_ID,
          steps: [
            expect.objectContaining({
              connectionId: DELETED_CONNECTION_ID,
              connectionLabel: null,
            }),
          ],
        },
      ])
    })

    it('dedupes connection lookups when multiple steps share the same connectionId', async () => {
      stepRows = [1, 2].map((position) =>
        stepRow({
          id: `step-${position}`,
          app_key: 'slack',
          key: 'sendMessageToChannel',
          position,
          status: 'completed',
          connection_id: CONNECTION_ID,
        }),
      )
      connectionRows = [connectionRow(CONNECTION_ID, 'My Workspace')]

      await postChat()

      expect(connectionQueries()).toStrictEqual([
        expect.objectContaining({ bindings: [CONNECTION_ID] }),
      ])
      await expect(streamedData('data-pipeState')).resolves.toStrictEqual([
        {
          pipeId: PIPE_ID,
          steps: [
            expect.objectContaining({ connectionLabel: 'My Workspace' }),
            expect.objectContaining({ connectionLabel: 'My Workspace' }),
          ],
        },
      ])
    })
  })

  describe('selected pipe', () => {
    const systemPrompt = () =>
      sentPrompt()
        .flatMap((message) =>
          message.role === 'system' ? [message.content] : [],
        )
        .join('\n\n')

    it('opens the selected pipe on the selection turn', async () => {
      await postChat({ messages: [selectionMessage()] })

      await expect(streamedData('data-pipeState')).resolves.toStrictEqual([
        { pipeId: PIPE_ID, steps: [] },
      ])
    })

    it('redacts stored credentials from the selected pipe preview', async () => {
      stepRows = [
        stepRow({
          id: 'step-1',
          app_key: 'custom-api',
          key: 'httpRequest',
          position: 1,
          parameters: {
            url: 'https://example.com/api',
            customHeaders: [{ key: 'Authorization', value: 'Bearer sk-live' }],
          },
        }),
      ]

      await postChat({ messages: [selectionMessage()] })

      await expect(streamedData('data-pipeState')).resolves.toStrictEqual([
        {
          pipeId: PIPE_ID,
          steps: [
            expect.objectContaining({
              parameters: {
                url: 'https://example.com/api',
                customHeaders: [
                  { key: 'Authorization', value: REDACTED_VALUE },
                ],
              },
            }),
          ],
        },
      ])
    })

    it('keeps a workflow proposal when no pipe tool ran', async () => {
      replyWith(textReply('<!-- WORKFLOW_METADATA {} -->'))

      await postChat({ messages: [selectionMessage()] })

      await expect(streamedData('data-isChatReady')).resolves.not.toHaveLength(
        0,
      )
      await expect(streamedData('data-pipeState')).resolves.toStrictEqual([])
    })

    it('keeps the connected-form reminder without a selected pipe', async () => {
      formConnectionRows = [formConnectionRow()]

      await postChat({ messages: [formConnectedMessage] })

      expect(systemPrompt()).toContain(`connection_id "${FORM_CONNECTION_ID}"`)
    })

    it('drops the connected-form reminder while a selected pipe is editable', async () => {
      formConnectionRows = [formConnectionRow()]

      await postChat({
        messages: [formConnectedMessage, selectionMessage()],
      })

      expect(systemPrompt()).not.toContain(FORM_CONNECTION_ID)
    })
  })

  describe('observation span lifecycle', () => {
    let diagWarn: Mock<DiagLogFunction>
    let diagError: Mock<DiagLogFunction>

    beforeEach(() => {
      diagWarn = vi.fn<DiagLogFunction>()
      diagError = vi.fn<DiagLogFunction>()
      diag.setLogger(
        {
          verbose: ignoreDiagnostic,
          debug: ignoreDiagnostic,
          info: ignoreDiagnostic,
          warn: diagWarn,
          error: diagError,
        },
        DiagLogLevel.WARN,
      )
    })

    afterEach(() => {
      diag.disable()
    })

    it('ends the observation span once, only after the response stream drains', async () => {
      const gate = new EventTarget()
      doStream.mockReturnValue(heldModelReply(textReply('Hello there'), gate))
      const held = once(gate, 'held')

      const handled = postChat()
      await held

      // The model is mid-reply, so the response stream is still open.
      expect(finishedSpans('ai-chat-stream')).toHaveLength(0)

      gate.dispatchEvent(new Event('release'))
      await handled

      expect(finishedSpans('ai-chat-stream')).toHaveLength(1)
      // Never end the AI SDK's own ai.streamText span from the callbacks.
      expect(finishedSpans('ai.streamText')).toHaveLength(1)
      expect(diagWarn).not.toHaveBeenCalled()
      expect(diagError).not.toHaveBeenCalled()
    })

    it('waits for onFinish processing after a non-terminal onError', async () => {
      const logError = vi.spyOn(logger, 'error')
      reportActivePipe()
      replyWith([
        { type: 'stream-start', warnings: [] },
        { type: 'error', error: new Error('boom') },
        ...textReply('Hello there').slice(1),
      ])

      await postChat()

      expect(logError).toHaveBeenCalledWith(
        'Error generating chat response',
        expect.objectContaining({ error: 'boom' }),
      )
      // onFinish loaded the pipe state while the span was still open.
      expect(chatSpansAtPipeLookup).toStrictEqual([0])
      await expect(streamedData('data-pipeState')).resolves.toHaveLength(1)
      expect(finishedSpans('ai-chat-stream')).toHaveLength(1)
    })

    it('ends the span once when the handler fails before streamText starts', async () => {
      vi.mocked(getPrompt).mockRejectedValueOnce(new Error('prompt down'))

      await postChat()

      expect(doStream).not.toHaveBeenCalled()
      expect(finishedSpans('ai-chat-stream')).toHaveLength(1)
    })

    it('ends the span once when the handler rejects before the try block', async () => {
      const error = new Error('ld down')
      vi.mocked(getAllLdFlags).mockRejectedValueOnce(error)
      const next = vi.fn<(error?: unknown) => void>()

      await postChat({}, next)

      expect(next).toHaveBeenCalledExactlyOnceWith(error)

      expect(doStream).not.toHaveBeenCalled()
      expect(finishedSpans('ai-chat-stream')).toHaveLength(1)
    })
  })
})
