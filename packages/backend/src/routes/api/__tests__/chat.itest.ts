import { IncomingMessage, ServerResponse } from 'node:http'
import { Socket } from 'node:net'

import type { IJSONValue } from '@plumber/types'
import { fromPartial } from '@total-typescript/shoehorn'
import express from 'express'
import type { NextFunction, Request, Response } from 'express'
import type { MockInstance } from 'vitest'
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'

import { GITBOOK_MCP_SERVER } from '@/config/flags'
import * as launchDarkly from '@/helpers/launch-darkly'
import { setLdFlags } from '@/test/launch-darkly-flags'
import { mockBedrockStream } from '@/test/msw/bedrock'
import { mockLangfusePrompt } from '@/test/msw/langfuse'
import { server } from '@/test/msw/server'

// The handlers under test never call next.
const noopNext: NextFunction = () => {
  throw new Error('next should not be called')
}

const bedrock = mockBedrockStream('Hello there')

const sentMessages = () => bedrock.requests[0]?.messages ?? []

const systemPrompt = () =>
  (bedrock.requests[0]?.system ?? []).map((block) => block.text).join('')

vi.mock('jsonwebtoken', () => ({
  default: { sign: vi.fn().mockReturnValue('mock-internal-token') },
}))

vi.mock('@/helpers/stream', () => ({
  pipeWebResponseToExpress: mocks.pipeWebResponseToExpress,
}))

vi.mock('@/helpers/logger', () => ({
  default: {
    info: vi.fn(),
    warn: vi.fn(),
    error: mocks.loggerError,
  },
}))

vi.mock('@/helpers/pair', () => ({
  model: { modelId: 'test-model' },
}))

vi.mock('@/helpers/mcp-bridge-tools', () => ({
  createMcpBridgeTools: mocks.createMcpBridgeTools,
}))

describe('Chat Route Handler', () => {
  let mockReq: Partial<Request>
  let mockRes: Partial<Response>
  let postHandler: (
    req: Partial<Request>,
    res: Partial<Response>,
    next: (err?: unknown) => void,
  ) => Promise<unknown>
  let errorHandler: (typeof import('@/helpers/error-handler'))['default']

  // Load the router outside the 5s test timeout. Parallel workers make the
  // first import of this graph slow enough to flake in CI.
  beforeAll(async () => {
    const chatModule =
      (await import('../chat/index.js')) as unknown as typeof import('../chat/index.js')

    const handler = chatModule.default.stack.find((layer) =>
      layer.route?.stack.some((routeLayer) => routeLayer.method === 'post'),
    )?.route?.stack[0]?.handle

    if (!handler) {
      throw new Error('POST handler not found in chat router')
    }

    postHandler = handler
    errorHandler = (await import('@/helpers/error-handler')).default
  }, 30_000)

  // Stands in for Express: the route passes errors to next, and the global handler answers them.
  async function executeChatPostHandler(
    req: Partial<Request>,
    res: Partial<Response>,
  ) {
    return postHandler(req, res, (err) => {
      if (err) {
        errorHandler(
          err as Error,
          req as Request,
          res as Response,
          (unhandled) => {
            throw unhandled
          },
        )
      }
    })
  }

  const streamedBody = () =>
    [...vi.mocked(res.write).mock.calls, ...vi.mocked(res.end).mock.calls]
      .map(([chunk]) => String(chunk ?? ''))
      .join('')

  const expectStreamedReply = () => {
    const body = streamedBody()

    expect(body).toContain('"type":"finish"')
    expect(body).not.toContain('"type":"error"')
  }

  let getAllLdFlagsSpy: MockInstance<typeof launchDarkly.getAllLdFlags>

  beforeEach(() => {
    vi.clearAllMocks()
    bedrock.requests.splice(0)
    server.use(
      bedrock.handler,
      mockLangfusePrompt({
        name: 'chat-v0',
        label: 'production',
        prompt: 'test prompt',
      }),
    )
    // Dev envs read prompts from local files. The tests read them from Langfuse like deployed envs.
    vi.stubEnv('AI_BUILDER_PROMPT_SOURCE', 'langfuse')
    getAllLdFlagsSpy = vi.spyOn(launchDarkly, 'getAllLdFlags')

    mockReq = {
      body: {
        messages: [
          {
            role: 'user',
            parts: [{ type: 'text', text: 'Hello' }],
          },
        ],
      },
      context: fromPartial({
        currentUser: fromPartial({
          id: 'test-user-id',
          email: 'test@plumber.gov.sg',
        }),
        isAdminOperation: false,
      }),
    } as Partial<Request>

    res = buildResponse()
    vi.spyOn(res, 'write')
    vi.spyOn(res, 'end')
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  describe('Handler Behavior', () => {
    it('should process authenticated requests', async () => {
      await enableAiBuilder()

      await executeChatPostHandler(mockReq)

      expect(getAllLdFlagsSpy).toHaveBeenCalledWith('test@plumber.gov.sg')
      expect(systemPrompt()).toContain('test prompt')
      expectStreamedReply()
    })

    it('should throw error when context is missing user', async () => {
      // Simulate missing context (should be caught by middleware in production)
      mockReq.context = undefined

      await expect(executeChatPostHandler(mockReq)).rejects.toThrow()

      // Should not reach LaunchDarkly since context is missing
      expect(getAllLdFlagsSpy).not.toHaveBeenCalled()
    })

    it('should use authenticated user email for feature flag lookup', async () => {
      mockReq.context = {
        req: mockReq as Request,
        res,
        currentUser: fromPartial({
          id: 'test-user-id',
          email: 'feature-test@plumber.gov.sg',
        }),
        isAdminOperation: false,
      }

      await enableAiBuilder()

      await executeChatPostHandler(mockReq)

      expect(getAllLdFlagsSpy).toHaveBeenCalledWith(
        'feature-test@plumber.gov.sg',
      )
    })

    it('should validate request body before processing', async () => {
      mockReq.body = {
        messages: [],
      }

      await enableAiBuilder()

      await executeChatPostHandler(mockReq)

      expect(res.statusCode).toBe(400)
      expect(JSON.parse(streamedBody())).toMatchObject({
        error: 'Invalid request body',
      })
    })

    it('should accept assistant messages with empty text parts from multi-step tool use', async () => {
      // On turns after a tool call the frontend echoes the full assistant message
      // back, including the empty text part the AI SDK emits when the LLM goes
      // straight to calling a tool without generating any preamble first.
      mockReq.body = {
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
              { type: 'text', text: '' }, // empty — LLM went straight to tool call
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
              { type: 'step-start' },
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
      }

      await enableAiBuilder()

      await executeChatPostHandler(mockReq)

      // Schema accepted the payload — the model was called, not a 400
      expect(res.statusCode).toBe(200)
      expect(bedrock.requests).toHaveLength(1)
      expectStreamedReply()
    })

    it('should drop tool calls left without a result by a user stop', async () => {
      mockReq.body = {
        messages: [
          {
            role: 'user',
            parts: [{ type: 'text', text: 'create a pipe' }],
          },
          {
            role: 'assistant',
            parts: [
              { type: 'step-start' },
              {
                type: 'tool-create_pipe',
                toolCallId: 'call-1',
                state: 'input-available',
                input: { name: 'My pipe', steps: [] },
              },
            ],
          },
          {
            role: 'user',
            parts: [{ type: 'text', text: 'try again' }],
          },
        ],
      }

      await enableAiBuilder()

      await executeChatPostHandler(mockReq)

      const sentParts = sentMessages().flatMap((message) =>
        Array.isArray(message.content) ? message.content : [],
      )

      expect(sentParts).not.toContainEqual(
        expect.objectContaining({ type: 'tool_use' }),
      )
      expectStreamedReply()
    })

    it('should exclude Excel from restricted apps when user has Excel enabled', async () => {
      await enableAiBuilder({
        'app_m365-excel': true, // Excel enabled
        app_aisay: false, // Other app disabled
      })

      await executeChatPostHandler(mockReq)

      // Verify system message does not include Excel in restricted apps
      expect(systemPrompt()).toContain(
        'this user does not have access to the following apps: aisay',
      )
      expect(systemPrompt()).not.toContain('m365-excel')
    })

    it('should include Excel in restricted apps when user does not have Excel enabled', async () => {
      await enableAiBuilder({
        'app_m365-excel': false, // Excel disabled
      })

      await executeChatPostHandler(mockReq)

      // Verify system message includes Excel in restricted apps
      expect(systemPrompt()).toContain(
        'this user does not have access to the following apps: m365-excel',
      )
    })

    it('should not append restricted apps note when user has access to all apps', async () => {
      await enableAiBuilder({
        'app_m365-excel': true,
        'some-other-flag': false, // Non-app flag
      })

      await executeChatPostHandler(mockReq)

      // Verify system message does NOT include the restricted apps note
      // (no need to say "this user does not have access to: ." when list is empty)
      expect(systemPrompt()).toBe(
        "test prompt\n\nWhen you link the support form, write {{SUPPORT_FORM_URL}} exactly as the URL. The server replaces it with this chat's link.",
      )
      expect(systemPrompt()).not.toContain(
        'this user does not have access to the following apps',
      )
    })
  })

  describe('Admin User Access', () => {
    it('handler can process admin requests (blocking handled by middleware)', async () => {
      // Note: blockAdminOperations middleware blocks admin users
      // before they reach this handler. This test verifies the handler itself
      // has no admin-specific logic and would work if an admin context reached it.
      mockReq.context = {
        req: mockReq as Request,
        res,
        currentUser: fromPartial({
          id: 'admin-user-id',
          email: 'admin@plumber.gov.sg',
        }),
        isAdminOperation: true,
      }

      await enableAiBuilder()

      await executeChatPostHandler(mockReq)

      expect(getAllLdFlagsSpy).toHaveBeenCalledWith('admin@plumber.gov.sg')
    })
  })
})
