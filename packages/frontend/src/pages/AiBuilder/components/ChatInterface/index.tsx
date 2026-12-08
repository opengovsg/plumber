import { useQuery } from '@apollo/client'
import {
  Box,
  Flex,
  keyframes,
  Text,
  usePrefersReducedMotion,
} from '@chakra-ui/react'
import { useCallback, useEffect, useState } from 'react'
import { BiX } from 'react-icons/bi'
import { useLocation, useNavigate } from 'react-router-dom'
import { StickToBottom } from 'use-stick-to-bottom'

import * as URLS from '@/config/urls'
import useAuthentication from '@/hooks/useAuthentication'
import { Message } from '@/hooks/useChatStream'
import { useAiBuilderContext } from '@/pages/AiBuilder/AiBuilderContext'
import ChatMessages from '@/pages/AiBuilder/components/ChatMessages'
import { CONTINUE_PROMPT } from '@/pages/AiBuilder/constants'
import {
  buildStartCopy,
  getFirstNameFromEmail,
} from '@/pages/AiBuilder/helpers'
import { createNewChatDraft } from '@/pages/AiBuilder/new-chat'

import ComposerTools from '../ComposerTools'
import IdeaCards, { type PickerKind } from '../IdeaCards'
import StartCards, { GET_START_PIPES, type PipeNode } from '../StartCards'
import VisualCards from '../VisualCards'
import ComposerDisclaimer from './ComposerDisclaimer'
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
  /** Set when the final turn before the message limit was stopped and can be resent. */
  onRetryLastTurn?: () => void
  hasHitStepLimit: boolean
  onAddConnection?: (context: { question: string; appKey: string }) => void
  knownFormUrl?: string
  onConnectForm?: () => void
  /** True while the add-form modal is open, so the start page keeps its picker state. */
  isAddFormOpen?: boolean
  /** Resets any form-connection state that lives outside useChatStream's own reset. */
  onNewChat?: () => void
  onSelectExistingForm?: (label: string, connectionId: string) => void
  onSelectPipe?: (name: string, pipeId: string) => void
  attachedForm?: { label: string; isConnected?: boolean } | null
}

const FADE_UP = keyframes`
  from { opacity: 0; transform: translateY(12px); }
  to { opacity: 1; transform: none; }
`

// Staggered entrance. Reduced-motion users get no movement.
const enter = (delayMs: number) => ({
  animation: `${FADE_UP} 520ms cubic-bezier(0.22, 1, 0.36, 1) ${delayMs}ms both`,
  '@media (prefers-reduced-motion: reduce)': { animation: 'none' },
})

// With the cards faded, the active input rises to sit close under the heading.
const COMPOSER_RISE = 208

// A serif gives the greeting a warmer voice than the interface text.
const TITLE_FONT = "'Source Serif 4', Georgia, serif"

// Hands focus to the start-page input once its panel has closed.
const focusPromptInput = () =>
  requestAnimationFrame(() =>
    document
      .querySelector<HTMLTextAreaElement>(
        'textarea[aria-label="Describe what you want to automate"]',
      )
      ?.focus(),
  )

// Fades the new heading in when the picker changes it.
const swap = {
  animation: `${FADE_UP} 260ms ease-out both`,
  '@media (prefers-reduced-motion: reduce)': { animation: 'none' },
}

// Heading text while the user types, to help them describe the workflow.
const TYPING_COPY = {
  title: "Go on, I'm listening",
  subtitle: 'Think in two steps: what starts it, then what should happen next.',
}

// Heading text while a picker is open, so the page guides the choice.
const PICKER_COPY: Record<PickerKind, { title: string }> = {
  form: { title: 'Which form do you want to start from?' },
  pipe: { title: 'Which pipe are you hopping back into?' },
}

// Short enough to stay on one line in the slim capsule on a phone.
const START_PLACEHOLDER = 'E.g. Email me on new replies'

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
    onRetryLastTurn,
    hasHitStepLimit,
    onAddConnection,
    knownFormUrl,
    onConnectForm,
    isAddFormOpen,
    onNewChat,
    onSelectExistingForm,
    onSelectPipe,
    attachedForm,
  } = props
  const navigate = useNavigate()
  const location = useLocation()
  const {
    chatId,
    chatInput,
    isMobile,
    isDrawerOpen,
    setIsDrawerOpen,
    setChatState,
  } = useAiBuilderContext()

  const hasMessages = messages.length > 0 || isStreaming
  // The illustrated cards are the default. `?start=ideas` shows the idea cards
  // and `?start=list` shows the earlier pipe list and form card.
  const startParam = new URLSearchParams(location.search).get('start')
  const startVariant =
    startParam === 'list' ? 'list' : startParam === 'ideas' ? 'ideas' : 'visual'
  const isListStart = startVariant === 'list'
  const [openPicker, setOpenPicker] = useState<PickerKind | null>(null)
  const [isComposerFocused, setIsComposerFocused] = useState(false)
  const prefersReducedMotion = usePrefersReducedMotion()
  // A closing picker only clears itself, so it cannot wipe one that just opened.
  const handlePickerChange = useCallback(
    (kind: PickerKind, isOpen: boolean) =>
      setOpenPicker((current) =>
        isOpen ? kind : current === kind ? null : current,
      ),
    [],
  )
  const { currentUser } = useAuthentication()
  const firstName = getFirstNameFromEmail(currentUser?.email)
  // The heading depends on whether the user has pipes, so it waits for the check.
  const { data: pipesData, error: pipesError } = useQuery<{
    getFlows: { edges: Array<{ node: PipeNode }> }
  }>(GET_START_PIPES, {
    skip: !onSelectPipe || isListStart,
    fetchPolicy: 'cache-and-network',
  })
  const pipes = (pipesData?.getFlows?.edges ?? []).map((edge) => edge.node)
  const hasPipes = pipes.length > 0
  const isPipeCheckDone =
    !onSelectPipe ||
    isListStart ||
    pipesData !== undefined ||
    pipesError !== undefined
  const startCopy = buildStartCopy({
    firstName,
    pipeCount: pipes.length,
    draftCount: pipes.filter((pipe) => !pipe.active).length,
  })
  // The heading coaches while the input is active, with or without text.
  const isCoaching = !isListStart && !openPicker && isComposerFocused
  const isGreeting = !isListStart && !openPicker && !isCoaching
  const canAddToChat = Boolean(onSelectExistingForm || onSelectPipe)
  const isVisualPickerOpen = startVariant === 'visual' && openPicker !== null
  const pickerCopy = !isListStart && openPicker ? PICKER_COPY[openPicker] : null

  const lastMessage = messages[messages.length - 1]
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
    setIsDrawerOpen(false)

    // Build the new draft from the last assistant message's continuation prompt.
    // createNewChatDraft() always mints its own fresh chatId, so the new chat starts
    // its own Langfuse session and never carries the old id forward.
    const lastMessage = messages[messages.length - 1]
    const newState = createNewChatDraft(lastMessage?.text)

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
  ])

  const handleOpenPreview = useCallback(() => {
    if (chatInput !== messages[messages.length - 1].text) {
      navigate(`${URLS.EDITOR}/ai`, {
        state: {
          ...location.state,
          chatInput: messages[messages.length - 1].text,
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

  if (!hasMessages) {
    return (
      <Flex h="100%" w="full" justify="center" align="flex-start" px={4}>
        <Flex
          minH="100%"
          w="full"
          flexDir="column"
          alignItems="center"
          // Title, cards and composer form one unit. The auto margins on its
          // first and last child centre it at any height, and collapse on a
          // short screen so the page can still scroll.
          gap={{ base: 10, md: '80px' }}
          // The 61px top bar pushes the middle of this area below the middle of
          // the screen. The extra bottom space lifts the unit about 48px.
          pt={8}
          pb={{ base: 8, md: '128px' }}
        >
          <Flex
            mt="auto"
            flexDir="column"
            gap={isListStart ? { base: 10, md: '80px' } : 9}
            align="center"
            w="full"
            maxW="2xl"
          >
            <Box opacity={isPipeCheckDone ? 1 : 0} transition="opacity 0.25s">
              <Flex
                flexDir="column"
                align="center"
                textAlign="center"
                mb={isListStart ? 0 : { md: 4 }}
                sx={enter(0)}
              >
                <Text
                  key={`title-${pickerCopy ? openPicker : isCoaching ? 'typing' : 'default'}`}
                  sx={swap}
                  fontFamily={TITLE_FONT}
                  // Keeps the greeting's height while a picker shows a shorter line,
                  // so the page does not re-centre and the input stays put as it fades.
                  {...(!isListStart && {
                    display: 'flex',
                    flexDir: 'column',
                    alignItems: 'center',
                    // Bottom-aligned, so the picker question sits close to the cards.
                    justifyContent: 'flex-end',
                    minH: { base: '40px', md: '52px' },
                  })}
                  fontSize={{ base: '26px', md: '32px' }}
                  lineHeight={{ base: '34px', md: '40px' }}
                  letterSpacing="-0.015em"
                  fontWeight={500}
                  color="base.content.strong"
                  whiteSpace={{ lg: 'nowrap' }}
                >
                  {isGreeting && (
                    <Text
                      as="span"
                      display="block"
                      fontStyle="italic"
                      fontSize={{ base: '36px', md: '44px' }}
                      lineHeight={{ base: '40px', md: '52px' }}
                      letterSpacing="-0.02em"
                    >
                      {startCopy.greeting}
                    </Text>
                  )}
                  {pickerCopy
                    ? pickerCopy.title
                    : isCoaching
                      ? TYPING_COPY.title
                      : startVariant === 'list'
                        ? 'What are we working on today?'
                        : null}
                </Text>
                {!isListStart && (
                  <Text
                    key={`subtitle-${pickerCopy ? 'hidden' : isCoaching ? 'typing' : 'default'}`}
                    // Hidden, not removed, so the page does not shift.
                    aria-hidden={pickerCopy ? true : undefined}
                    opacity={pickerCopy ? 0 : undefined}
                    sx={pickerCopy ? undefined : swap}
                    mt={3}
                    fontSize={{ base: '15px', md: '17px' }}
                    whiteSpace={{ lg: 'nowrap' }}
                    lineHeight="24px"
                    fontWeight={400}
                    color="base.content.medium"
                  >
                    {isCoaching ? TYPING_COPY.subtitle : startCopy.subtitle}
                  </Text>
                )}
              </Flex>
            </Box>
            {startVariant === 'list' ? (
              <Box w="full" maxW="368px" sx={enter(160)}>
                <StartCards
                  variant="list"
                  onSelectForm={onSelectExistingForm}
                  onAddForm={onConnectForm}
                  onSelectPipe={onSelectPipe}
                />
              </Box>
            ) : startVariant === 'visual' ? (
              <Box position="relative" sx={enter(80)}>
                <VisualCards
                  isReady={isPipeCheckDone}
                  isFaded={isComposerFocused && !openPicker}
                  showPipeCard={hasPipes}
                  onPickerChange={handlePickerChange}
                  onSelectForm={onSelectExistingForm}
                  onAddForm={onConnectForm}
                  isAddFormOpen={isAddFormOpen}
                  onSelectPipe={onSelectPipe}
                />
                {isVisualPickerOpen && (
                  // Clicking outside closes the panel. This button also hands focus to the input.
                  <Flex
                    as="button"
                    type="button"
                    aria-label="Close and describe it instead"
                    position="absolute"
                    top="calc(100% + 36px)"
                    left="50%"
                    ml="-24px"
                    align="center"
                    justify="center"
                    boxSize="48px"
                    borderRadius="full"
                    bg="#F2F2F3"
                    color="base.content.medium"
                    _hover={{ bg: '#E8E8EA', color: 'base.content.strong' }}
                    _active={{ bg: '#DEDEE0' }}
                    _focus={{ boxShadow: 'none', outline: 'none' }}
                    _focusVisible={{
                      boxShadow:
                        '0 0 0 2px var(--chakra-colors-base-divider-strong)',
                      outline: 'none',
                    }}
                    sx={swap}
                    onMouseDown={focusPromptInput}
                    onClick={focusPromptInput}
                  >
                    <BiX size={24} />
                  </Flex>
                )}
              </Box>
            ) : (
              <Box sx={enter(80)}>
                <IdeaCards
                  onPickerChange={handlePickerChange}
                  onPick={sendMessage}
                  onSelectForm={onSelectExistingForm}
                  onAddForm={onConnectForm}
                  isAddFormOpen={isAddFormOpen}
                  onSelectPipe={onSelectPipe}
                />
              </Box>
            )}
          </Flex>
          <Flex
            mb="auto"
            // The visual cards tuck behind the input's top edge.
            mt={startVariant === 'visual' ? { md: '-112px' } : undefined}
            // The input fades out while a picker is open, so the choice has the page.
            opacity={isVisualPickerOpen ? 0 : 1}
            visibility={isVisualPickerOpen ? 'hidden' : 'visible'}
            pointerEvents={isVisualPickerOpen ? 'none' : undefined}
            transition={
              isVisualPickerOpen
                ? 'opacity 0.1s, visibility 0s 0.1s'
                : 'opacity 0.25s, translate 0.35s cubic-bezier(0.22, 1, 0.36, 1)'
            }
            position="relative"
            zIndex={3}
            flexDir="column"
            gap={3}
            w="full"
            maxW="2xl"
            sx={{
              ...enter(240),
              // The separate `translate` property, because the entrance animation owns `transform`.
              translate: {
                base: '0 0',
                md:
                  startVariant === 'visual' && isComposerFocused && !openPicker
                    ? `0 -${COMPOSER_RISE}px`
                    : '0 0',
              },
              '@media (prefers-reduced-motion: reduce)': {
                animation: 'none',
                transition: 'none',
              },
            }}
            onFocus={() => setIsComposerFocused(true)}
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget)) {
                setIsComposerFocused(false)
              }
            }}
          >
            {/* Only the input grows, and only while it has focus. */}
            <Box
              style={{
                scale:
                  startVariant === 'visual' && isComposerFocused ? '1.04' : '1',
                transition: prefersReducedMotion
                  ? 'none'
                  : 'scale 0.35s cubic-bezier(0.22, 1, 0.36, 1)',
              }}
            >
              <PromptInput
                sendMessage={sendMessage}
                isStreaming={isStreaming}
                cancelStream={cancelStream}
                // A form already picked shows as a chip, and the plus has nothing to add.
                hideFormEntrance={!attachedForm}
                large
                roomyLeading={isListStart}
                leadingSlot={
                  canAddToChat && !attachedForm ? (
                    <ComposerTools
                      isDisabled={isStreaming}
                      onSelectForm={onSelectExistingForm}
                      onAddForm={onConnectForm}
                      onSelectPipe={onSelectPipe}
                    />
                  ) : undefined
                }
                initialValue={chatInput}
                placeholder={START_PLACEHOLDER}
                onConnectForm={onConnectForm}
                onSelectExistingForm={onSelectExistingForm}
                attachedForm={attachedForm}
              />
            </Box>
            <ComposerDisclaimer chatId={chatId} />
          </Flex>
        </Flex>
      </Flex>
    )
  }

  return (
    <Flex h="100%" w="full" position="relative" overflow="hidden">
      <Flex
        h="100%"
        w="full"
        flexDir="column"
        position="relative"
        pr={isDrawerOpen && !isMobile ? '50%' : '0'}
        transition="padding-right 0.3s ease-in-out"
      >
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
              {hasHitStepLimit && !hasReachedLimit && (
                <StepLimitBanner
                  onContinue={() => sendMessage(CONTINUE_PROMPT)}
                />
              )}
              {hasReachedLimit ? (
                <MessageLimitBanner
                  onNewChat={handleNewChat}
                  onRetry={onRetryLastTurn}
                />
              ) : (
                <PromptInput
                  sendMessage={sendMessage}
                  isStreaming={isStreaming}
                  cancelStream={cancelStream}
                  large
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
              <ComposerDisclaimer chatId={chatId} />
            </Box>
          </Box>
        </StickToBottom>
      </Flex>

      <SideDrawer
        isOpen={isDrawerOpen}
        onClose={() => setIsDrawerOpen(false)}
      />
    </Flex>
  )
}
