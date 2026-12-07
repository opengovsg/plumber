import type { LanguageModel, ModelMessage } from 'ai'
import { simulateReadableStream, stepCountIs, streamText } from 'ai'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import {
  callInputUsage,
  createCacheBreakpointPreparer,
  createCallUsageTracker,
  sumCacheWriteInputTokens,
  summarizeCallUsage,
} from './cache-breakpoints'

const CACHE_CONTROL = { cacheControl: { type: 'ephemeral' } }

function cachedIndexes(messages: ModelMessage[]): number[] {
  return messages.flatMap((message, index) =>
    message.providerOptions?.anthropic?.cacheControl ? [index] : [],
  )
}

const system: ModelMessage = { role: 'system', content: 'prompt' }
const user: ModelMessage = { role: 'user', content: 'hello' }
const assistant: ModelMessage = {
  role: 'assistant',
  content: [
    { type: 'tool-call', toolCallId: 'a', toolName: 'list_apps', input: {} },
  ],
}
const tool: ModelMessage = {
  role: 'tool',
  content: [
    {
      type: 'tool-result',
      toolCallId: 'a',
      toolName: 'list_apps',
      output: { type: 'json', value: [] },
    },
  ],
}

describe('createCacheBreakpointPreparer', () => {
  it("marks the previous turn's user message on a turn's first step", () => {
    const prepare = createCacheBreakpointPreparer()
    const nextUser: ModelMessage = { role: 'user', content: 'thanks' }

    const { messages } = prepare({
      messages: [system, user, assistant, tool, assistant, tool, nextUser],
    })

    expect(cachedIndexes(messages)).toEqual([1, 6])
  })

  it('moves the conversation breakpoint each step and keeps only the previous one', () => {
    const prepare = createCacheBreakpointPreparer()
    const history: ModelMessage[] = [
      { ...system, providerOptions: { anthropic: CACHE_CONTROL } },
      user,
    ]

    expect(cachedIndexes(prepare({ messages: history }).messages)).toEqual([
      0, 1,
    ])
    history.push(assistant, tool)
    expect(cachedIndexes(prepare({ messages: history }).messages)).toEqual([
      0, 1, 3,
    ])
    history.push(assistant, tool)
    expect(cachedIndexes(prepare({ messages: history }).messages)).toEqual([
      0, 3, 5,
    ])
  })

  it('does not mutate the input messages', () => {
    const prepare = createCacheBreakpointPreparer()
    const input = [system, user]

    prepare({ messages: input })

    expect(user.providerOptions).toBeUndefined()
  })

  it('keeps other anthropic provider options on the message', () => {
    const prepare = createCacheBreakpointPreparer()
    const message: ModelMessage = {
      ...user,
      providerOptions: { anthropic: { foo: 'bar' }, other: { baz: 1 } },
    }

    const { messages } = prepare({ messages: [message] })

    expect(messages[0].providerOptions).toEqual({
      anthropic: { foo: 'bar', ...CACHE_CONTROL },
      other: { baz: 1 },
    })
  })
})

describe('sumCacheWriteInputTokens', () => {
  it('sums cache writes across steps and skips steps without them', () => {
    expect(
      sumCacheWriteInputTokens([
        { providerMetadata: { anthropic: { cacheCreationInputTokens: 100 } } },
        { providerMetadata: { anthropic: { cacheCreationInputTokens: null } } },
        {},
        { providerMetadata: { anthropic: { cacheCreationInputTokens: 20 } } },
      ]),
    ).toBe(120)
  })
})

describe('callInputUsage', () => {
  it('adds uncached input, cache reads and cache writes', () => {
    expect(
      callInputUsage({
        usage: { inputTokens: 900, cachedInputTokens: 50_000 },
        providerMetadata: { anthropic: { cacheCreationInputTokens: 4000 } },
      }),
    ).toBe(54_900)
  })

  it('returns undefined when the call reported no usage', () => {
    expect(callInputUsage({ usage: {} })).toBeUndefined()
  })
})

describe('summarizeCallUsage', () => {
  it('keeps the peak across calls and omits an unknown last call', () => {
    expect(
      summarizeCallUsage([
        { usage: { inputTokens: 10, cachedInputTokens: 1000 } },
        { usage: {} },
      ]),
    ).toEqual({ peakCallInputUsage: 1010 })
  })

  it('reports nothing for a turn with no usage', () => {
    expect(summarizeCallUsage([])).toEqual({})
  })
})

type StreamPart = Record<string, unknown>

function finishPart(
  finishReason: 'tool-calls' | 'stop',
  usage: { inputTokens?: number; cachedInputTokens?: number },
  cacheWrites?: number,
): StreamPart {
  return {
    type: 'finish',
    finishReason,
    usage: { ...usage, outputTokens: 1, totalTokens: undefined },
    ...(cacheWrites !== undefined && {
      providerMetadata: {
        anthropic: { cacheCreationInputTokens: cacheWrites },
      },
    }),
  }
}

async function finishMetadata(callStreams: StreamPart[][]) {
  let call = 0
  const model = {
    specificationVersion: 'v2',
    provider: 'mock',
    modelId: 'mock',
    supportedUrls: {},
    doGenerate: async () => {
      throw new Error('not used')
    },
    doStream: async () => ({
      stream: simulateReadableStream({ chunks: callStreams[call++] }),
    }),
  } as unknown as LanguageModel
  const tracker = createCallUsageTracker()
  const result = streamText({
    model,
    prompt: 'build a pipe',
    tools: {
      list_apps: { inputSchema: z.object({}), execute: async () => 'ok' },
    },
    stopWhen: stepCountIs(callStreams.length),
  })
  let metadata: unknown
  for await (const chunk of result.toUIMessageStream({
    messageMetadata: ({ part }) => {
      tracker.record(part)
      return part.type === 'finish' ? tracker.usage() : undefined
    },
  })) {
    if (chunk.type === 'finish') {
      metadata = chunk.messageMetadata
    }
  }
  return metadata
}

describe('createCallUsageTracker with the AI SDK stream', () => {
  const toolCall: StreamPart[] = [
    { type: 'stream-start', warnings: [] },
    { type: 'tool-call', toolCallId: 'a', toolName: 'list_apps', input: '{}' },
  ]
  const text: StreamPart[] = [
    { type: 'stream-start', warnings: [] },
    { type: 'text-start', id: 't' },
    { type: 'text-delta', id: 't', delta: 'Done' },
    { type: 'text-end', id: 't' },
  ]

  it('reports the last and peak call across a two-call turn', async () => {
    expect(
      await finishMetadata([
        [
          ...toolCall,
          finishPart(
            'tool-calls',
            { inputTokens: 10, cachedInputTokens: 1000 },
            90,
          ),
        ],
        [
          ...text,
          finishPart('stop', { inputTokens: 5, cachedInputTokens: 600 }),
        ],
      ]),
    ).toEqual({ lastCallInputUsage: 605, peakCallInputUsage: 1100 })
  })

  it('omits the last call when the provider reported no usage', async () => {
    expect(
      await finishMetadata([
        [
          ...toolCall,
          finishPart('tool-calls', {
            inputTokens: 10,
            cachedInputTokens: 1000,
          }),
        ],
        [...text, finishPart('stop', {})],
      ]),
    ).toEqual({ peakCallInputUsage: 1010 })
  })
})
