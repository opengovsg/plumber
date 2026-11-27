import { createBedrockAnthropic } from '@ai-sdk/amazon-bedrock/anthropic'
import { generateText, stepCountIs, tool } from 'ai'
import type { ModelMessage } from 'ai'
import { describe, expect, it, vi } from 'vitest'
import z from 'zod'

import { buildChatSystemMessages } from './build-chat-system-messages'
import {
  createCacheBreakpointPreparer,
  sortToolsByName,
} from './cache-breakpoints'

vi.mock(import('@/apps'), () => ({
  default: {
    'm365-excel': { key: 'm365-excel', name: 'M365 Excel' },
    slack: { key: 'slack', name: 'Slack' },
  },
}))

vi.mock(import('@/services/mcp/list-connections'), () => ({
  listConnectionsService:
    vi.fn<
      (typeof import('@/services/mcp/list-connections'))['listConnectionsService']
    >(),
}))

const BASE_PROMPT = [
  'You build pipes. Support: {{SUPPORT_FORM_URL}}',
  '| App | Key |',
  '| --- | --- |',
  '| M365 Excel | `m365-excel` |',
  '| Slack | `slack` |',
].join('\n')

type AnthropicBlock = Record<string, unknown> & { type: string }

interface AnthropicRequestBody {
  system: AnthropicBlock[]
  tools: AnthropicBlock[]
  messages: { role: string; content: AnthropicBlock[] }[]
}

const anthropicResponse = (content: unknown[], stopReason: string) =>
  new Response(
    JSON.stringify({
      id: 'msg_1',
      type: 'message',
      role: 'assistant',
      model: 'global.anthropic.claude-sonnet-5-5',
      content,
      stop_reason: stopReason,
      usage: { input_tokens: 1, output_tokens: 1 },
    }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  )

const runTwoSteps = async ({
  restrictedApps,
  history,
  withConnection,
}: {
  restrictedApps: string[]
  history: ModelMessage[]
  withConnection: boolean
}): Promise<AnthropicRequestBody[]> => {
  const fetchMock = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      anthropicResponse(
        [
          {
            type: 'tool_use',
            id: 'call-1',
            name: 'create_pipe',
            input: { name: 'My pipe' },
          },
        ],
        'tool_use',
      ),
    )
    .mockResolvedValueOnce(
      anthropicResponse([{ type: 'text', text: 'Done.' }], 'end_turn'),
    )

  const bedrock = createBedrockAnthropic({
    region: 'ap-southeast-1',
    apiKey: 'test-key',
    fetch: fetchMock,
  })

  await generateText({
    model: bedrock('global.anthropic.claude-sonnet-5-5'),
    messages: [
      ...buildChatSystemMessages({
        basePrompt: BASE_PROMPT,
        restrictedApps,
        establishedFormConnection: withConnection
          ? { connectionId: 'conn-1', formTitle: 'Leave form' }
          : null,
      }),
      ...history,
    ],
    // Deliberately out of order, as a GitBook tool list may arrive.
    tools: sortToolsByName({
      update_step: tool({
        description: 'Update a step',
        inputSchema: z.object({ step_id: z.string() }),
        execute: async () => ({ ok: true }),
      }),
      create_pipe: tool({
        description: 'Create a pipe',
        inputSchema: z.object({ name: z.string() }),
        execute: async () => ({ pipeId: 'pipe-1' }),
      }),
    }),
    prepareStep: createCacheBreakpointPreparer(),
    stopWhen: stepCountIs(2),
  })

  return fetchMock.mock.calls.map(([, init]) =>
    JSON.parse(z.string().parse(init?.body)),
  )
}

const cachedBlockPaths = (body: AnthropicRequestBody): string[] => {
  const paths: string[] = []
  body.tools.forEach(
    (block, i) => block.cache_control && paths.push(`tools.${i}`),
  )
  body.system.forEach(
    (block, i) => block.cache_control && paths.push(`system.${i}`),
  )
  body.messages.forEach((message, i) =>
    message.content.forEach(
      (block, j) => block.cache_control && paths.push(`messages.${i}.${j}`),
    ),
  )

  return paths
}

const withoutCacheControl = (blocks: AnthropicBlock[]): AnthropicBlock[] =>
  blocks.map(({ cache_control: _cacheControl, ...rest }) => ({
    ...rest,
    type: rest.type as string,
  }))

const history: ModelMessage[] = [
  { role: 'user', content: 'Make a pipe for my leave form.' },
  { role: 'assistant', content: 'Which form should I use?' },
  {
    role: 'user',
    content: [{ type: 'text', text: 'The one called "Leave form" {{x}}.' }],
  },
]

describe('Bedrock request cache boundaries', () => {
  it('shares the cached prefix across chats and puts chat-specific content after it', async () => {
    const [a] = await runTwoSteps({
      restrictedApps: [],
      history,
      withConnection: true,
    })

    const [b] = await runTwoSteps({
      restrictedApps: [],
      history: [{ role: 'user', content: 'Hi' }],
      withConnection: false,
    })

    expect(a.tools).toStrictEqual(b.tools)
    expect(a.tools.map((t) => t.name)).toStrictEqual([
      'create_pipe',
      'update_step',
    ])
    expect(a.system[0]).toStrictEqual(b.system[0])
    expect(a.system[0].cache_control).toStrictEqual({ type: 'ephemeral' })
    expect(a.system[0].text).toContain('Support: {{SUPPORT_FORM_URL}}')
    expect(a.system[0].text).not.toContain('conn-1')
    expect(a.system).toHaveLength(2)
    expect(a.system[1].cache_control).toBeUndefined()
    expect(a.system[1].text).toContain('connection_id "conn-1"')
    expect(b.system).toHaveLength(1)
  })

  it('places rolling conversation breakpoints within the 4-breakpoint limit', async () => {
    const [step1, step2] = await runTwoSteps({
      restrictedApps: [],
      history,
      withConnection: false,
    })

    expect(cachedBlockPaths(step1)).toStrictEqual([
      'system.0',
      'messages.0.0',
      'messages.2.0',
    ])
    expect(step2.messages.map((m) => m.role)).toStrictEqual([
      'user',
      'assistant',
      'user',
      'assistant',
      'user',
    ])
    expect(cachedBlockPaths(step2)).toStrictEqual([
      'system.0',
      'messages.2.0',
      'messages.4.0',
    ])
  })

  it("anchors a turn's first request on the previous user message after a long turn", async () => {
    const longTurn: ModelMessage[] = Array.from({ length: 12 }, (_, i) => [
      {
        role: 'assistant' as const,
        content: [
          {
            type: 'tool-call' as const,
            toolCallId: `old-${i}`,
            toolName: 'update_step',
            input: { step_id: `step-${i}` },
          },
        ],
      },
      {
        role: 'tool' as const,
        content: [
          {
            type: 'tool-result' as const,
            toolCallId: `old-${i}`,
            toolName: 'update_step',
            output: { type: 'json' as const, value: { ok: true } },
          },
        ],
      },
    ]).flat()

    const [step1] = await runTwoSteps({
      restrictedApps: [],
      history: [
        { role: 'user', content: 'Build the pipe.' },
        ...longTurn,
        { role: 'assistant', content: 'Done.' },
        { role: 'user', content: 'Now rename it.' },
      ],
      withConnection: false,
    })

    const lastIndex = step1.messages.length - 1
    expect(lastIndex).toBeGreaterThan(20)
    expect(cachedBlockPaths(step1)).toStrictEqual([
      'system.0',
      'messages.0.0',
      `messages.${lastIndex}.0`,
    ])
  })

  it('sends user messages unchanged apart from cache markers', async () => {
    const [step1, step2] = await runTwoSteps({
      restrictedApps: [],
      history,
      withConnection: false,
    })

    for (const body of [step1, step2]) {
      expect(withoutCacheControl(body.messages[0].content)).toStrictEqual([
        { type: 'text', text: 'Make a pipe for my leave form.' },
      ])
      expect(withoutCacheControl(body.messages[2].content)).toStrictEqual([
        { type: 'text', text: 'The one called "Leave form" {{x}}.' },
      ])
    }
  })
})
