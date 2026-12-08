import type { LanguageModelV2 } from '@ai-sdk/provider'
import {
  APICallError,
  generateText,
  simulateReadableStream,
  streamText,
  wrapLanguageModel,
} from 'ai'
import { describe, expect, it, vi } from 'vitest'

import { fallbackMiddleware } from '../bedrock-fallback'

vi.mock(import('@/helpers/logger'), () => ({
  default: {
    warn: vi.fn<(typeof import('@/helpers/logger'))['default']['warn']>(),
  },
}))

type DoGenerate = LanguageModelV2['doGenerate']

type DoStream = LanguageModelV2['doStream']

const usage = { inputTokens: 1, outputTokens: 1, totalTokens: 2 }

const generated = (
  text: string,
  finishReason: 'stop' | 'content-filter',
): Awaited<ReturnType<DoGenerate>> => ({
  content: [{ type: 'text', text }],
  finishReason,
  usage,
  warnings: [],
})

const streamed = (text: string): Awaited<ReturnType<DoStream>> => ({
  stream: simulateReadableStream({
    chunks: [
      { type: 'text-start', id: '1' },
      { type: 'text-delta', id: '1', delta: text },
      { type: 'text-end', id: '1' },
      { type: 'finish', finishReason: 'stop', usage },
    ],
  }),
})

const fail = (statusCode: number) => async () => {
  throw new APICallError({
    message: `status ${statusCode}`,
    url: 'https://bedrock.example',
    requestBodyValues: {},
    statusCode,
  })
}

const mockModel = (
  doGenerate: DoGenerate,
  doStream: DoStream,
): LanguageModelV2 => ({
  specificationVersion: 'v2',
  provider: 'mock',
  modelId: 'mock',
  supportedUrls: {},
  doGenerate: vi.fn<DoGenerate>(doGenerate),
  doStream: vi.fn<DoStream>(doStream),
})

const setup = (primary: { generate?: DoGenerate; stream?: DoStream }) => {
  const fallback = mockModel(
    async () => generated('fallback', 'stop'),
    async () => streamed('fallback'),
  )

  const model = wrapLanguageModel({
    model: mockModel(
      primary.generate ?? fail(500),
      primary.stream ?? fail(500),
    ),
    middleware: fallbackMiddleware(fallback),
  })

  return { fallback, model }
}

describe(fallbackMiddleware, () => {
  it.each([
    ['succeeds', async () => generated('primary', 'stop'), 'primary'],
    ['fails with 429', fail(429), 'fallback'],
    ['fails with 503', fail(503), 'fallback'],
    ['refuses', async () => generated('', 'content-filter'), 'fallback'],
  ])('generate: primary %s → %s', async (_, generate, expected) => {
    const { model } = setup({ generate })

    const { text } = await generateText({ model, prompt: 'hi', maxRetries: 0 })

    expect(text).toBe(expected)
  })

  it('generate: rethrows non-retryable errors without falling back', async () => {
    const { fallback, model } = setup({ generate: fail(400) })

    await expect(
      generateText({ model, prompt: 'hi', maxRetries: 0 }),
    ).rejects.toThrow('status 400')
    expect(fallback.doGenerate).not.toHaveBeenCalled()
  })

  it.each([
    ['starts', async () => streamed('primary'), 'primary'],
    ['fails to start with 503', fail(503), 'fallback'],
  ])('stream: primary %s → %s', async (_, stream, expected) => {
    const { model } = setup({ stream })

    const result = streamText({ model, prompt: 'hi', maxRetries: 0 })

    await expect(result.text).resolves.toBe(expected)
  })
})
