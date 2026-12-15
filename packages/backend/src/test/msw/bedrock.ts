import { crc32 } from 'node:zlib'

import { http, HttpResponse } from 'msw'
import { z } from 'zod'

const STRING_HEADER_TYPE = 7
const PRELUDE_BYTES = 8
const CHECKSUM_BYTES = 4

const encodeHeader = ([name, value]: [string, string]): Buffer => {
  const nameBytes = Buffer.from(name)
  const valueBytes = Buffer.from(value)
  const header = Buffer.alloc(4 + nameBytes.length + valueBytes.length)

  header.writeUInt8(nameBytes.length, 0)
  nameBytes.copy(header, 1)
  header.writeUInt8(STRING_HEADER_TYPE, 1 + nameBytes.length)
  header.writeUInt16BE(valueBytes.length, 2 + nameBytes.length)
  valueBytes.copy(header, 4 + nameBytes.length)

  return header
}

// Bedrock streams AWS event stream frames, and the SDK rejects a frame whose CRC32 checksums do not match.
const encodeFrame = (headers: Record<string, string>, payload: Buffer) => {
  const headerBytes = Buffer.concat(Object.entries(headers).map(encodeHeader))

  const length =
    PRELUDE_BYTES +
    CHECKSUM_BYTES +
    headerBytes.length +
    payload.length +
    CHECKSUM_BYTES

  const frame = Buffer.alloc(length)

  frame.writeUInt32BE(length, 0)
  frame.writeUInt32BE(headerBytes.length, 4)
  frame.writeUInt32BE(crc32(frame.subarray(0, PRELUDE_BYTES)), PRELUDE_BYTES)
  headerBytes.copy(frame, PRELUDE_BYTES + CHECKSUM_BYTES)
  payload.copy(frame, PRELUDE_BYTES + CHECKSUM_BYTES + headerBytes.length)
  frame.writeUInt32BE(
    crc32(frame.subarray(0, length - CHECKSUM_BYTES)),
    length - CHECKSUM_BYTES,
  )

  return frame
}

const anthropicTextReply = (text: string) => [
  {
    type: 'message_start',
    message: {
      id: 'msg_test',
      type: 'message',
      role: 'assistant',
      model: 'test-model',
      content: [],
      stop_reason: null,
      stop_sequence: null,
      usage: { input_tokens: 3, output_tokens: 1 },
    },
  },
  {
    type: 'content_block_start',
    index: 0,
    content_block: { type: 'text', text: '' },
  },
  {
    type: 'content_block_delta',
    index: 0,
    delta: { type: 'text_delta', text },
  },
  { type: 'content_block_stop', index: 0 },
  {
    type: 'message_delta',
    delta: { stop_reason: 'end_turn', stop_sequence: null },
    usage: { output_tokens: 2 },
  },
  { type: 'message_stop' },
]

type AnthropicStreamEvent = ReturnType<typeof anthropicTextReply>[number]

const encodeAnthropicEvent = (event: AnthropicStreamEvent) =>
  encodeFrame(
    {
      ':event-type': 'chunk',
      ':content-type': 'application/json',
      ':message-type': 'event',
    },
    Buffer.from(
      JSON.stringify({
        bytes: Buffer.from(JSON.stringify(event)).toString('base64'),
      }),
    ),
  )

const anthropicRequestSchema = z.looseObject({
  system: z
    .array(z.looseObject({ type: z.string(), text: z.string() }))
    .optional(),
  messages: z.array(
    z.looseObject({
      role: z.string(),
      content: z.union([
        z.string(),
        z.array(z.looseObject({ type: z.string() })),
      ]),
    }),
  ),
})

export type AnthropicRequest = z.infer<typeof anthropicRequestSchema>

/**
 * Answers Bedrock's streaming endpoint with a fixed Anthropic text reply.
 *
 * Records each request body so tests can check the prompt the model received.
 */
export const mockBedrockStream = (replyText: string) => {
  const requests: AnthropicRequest[] = []

  const handler = http.post(
    'https://bedrock-runtime.*.amazonaws.com/model/:modelId/invoke-with-response-stream',
    async ({ request }) => {
      requests.push(anthropicRequestSchema.parse(await request.json()))

      return new HttpResponse(
        Buffer.concat(anthropicTextReply(replyText).map(encodeAnthropicEvent)),
        { headers: { 'content-type': 'application/vnd.amazon.eventstream' } },
      )
    },
  )

  return { handler, requests }
}
