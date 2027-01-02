import type { Message } from '@/hooks/useChatStream'

interface FailedPromptInput {
  error: string | null
  isStreaming: boolean
  lastMessage: Message | undefined
  typedPrompt: string | null
}

/**
 * The typed message to put back in the composer after a send got no reply.
 *
 * Picker answers are excluded, because their text holds raw IDs that the chat hides.
 */
export const getFailedPrompt = ({
  error,
  isStreaming,
  lastMessage,
  typedPrompt,
}: FailedPromptInput): string | null => {
  const isUnanswered =
    error !== null && !isStreaming && lastMessage?.isUser === true

  return isUnanswered && lastMessage.text === typedPrompt ? typedPrompt : null
}
