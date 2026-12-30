import { z } from 'zod'

import { flowStepsSchema } from '@/helpers/ai/types'

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Lenient schema for the tracing id fields (chatId, ddRumSessionId, and the
 * legacy sessionId). Optional and allows an empty string (e.g. in dev) so a
 * missing or malformed telemetry value never fails the chat request — we already
 * have the user's email for correlation.
 */
const optionalTracingId = z
  .string()
  .refine((val) => val === '' || UUID_REGEX.test(val), {
    message: 'Must be a valid UUID',
  })
  .optional()

// Limits to protect API and LLM costs.
// Keep in sync with index.ts and frontend/src/pages/AiBuilder/constants.ts.
const MAX_MESSAGES = 150

// Hard reject ceiling, with headroom above MAX_MESSAGES so a legitimate request
// at the boundary (e.g. one carrying the one-time pipe-context-resync message)
// is never rejected before isAtLimit (index.ts) gets a chance to trigger the
// chat-summary prompt.
const MAX_RAW_MESSAGES = MAX_MESSAGES + 1
const MAX_TEXT_LENGTH = 10_000 // characters per message part (~2,500 tokens)

// A 20-step turn can exceed 50 parts before its tool results return on Continue.
const MAX_PARTS_PER_MESSAGE = 100

// Tool invocation part shape — shared by all MCP bridge tool entries below.
// The backend does not process these parts; it only needs to accept them when
// the AI SDK echoes the full assistant message back on subsequent turns.
const toolPart = <T extends string>(toolType: T) =>
  z.object({
    type: z.literal(toolType),
    toolCallId: z.string().optional(),
    toolName: z.string().optional(),
    state: z.string().optional(),
    input: z.unknown().optional(),
    output: z.unknown().optional(),
  })

const messagePartSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('text'),
    text: z
      .string()
      .trim()
      // No .min(1) here. When the LLM uses a tool, the AI SDK opens each
      // generation step with a text part before emitting the tool call. If the
      // model goes straight to calling a tool without generating any preamble,
      // that part lands as text: "". The frontend echoes the full assistant
      // message back on subsequent turns, so we must accept empty strings or
      // every multi-step tool-use conversation breaks on the second turn.
      .max(MAX_TEXT_LENGTH, `Text cannot exceed ${MAX_TEXT_LENGTH} characters`),
  }),
  z.object({
    type: z.literal('step-start'),
  }),
  // Bedrock Claude's extended thinking. The frontend echoes this back on
  // subsequent turns; the signature must round-trip unmodified or Anthropic
  // rejects the next request.
  z.object({
    type: z.literal('reasoning'),
    text: z
      .string()
      .max(MAX_TEXT_LENGTH, `Text cannot exceed ${MAX_TEXT_LENGTH} characters`),
    state: z.enum(['streaming', 'done']).optional(),
    providerMetadata: z
      .record(z.string(), z.record(z.string(), z.unknown()))
      .optional(),
  }),
  z.object({
    type: z.literal('data-isChatReady'),
    data: z.union([
      z.object({ isChatReady: z.boolean(), flowSteps: flowStepsSchema }),
      z.object({ isChatReady: z.boolean(), error: z.string() }),
      // TODO (kevinkim-ogp): remove this in the next release
      // Legacy format from clients before this deploy — can be removed after one release cycle
      z.object({ isChatReady: z.boolean() }),
    ]),
  }),
  z.object({
    type: z.literal('data-clarification'),
    data: z.object({
      questions: z
        .array(
          z.object({
            question: z.string(),
            options: z.array(z.string()),
            isWarning: z.boolean().optional(),
          }),
        )
        .min(1),
    }),
  }),
  z.object({
    type: z.literal('data-dynamicPicker'),
    data: z
      .object({
        question: z.string(),
        stepId: z.uuid().optional(),
        key: z.string().optional(),
        appKey: z.string().optional(),
      })
      .refine(
        (d) => {
          const hasStepMode = Boolean(d.stepId && d.key)
          const hasAppMode = Boolean(d.appKey)

          return hasStepMode !== hasAppMode
        },
        {
          message:
            'Either (stepId + key) or appKey must be provided, but not both',
        },
      ),
  }),
  z.object({
    type: z.literal('data-columnTable'),
    data: z.object({
      question: z.string(),
      stepId: z.uuid(),
      field: z.string(),
      rows: z
        .array(
          z.object({
            id: z.string(),
            name: z.string(),
            draft: z.string(),
            include: z.boolean(),
          }),
        )
        .min(1),
    }),
  }),
  z.object({
    type: z.literal('data-tileSetup'),
    data: z.object({
      question: z.string(),
      name: z.string().nullable(),
      columns: z.array(z.string()).min(1),
    }),
  }),
  // AI SDK dynamic tool part — present in assistant messages when
  // the LLM calls an MCP tool. The frontend echoes these parts back on subsequent turns.
  z.object({
    type: z.literal('dynamic-tool'),
    toolCallId: z.string(),
    toolName: z.string(),
    state: z.string(),
    input: z.unknown().optional(),
    output: z.unknown().optional(),
  }),
  z.object({
    type: z.literal('data-stepUpdate'),
    data: z.object({
      stepId: z.uuid(),
      parameters: z.record(z.string(), z.unknown()),
      parameterLabels: z.record(z.string(), z.string()).optional(),
    }),
  }),
  z.object({
    type: z.literal('data-pipeState'),
    data: z.object({
      pipeId: z.uuid(),
      name: z.string().nullable().optional(),
      steps: z.array(
        z.object({
          id: z.uuid(),
          // A new pipe's trigger has no app yet.
          appKey: z.string().nullable().optional(),
          key: z.string().nullable().optional(),
          type: z.string(),
          position: z.number(),
          status: z.string(),
          parameters: z.record(z.string(), z.unknown()),
          connectionId: z.string().nullable(),
          connectionLabel: z.string().nullable().optional(),
          endStepId: z.string().nullable().optional(),
          stepName: z.string().nullable().optional(),
          approval: z
            .object({ branch: z.literal('reject'), stepId: z.string() })
            .nullable()
            .optional(),
        }),
      ),
    }),
  }),
  // One entry per MCP bridge tool — keeps discriminatedUnion error quality intact.
  toolPart('tool-list_apps'),
  toolPart('tool-list_columns'),
  toolPart('tool-create_pipe'),
  toolPart('tool-unpublish_pipe'),
  toolPart('tool-update_step_parameters'),
  toolPart('tool-create_step'),
  toolPart('tool-delete_step'),
  toolPart('tool-get_flow'),
  toolPart('tool-get_form_schema'),
  toolPart('tool-execute_step'),
  toolPart('tool-register_connection'),
  toolPart('tool-create_tile'),
  toolPart('tool-add_tile_columns'),
])

const messageSchema = z.object({
  /**
   * NOTE: we do not accept a 'system' role as this is handled by the system prompt.
   * It also serves as a basic form of protection against malicious input.
   */
  role: z.enum(['user', 'assistant']),
  /**
   * The parts of the message can be either text or a step start.
   * If the type is a 'step-start', there will not be any other key.
   */
  parts: z
    .array(messagePartSchema)
    .min(1, 'Message must have at least one part')
    .max(
      MAX_PARTS_PER_MESSAGE,
      `Message cannot have more than ${MAX_PARTS_PER_MESSAGE} parts`,
    ),
})

export const chatRequestSchema = z.object({
  messages: z
    .array(messageSchema)
    .min(1, 'Messages array must contain at least one message')
    .max(
      MAX_RAW_MESSAGES,
      `Cannot send more than ${MAX_RAW_MESSAGES} messages`,
    ),
  /**
   * Unique id for one AI Builder chat session, minted on the frontend. Used as the
   * Langfuse session id so all traces from one conversation group together.
   */
  chatId: optionalTracingId,
  /**
   * Datadog RUM session UUID, carried into Langfuse traces as plain metadata for
   * cross-referencing. Does NOT define the chat session.
   */
  ddRumSessionId: optionalTracingId,
  /**
   * @deprecated Legacy alias for the Datadog RUM session id sent by clients before
   * the chatId change. Treated as ddRumSessionId when the newer field is absent.
   * Remove one release after rollout, once old clients have drained.
   */
  sessionId: optionalTracingId,
  /**
   * The pipe the client's preview shows. A selected pipe stays the chat subject
   * only while this still matches it. Lenient so a bad value never fails the request.
   */
  previewPipeId: z.string().max(64).optional().catch(undefined),
})

export type ChatRequest = z.infer<typeof chatRequestSchema>
