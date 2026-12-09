import { Box, Flex, Link, Text } from '@chakra-ui/react'
import { type ReactNode, useCallback, useEffect } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { StickToBottom } from 'use-stick-to-bottom'

import * as URLS from '@/config/urls'
import type { Message, PipeStatePart } from '@/hooks/useChatStream'
import { useAiBuilderContext } from '@/pages/AiBuilder/AiBuilderContext'
import ChatMessages from '@/pages/AiBuilder/components/ChatMessages'
import PreviewWorkflowButton from '@/pages/AiBuilder/components/PreviewWorkflowButton'
import {
  CONTINUE_PROMPT,
  PLACEHOLDER_MESSAGE,
} from '@/pages/AiBuilder/constants'
import { buildSupportFormUrl } from '@/pages/AiBuilder/helpers'
import {
  createNewChatDraft,
  createNewChatDraftKeepingPipe,
} from '@/pages/AiBuilder/new-chat'

import MessageLimitBanner from './MessageLimitBanner'
import PromptInput from './PromptInput'
import ScrollButton from './ScrollButton'
import SideDrawer from './SideDrawer'
import StepLimitBanner from './StepLimitBanner'

interface ChatInterfaceProps {
  messages: Message[]
  currentResponse: string
  isWorking: boolean
  isStreaming: boolean
  isReadyForPreview: boolean
  sendMessage: (message: string) => void
  cancelStream: () => void
  resetChat: () => void
  hasReachedLimit: boolean
  hasExceededSizeLimit: boolean
  /** The pipe id from the live chat history, which can be newer than the saved output. */
  livePipeState?: PipeStatePart['data'] | null
  /** Set when the final turn before the message limit was stopped and can be resent. */
  onRetryLastTurn?: () => void
  hasHitStepLimit: boolean
  onAddConnection?: (context: { question: string; appKey: string }) => void
  knownFormUrl?: string
  onConnectForm?: () => void
  /** Resets any form-connection state that lives outside useChatStream's own reset. */
  onNewChat?: () => void
  onSelectExistingForm?: (label: string, connectionId: string) => void
  attachedForm?: { label: string; isConnected?: boolean } | null
}

export default function ChatInterface(props: ChatInterfaceProps) {
  const {
    messages,
    currentResponse,
    isWorking,
    isStreaming,
    isReadyForPreview,
    sendMessage,
    cancelStream,
    resetChat,
    hasReachedLimit,
    hasExceededSizeLimit,
    livePipeState,
    onRetryLastTurn,
    hasHitStepLimit,
    onAddConnection,
    knownFormUrl,
    onConnectForm,
    onNewChat,
    onSelectExistingForm,
    attachedForm,
  } = props

  const navigate = useNavigate()
  const location = useLocation()

  const {
    chatId,
    chatInput,
    flowName,
    output,
    parameterLabelsByStepId,
    isMobile,
    isDrawerOpen,
    setIsDrawerOpen,
    setChatState,
  } = useAiBuilderContext()

  const hasMessages = messages.length > 0 || isStreaming

  const lastMessage = messages.at(-1)

  const activeClarification =
    lastMessage && !lastMessage.isUser && !isStreaming
      ? lastMessage.clarification
      : undefined

  const activeDynamicPicker =
    lastMessage && !lastMessage.isUser && !isStreaming
      ? lastMessage.dynamicPicker
      : undefined

  const activeColumnTable =
    lastMessage && !lastMessage.isUser && !isStreaming
      ? lastMessage.columnTable
      : undefined

  const activeTileSetup =
    lastMessage && !lastMessage.isUser && !isStreaming
      ? lastMessage.tileSetup
      : undefined

  const handleNewChat = useCallback(() => {
    cancelStream()
    resetChat()
    onNewChat?.()
    // A stopped turn skips saving its output, so fall back to a pipe it created.
    const keptOutput = output?.pipeId || !livePipeState ? output : livePipeState
    const isKeepingPipe = hasExceededSizeLimit && !!keptOutput?.pipeId
    // The kept pipe has no chat messages to reopen its preview from.
    setIsDrawerOpen(isKeepingPipe && !isMobile)

    // Build the new draft from the last assistant message's continuation prompt.
    // createNewChatDraft() always mints its own fresh chatId, so the new chat starts
    // its own Langfuse session and never carries the old id forward.
    const lastMessage = messages[messages.length - 1]
    const newState = hasExceededSizeLimit
      ? createNewChatDraftKeepingPipe(
          { flowName, output: keptOutput, parameterLabelsByStepId },
          lastMessage?.isUser ? lastMessage.text : undefined,
        )
      : createNewChatDraft(lastMessage?.text)

    // Synchronously update persisted state so the next render sees empty messages
    // immediately (avoids a stale intermediate render with old messages)
    setChatState(newState)

    navigate(`${URLS.EDITOR}/ai`, { state: newState, replace: true })
  }, [
    cancelStream,
    resetChat,
    onNewChat,
    setIsDrawerOpen,
    setChatState,
    navigate,
    messages,
    hasExceededSizeLimit,
    flowName,
    output,
    livePipeState,
    parameterLabelsByStepId,
    isMobile,
  ])

  const handleOpenPreview = useCallback(() => {
    const lastMessage = messages.at(-1)

    if (lastMessage && chatInput !== lastMessage.text) {
      navigate(`${URLS.EDITOR}/ai`, {
        state: {
          ...location.state,
          chatInput: lastMessage.text,
          chatMessages: messages,
        },
        replace: true,
      })
    }

    if (!isMobile) {
      setIsDrawerOpen(true)
    }
  }, [chatInput, messages, setIsDrawerOpen, navigate, location.state, isMobile])

  // Auto-open preview when streaming completes and result is ready
  useEffect(() => {
    if (hasMessages && !isStreaming && isReadyForPreview) {
      handleOpenPreview()
    }
  }, [isStreaming, hasMessages, isReadyForPreview, handleOpenPreview])

  // The per-message preview button renders only on the last message, and only when it is ready.
  const showPipePreviewButton =
    isMobile && Boolean(output?.pipeId) && !messages.at(-1)?.isChatReady

  const withPreviewDrawer = (chatColumn: ReactNode) => (
    <Flex h="100%" w="full" position="relative" overflow="hidden">
      <Flex
        h="100%"
        w="full"
        flexDir="column"
        position="relative"
        pr={isDrawerOpen && !isMobile ? '50%' : '0'}
        transition="padding-right 0.3s ease-in-out"
      >
        {chatColumn}
      </Flex>

      <SideDrawer
        isOpen={isDrawerOpen}
        onClose={() => setIsDrawerOpen(false)}
      />
    </Flex>
  )

  if (!hasMessages) {
    const landingView = (
      <Flex
        h="100%"
        w="full"
        flexDir="column"
        alignItems="center"
        justifyContent="center"
        px={4}
      >
        <Flex flexDir="column" gap="1.5rem" w="full" maxW="2xl">
          <Text textStyle="h3" textAlign="left">
            What do you want to automate?
          </Text>
          <PromptInput
            sendMessage={sendMessage}
            isStreaming={isStreaming}
            cancelStream={cancelStream}
            showIdeas
            initialValue={chatInput}
            placeholder={PLACEHOLDER_MESSAGE}
            onConnectForm={onConnectForm}
            onSelectExistingForm={onSelectExistingForm}
            attachedForm={attachedForm}
          />
          {showPipePreviewButton && <PreviewWorkflowButton />}
        </Flex>
      </Flex>
    )
    // A pipe kept from a too-large chat stays previewable in the new chat.
    return output?.pipeId ? withPreviewDrawer(landingView) : landingView
  }

  return withPreviewDrawer(
    <StickToBottom
      resize="smooth"
      initial="smooth"
      style={{
        display: 'flex',
        height: '100%',
        width: '100%',
        flexDirection: 'column',
        position: 'relative',
      }}
    >
      <ChatMessages
        messages={messages}
        currentResponse={currentResponse}
        isWorking={isWorking}
        isStreaming={isStreaming}
      />

      <Box
        bg="white"
        w="full"
        flexShrink={0}
        position="relative"
        // Fades replies out as they scroll under the input.
        _before={{
          content: '""',
          position: 'absolute',
          bottom: '100%',
          left: 0,
          right: 0,
          h: 8,
          bgGradient: 'linear(to-b, transparent, white)',
          pointerEvents: 'none',
        }}
      >
        <Box
          maxW="3xl"
          mx="auto"
          px={8}
          py={4}
          gap={4}
          display="flex"
          flexDirection="column"
        >
          <ScrollButton />
          {showPipePreviewButton && <PreviewWorkflowButton />}
          {hasHitStepLimit && !hasReachedLimit && !hasExceededSizeLimit && (
            <StepLimitBanner onContinue={() => sendMessage(CONTINUE_PROMPT)} />
          )}
          {hasReachedLimit || hasExceededSizeLimit ? (
            <MessageLimitBanner
              reason={hasExceededSizeLimit ? 'size' : 'messages'}
              onNewChat={handleNewChat}
              onRetry={onRetryLastTurn}
            />
          ) : (
            <PromptInput
              sendMessage={sendMessage}
              isStreaming={isStreaming}
              cancelStream={cancelStream}
              clarification={activeClarification}
              dynamicPicker={activeDynamicPicker}
              columnTable={activeColumnTable}
              tileSetup={activeTileSetup}
              onAddConnection={onAddConnection}
              knownFormUrl={knownFormUrl}
              onConnectForm={onConnectForm}
              onSelectExistingForm={onSelectExistingForm}
              attachedForm={attachedForm}
            />
          )}
          {!isMobile && (
            <Text
              textStyle="caption-1"
              color="interaction.support.placeholder"
              textAlign="center"
            >
              This feature is new and still improving. It can make mistakes.
              Still need help?{' '}
              <Link
                href={buildSupportFormUrl(chatId)}
                isExternal
                textDecoration="underline"
              >
                Contact us here
              </Link>
              .
            </Text>
          )}
        </Box>
      </Box>
    </StickToBottom>,
  )
}
