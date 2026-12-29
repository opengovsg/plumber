import { Box, Flex, Text } from '@chakra-ui/react'
import { memo } from 'react'

import type { Message } from '@/hooks/useChatStream'
import {
  formatUserMessageForDisplay,
  isNoOptionsSignalMessage,
  type PipeNames,
  prepareAiText,
} from '@/pages/AiBuilder/helpers'
import { ChakraStreamdown } from '@/theme/components/Streamdown'

import ChatMessageToolbar from './ChatMessageToolbar'

interface ChatMessageProps {
  message: Message
  shouldShowPreview?: boolean
  shouldShowToolbar?: boolean
  pipeNames?: PipeNames
}

const AiMessage = memo(
  ({
    message,
    shouldShowPreview,
    shouldShowToolbar,
    pipeNames,
  }: ChatMessageProps) => (
    <Flex gap={3} w="full" align="start">
      <Box flex={1} px={2} pt={5} pb={2} color="gray.900">
        <ChakraStreamdown isAnimating={false}>
          {prepareAiText(message.text || '', pipeNames)}
        </ChakraStreamdown>
        {shouldShowToolbar && (
          <ChatMessageToolbar
            traceId={message.traceId || ''}
            shouldShowPreviewButton={shouldShowPreview}
          />
        )}
      </Box>
    </Flex>
  ),
)

AiMessage.displayName = 'AiMessage'

const UserMessage = memo(({ message, pipeNames }: ChatMessageProps) => {
  // A plain Text node, so a pipe name cannot add markup.
  const displayText = formatUserMessageForDisplay(message.text, pipeNames)

  return (
    <Flex justify="flex-end">
      <Box
        maxW="80%"
        bg="gray.100"
        color="gray.900"
        px={4}
        py={3}
        borderRadius="xl"
      >
        <Text whiteSpace="pre-wrap">{displayText}</Text>
      </Box>
    </Flex>
  )
})

UserMessage.displayName = 'UserMessage'

const ChatMessage = memo(
  ({
    message,
    shouldShowPreview,
    shouldShowToolbar,
    pipeNames,
  }: {
    message: Message
    shouldShowPreview: boolean
    shouldShowToolbar: boolean
    pipeNames?: PipeNames
  }) => {
    if (message.isUser) {
      if (isNoOptionsSignalMessage(message.text)) {
        return null
      }

      return <UserMessage message={message} pipeNames={pipeNames} />
    }

    return (
      <AiMessage
        message={message}
        shouldShowPreview={shouldShowPreview}
        shouldShowToolbar={shouldShowToolbar}
        pipeNames={pipeNames}
      />
    )
  },
)

ChatMessage.displayName = 'ChatMessage'

export default ChatMessage
