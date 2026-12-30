import { Box, VStack } from '@chakra-ui/react'
import { useIsMobile } from '@opengovsg/design-system-react'
import { StickToBottom } from 'use-stick-to-bottom'

import type { Message } from '@/hooks/useChatStream'
import { useAiBuilderContext } from '@/pages/AiBuilder/AiBuilderContext'

import ChatMessage from './ChatMessage'
import StreamingMessage from './StreamingMessage'

interface ChatMessagesProps {
  messages: Message[]
  currentResponse: string
  isWorking: boolean
  isStreaming: boolean
}

export default function ChatMessages({
  messages,
  currentResponse,
  isWorking,
  isStreaming,
}: ChatMessagesProps) {
  const isMobile = useIsMobile()
  const { output, pipeNames } = useAiBuilderContext()
  // A pipe preview arrives without isChatReady, for example after selecting a pipe.
  const hasPipePreview = Boolean(output?.pipeId)

  return (
    <StickToBottom.Content
      style={{
        flex: 1,
        overflowY: 'auto',
        minHeight: 0,
      }}
    >
      <Box w="full" maxW="3xl" mx="auto" px={8} py={6}>
        <VStack align="stretch" spacing={4}>
          {messages.map((message, index) => {
            const shouldShowPreview =
              isMobile && (message.isChatReady || hasPipePreview)

            const isLast = index === messages.length - 1

            return (
              <ChatMessage
                key={message.id}
                message={message}
                shouldShowPreview={shouldShowPreview}
                shouldShowToolbar={isLast}
                pipeNames={pipeNames}
              />
            )
          })}

          {/* Streaming response */}
          {isStreaming && (
            <StreamingMessage
              currentResponse={currentResponse}
              showWorkingIndicator={isWorking}
              pipeNames={pipeNames}
            />
          )}
        </VStack>
      </Box>
    </StickToBottom.Content>
  )
}
