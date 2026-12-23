import { z } from 'zod/v4'

export const NO_CONNECTION_CONFLICT_MESSAGE =
  'The override is only allowed in the reply to your webhook conflict question for this step and connection. Nothing was changed. Ask which pipe or form the user means, or call update_step_parameters again to show the conflict.'

export interface ChatHistoryMessage {
  role: string
  parts: unknown[]
}

const conflictResultPartSchema = z.object({
  type: z.literal('tool-update_step_parameters'),
  state: z.literal('output-available'),
  input: z.object({ step_id: z.string(), connection_id: z.string() }),
  output: z.object({
    connectionConflict: z.literal(true),
    connectionConflictMessage: z.string().optional(),
  }),
})

export type ConnectionConflictReply = z.infer<typeof conflictResultPartSchema>

/**
 * Finds the webhook conflict for this step and connection that the current
 * request replies to, or null when there is none.
 *
 * register_connection overwrites a FormSG webhook. A prompt rule alone did not
 * stop the model calling it without the user's answer.
 */
export function findConnectionConflictReply(
  messages: ChatHistoryMessage[],
  stepId: string,
  connectionId: string,
): ConnectionConflictReply | null {
  const current = messages.at(-1)
  const previous = messages.at(-2)

  if (current?.role !== 'user' || previous?.role !== 'assistant') {
    return null
  }

  for (const part of previous.parts) {
    const parsed = conflictResultPartSchema.safeParse(part)

    if (
      parsed.success &&
      parsed.data.input.step_id === stepId &&
      parsed.data.input.connection_id === connectionId
    ) {
      return parsed.data
    }
  }

  return null
}
