import { describe, expect, it } from 'vitest'

import { chatRequestSchema } from '../../chat/schema'

describe('chatRequestSchema', () => {
  const validMessage = {
    role: 'user' as const,
    parts: [{ type: 'text' as const, text: 'Hello' }],
  }

  describe('valid requests', () => {
    it('should accept a valid request with one message', () => {
      const result = chatRequestSchema.safeParse({
        messages: [validMessage],
      })

      expect(result.success).toBeTruthy()
    })

    it('should accept a valid request with sessionId', () => {
      const result = chatRequestSchema.safeParse({
        messages: [validMessage],
        sessionId: '550e8400-e29b-41d4-a716-446655440000',
      })

      expect(result.success).toBeTruthy()
    })

    it('should accept assistant role', () => {
      const result = chatRequestSchema.safeParse({
        messages: [
          { role: 'assistant', parts: [{ type: 'text', text: 'Hi' }] },
        ],
      })

      expect(result.success).toBeTruthy()
    })

    it('should accept step-start part type', () => {
      const result = chatRequestSchema.safeParse({
        messages: [
          {
            role: 'assistant',
            parts: [
              { type: 'step-start' },
              { type: 'text', text: 'Working...' },
            ],
          },
        ],
      })

      expect(result.success).toBeTruthy()
    })

    it('should accept data-isChatReady part with flowSteps', () => {
      const result = chatRequestSchema.safeParse({
        messages: [
          {
            role: 'assistant',
            parts: [
              {
                type: 'data-isChatReady',
                data: {
                  isChatReady: true,
                  flowSteps: {
                    name: 'My Workflow',
                    trigger: {
                      type: 'trigger',
                      appKey: 'formsg',
                      key: 'newSubmission',
                      description: 'New form submission',
                    },
                    actions: [
                      {
                        type: 'action',
                        appKey: 'postman',
                        key: 'sendTransactionalEmail',
                        description: 'Send email',
                        config: { stepName: 'Send email' },
                      },
                    ],
                  },
                },
              },
            ],
          },
        ],
      })

      expect(result.success).toBeTruthy()
    })

    it('should accept data-isChatReady part with error', () => {
      const result = chatRequestSchema.safeParse({
        messages: [
          {
            role: 'assistant',
            parts: [
              {
                type: 'data-isChatReady',
                data: {
                  isChatReady: true,
                  error: 'Invalid trigger detected.',
                },
              },
            ],
          },
        ],
      })

      expect(result.success).toBeTruthy()
    })

    // TODO (kevinkim-ogp): remove this in the next release
    it('should accept data-isChatReady part with only isChatReady (legacy format)', () => {
      const result = chatRequestSchema.safeParse({
        messages: [
          {
            role: 'assistant',
            parts: [
              {
                type: 'data-isChatReady',
                data: { isChatReady: false },
              },
            ],
          },
        ],
      })

      expect(result.success).toBeTruthy()
    })

    it('should accept a get_flow tool part echoed back by the client', () => {
      const result = chatRequestSchema.safeParse({
        messages: [
          {
            role: 'assistant',
            parts: [
              {
                type: 'tool-get_flow',
                toolCallId: 'call-1',
                state: 'output-available',
                input: { pipe_id: '550e8400-e29b-41d4-a716-446655440000' },
                output: { steps: [] },
              },
            ],
          },
        ],
      })

      expect(result.success).toBeTruthy()
    })

    it('should accept a data-pipeState part with MRF stage fields', () => {
      const result = chatRequestSchema.safeParse({
        messages: [
          {
            role: 'assistant',
            parts: [
              {
                type: 'data-pipeState',
                data: {
                  pipeId: '550e8400-e29b-41d4-a716-446655440000',
                  steps: [
                    {
                      id: '550e8400-e29b-41d4-a716-446655440001',
                      appKey: 'postman',
                      key: 'sendTransactionalEmail',
                      type: 'action',
                      position: 3,
                      status: 'incomplete',
                      parameters: {},
                      connectionId: null,
                      stepName: 'Email rejected',
                      approval: {
                        branch: 'reject',
                        stepId: '550e8400-e29b-41d4-a716-446655440002',
                      },
                    },
                  ],
                },
              },
            ],
          },
        ],
      })

      expect(result.success).toBeTruthy()

      if (result.success) {
        const part = result.data.messages[0].parts[0] as {
          data: { steps: { approval?: unknown }[] }
        }

        expect(part.data.steps[0].approval).toStrictEqual({
          branch: 'reject',
          stepId: '550e8400-e29b-41d4-a716-446655440002',
        })
      }
    })

    it('should accept data-stepUpdate part', () => {
      const result = chatRequestSchema.safeParse({
        messages: [
          {
            role: 'assistant',
            parts: [
              {
                type: 'data-stepUpdate',
                data: {
                  stepId: '550e8400-e29b-41d4-a716-446655440000',
                  parameters: { subject: 'Hello', recipient: 'test@gov.sg' },
                },
              },
            ],
          },
        ],
      })

      expect(result.success).toBeTruthy()
    })
  })

  describe('messages validation', () => {
    it('should reject empty messages array', () => {
      const result = chatRequestSchema.safeParse({
        messages: [],
      })

      expect(result.success).toBe(false)
      expect(result.error?.issues[0].message).toBe(
        'Messages array must contain at least one message',
      )
    })

    it('should reject more than 151 messages', () => {
      const messages = Array(152).fill(validMessage)
      const result = chatRequestSchema.safeParse({ messages })
      expect(result.success).toBe(false)
      expect(result.error?.issues[0].message).toBe(
        'Cannot send more than 151 messages',
      )
    })
  })

  describe('role validation', () => {
    it('should reject system role', () => {
      const result = chatRequestSchema.safeParse({
        messages: [
          { role: 'system', parts: [{ type: 'text', text: 'You are...' }] },
        ],
      })

      expect(result.success).toBe(false)
    })

    it('should reject invalid role', () => {
      const result = chatRequestSchema.safeParse({
        messages: [{ role: 'admin', parts: [{ type: 'text', text: 'Hello' }] }],
      })

      expect(result.success).toBe(false)
    })
  })

  describe('parts validation', () => {
    it('should reject empty parts array', () => {
      const result = chatRequestSchema.safeParse({
        messages: [{ role: 'user', parts: [] }],
      })

      expect(result.success).toBe(false)
      expect(result.error?.issues[0].message).toBe(
        'Message must have at least one part',
      )
    })

    it('should accept exactly 100 parts', () => {
      const parts = Array(100).fill({ type: 'text', text: 'part' })

      const result = chatRequestSchema.safeParse({
        messages: [{ role: 'user', parts }],
      })

      expect(result.success).toBeTruthy()
    })

    it('should reject more than 100 parts', () => {
      const parts = Array(101).fill({ type: 'text', text: 'part' })

      const result = chatRequestSchema.safeParse({
        messages: [{ role: 'user', parts }],
      })

      expect(result.success).toBe(false)
      expect(result.error?.issues[0].message).toBe(
        'Message cannot have more than 100 parts',
      )
    })
  })

  describe('text validation', () => {
    it('should accept empty text from assistant tool-call steps', () => {
      // The AI SDK emits text: "" before each tool call when the LLM goes
      // straight to calling a tool. This part is echoed back by the frontend
      // on subsequent turns, so empty strings must be valid.
      const result = chatRequestSchema.safeParse({
        messages: [{ role: 'assistant', parts: [{ type: 'text', text: '' }] }],
      })

      expect(result.success).toBeTruthy()
    })

    it('should reject text exceeding 10000 characters', () => {
      const longText = 'a'.repeat(10_001)

      const result = chatRequestSchema.safeParse({
        messages: [{ role: 'user', parts: [{ type: 'text', text: longText }] }],
      })

      expect(result.success).toBe(false)
      expect(result.error?.issues[0].message).toBe(
        'Text cannot exceed 10000 characters',
      )
    })

    it('should accept text at exactly 10000 characters', () => {
      const maxText = 'a'.repeat(10_000)

      const result = chatRequestSchema.safeParse({
        messages: [{ role: 'user', parts: [{ type: 'text', text: maxText }] }],
      })

      expect(result.success).toBeTruthy()
    })

    it('should trim text before validation', () => {
      const result = chatRequestSchema.safeParse({
        messages: [
          { role: 'user', parts: [{ type: 'text', text: '  hello  ' }] },
        ],
      })

      expect(result.success).toBeTruthy()

      if (result.success) {
        expect(result.data.messages[0].parts[0]).toStrictEqual({
          type: 'text',
          text: 'hello',
        })
      }
    })
  })

  describe('tracing id validation', () => {
    const validUuid = '550e8400-e29b-41d4-a716-446655440000'

    it('should accept a request with chatId and ddRumSessionId', () => {
      const result = chatRequestSchema.safeParse({
        messages: [validMessage],
        chatId: validUuid,
        ddRumSessionId: '6ba7b810-9dad-11d1-80b4-00c04fd430c8',
      })

      expect(result.success).toBeTruthy()
    })

    it('should accept a legacy request with only sessionId', () => {
      const result = chatRequestSchema.safeParse({
        messages: [validMessage],
        sessionId: validUuid,
      })

      expect(result.success).toBeTruthy()
    })

    it('should accept a request with all tracing ids missing', () => {
      const result = chatRequestSchema.safeParse({
        messages: [validMessage],
      })

      expect(result.success).toBeTruthy()
    })

    it.each(['chatId', 'ddRumSessionId', 'sessionId'])(
      'should accept an empty %s',
      (field) => {
        const result = chatRequestSchema.safeParse({
          messages: [validMessage],
          [field]: '',
        })

        expect(result.success).toBeTruthy()
      },
    )

    it.each(['chatId', 'ddRumSessionId', 'sessionId'])(
      'should reject a malformed %s',
      (field) => {
        const result = chatRequestSchema.safeParse({
          messages: [validMessage],
          [field]: 'not-a-uuid',
        })

        expect(result.success).toBe(false)
        expect(result.error?.issues[0].message).toBe('Must be a valid UUID')
      },
    )
  })
})
