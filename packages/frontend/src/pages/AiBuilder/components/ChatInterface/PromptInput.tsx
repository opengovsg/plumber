import { Box, Flex, Image, Text, Textarea } from '@chakra-ui/react'
import { usePostHog } from 'posthog-js/react'
import {
  type FormEvent,
  type KeyboardEvent,
  type SyntheticEvent,
  useEffect,
  useRef,
  useState,
} from 'react'

import {
  type ClarificationQuestion,
  type ColumnTablePart,
  type DynamicPickerPart,
  type TileSetupPart,
} from '@/hooks/useChatStream'
import { useAiBuilderContext } from '@/pages/AiBuilder/AiBuilderContext'
import ChoicePicker from '@/pages/AiBuilder/components/ChatInterface/ChoicePicker'
import ColumnTablePicker from '@/pages/AiBuilder/components/ChatInterface/ColumnTablePicker'
import DynamicPicker from '@/pages/AiBuilder/components/ChatInterface/DynamicPicker'
import SecretKeyWarningDialog from '@/pages/AiBuilder/components/ChatInterface/SecretKeyWarningDialog'
import TileSetupPicker from '@/pages/AiBuilder/components/ChatInterface/TileSetupPicker'
import ConnectFormPopover from '@/pages/AiBuilder/components/ConnectFormPopover'
import { COMPOSER_BORDER_RADIUS } from '@/pages/AiBuilder/constants'
import {
  buildNoOptionsFoundMessage,
  containsSecretKey,
} from '@/pages/AiBuilder/helpers'

import { buildColumnTableReply } from './helpers/columnTableReply'
import { isTilesListTablesPicker } from './helpers/isTilesListTablesPicker'
import { buildTileSetupReply } from './helpers/tileSetupReply'
import SendButton from './SendButton'

interface PromptInputProps {
  isStreaming: boolean
  /** Start page: the form entrance lives in a row under the composer instead. */
  hideFormEntrance?: boolean
  /** Adds a little more room before the leading control. */
  roomyLeading?: boolean
  /** A 120px capsule, as on the start page and in the chat. */
  large?: boolean
  /** Start page: replaces the form entrance at the left of the capsule. */
  leadingSlot?: React.ReactNode
  placeholder?: string
  initialValue?: string
  sendMessage: (message: string) => void
  /** Called only for text the user typed, not for picker answers. */
  onTypedSend?: (message: string) => void
  /** A typed message that got no reply, put back so the user can send it again. */
  failedPrompt?: string | null
  cancelStream: () => void
  clarification?: ClarificationQuestion[]
  dynamicPicker?: DynamicPickerPart['data']
  columnTable?: ColumnTablePart['data']
  tileSetup?: TileSetupPart['data']
  onAddConnection?: (context: { question: string; appKey: string }) => void
  /** Form URL already shared in the conversation (drives the picker's forced key-completion card). */
  knownFormUrl?: string
  /** Opens the Add-new-form modal (empty-state "Connect your form" entry). */
  onConnectForm?: () => void
  /** Kicks off the chat with an existing connection. */
  onSelectExistingForm?: (label: string, connectionId: string) => void
  /**
   * Display-only chip anchoring the conversation's form to the composer —
   * the connected form's title, or the shared URL (isConnected: false)
   * before a secret key has been added.
   */
  attachedForm?: { label: string; isConnected?: boolean } | null
}

const STREAMING_PLACEHOLDER = 'Generating a reply…'

// Display-only chip anchoring the conversation's form to the composer.
// It matches the "Connect your form" pill's box, so the row keeps its height once a form connects.
function FormChip({
  form,
}: {
  form: { label: string; isConnected?: boolean }
}) {
  return (
    <Flex
      align="center"
      gap={2}
      h="36px"
      bg="gray.50"
      border="1px"
      borderColor="transparent"
      borderRadius="full"
      px={2.5}
      maxW="full"
    >
      <Image
        src="/apps/formsg/assets/favicon.svg"
        boxSize="16px"
        flexShrink={0}
        alt="FormSG"
      />
      <Text
        fontSize="sm"
        fontWeight="medium"
        noOfLines={1}
        color="gray.700"
        title={form.label}
      >
        {form.label}
      </Text>
      {form.isConnected === false && (
        <Text fontSize="sm" color="gray.400" flexShrink={0} whiteSpace="nowrap">
          · not connected
        </Text>
      )}
    </Flex>
  )
}

export default function PromptInput({
  isStreaming,
  hideFormEntrance = false,
  roomyLeading = false,
  large = false,
  leadingSlot,
  placeholder = 'Send a message',
  initialValue = '',
  sendMessage,
  onTypedSend,
  failedPrompt = null,
  cancelStream,
  clarification,
  dynamicPicker,
  columnTable,
  tileSetup,
  onAddConnection,
  knownFormUrl,
  onConnectForm,
  onSelectExistingForm,
  attachedForm,
}: PromptInputProps) {
  const posthog = usePostHog()
  const { steps } = useAiBuilderContext()
  const [input, setInput] = useState<string>(initialValue)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  const [selectedAnswers, setSelectedAnswers] = useState<
    Record<number, string>
  >({})

  const [currentQuestionIdx, setCurrentQuestionIdx] = useState(0)
  const [showSecretKeyWarning, setShowSecretKeyWarning] = useState(false)
  const secretKeyDialogCancelRef = useRef<HTMLButtonElement>(null)

  // Reset state whenever a new clarification arrives
  useEffect(() => {
    setSelectedAnswers({})
    setCurrentQuestionIdx(0)
  }, [clarification])

  const doSend = () => {
    posthog.capture('ai_builder:message_sent')
    onTypedSend?.(input)
    sendMessage(input)
    setInput('')
    setSelectedAnswers({})

    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto'
    }
  }

  const handleSubmit = (e: SyntheticEvent) => {
    e.preventDefault()

    if (!input?.trim() || isStreaming) {
      return
    }

    if (containsSecretKey(input)) {
      setShowSecretKeyWarning(true)

      return
    }

    doSend()
  }

  const handleSendAnyway = () => {
    setShowSecretKeyWarning(false)
    doSend()
  }

  const handleKeyPress = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      handleSubmit(e)
    }
  }

  const handleResize = (e?: FormEvent<HTMLTextAreaElement>) => {
    const target = e?.currentTarget || textareaRef.current

    if (!target) {
      return
    }

    const maxHeight = window.innerHeight * 0.4 - 100
    target.style.height = 'auto'
    target.style.height = Math.min(target.scrollHeight, maxHeight) + 'px'
  }

  // Trigger resize on mount if initialValue is pre-filled
  useEffect(() => {
    if (initialValue) {
      handleResize()
    }
    // oxlint-disable-next-line react/exhaustive-deps
  }, [])

  useEffect(() => {
    if (failedPrompt !== null) {
      // Keeps anything the user typed while the request was running.
      setInput((current) => current || failedPrompt)
    }
  }, [failedPrompt])

  // The restored text is set from code, so it fires no input event to resize on.
  useEffect(() => {
    if (failedPrompt !== null && input === failedPrompt) {
      handleResize()
    }
  }, [failedPrompt, input])

  const shownPlaceholder = isStreaming ? STREAMING_PLACEHOLDER : placeholder

  // The resize handler above only fires on typed input, but a long
  // placeholder wraps onto multiple lines too — without this, the fixed
  // single-row height overflows and shows a spurious scrollbar. Measure the
  // placeholder's wrapped height the same way (swap it into the DOM value
  // just for the measurement) whenever the box is empty.
  useEffect(() => {
    const el = textareaRef.current

    if (!el || input) {
      return
    }

    const original = el.value
    el.value = shownPlaceholder
    handleResize({ currentTarget: el } as FormEvent<HTMLTextAreaElement>)
    el.value = original
  }, [shownPlaceholder, input])

  // Builds the combined Q:/A: message from an explicit answers map (rather
  // than reading `selectedAnswers` state) since state from the same tick
  // as the last answer isn't guaranteed to have landed yet.
  const sendAnswers = (answers: Record<number, string>) => {
    if (!clarification) {
      return
    }

    const combined = clarification
      .map((q, i) => `Q: ${q.question}\nA: ${answers[i]}`)
      .join('\n\n')

    sendMessage(combined)
    setSelectedAnswers({})
    setCurrentQuestionIdx(0)
  }

  // Single-select: answering always advances immediately, or sends
  // immediately if this was the last question — there's no separate
  // confirm/send step, matching a plain single-select picker.
  const handleAnswer = (answer: string) => {
    if (isStreaming || !clarification) {
      return
    }

    const newAnswers = { ...selectedAnswers, [currentQuestionIdx]: answer }

    const isLast = currentQuestionIdx === clarification.length - 1

    if (isLast) {
      sendAnswers(newAnswers)
    } else {
      setSelectedAnswers(newAnswers)
      setCurrentQuestionIdx((prev) => prev + 1)
    }
  }

  // Back/next only move which already-answered question is in view, to
  // review or change an earlier answer — they never trigger a send.
  const handleBack = () => {
    setCurrentQuestionIdx((prev) => Math.max(0, prev - 1))
  }

  const handleNext = () => {
    if (!clarification) {
      return
    }

    setCurrentQuestionIdx((prev) =>
      Math.min(clarification.length - 1, prev + 1),
    )
  }

  const handleOptionClick = (optionIdx: number) => {
    if (!clarification) {
      return
    }

    handleAnswer(clarification[currentQuestionIdx].options[optionIdx])
  }

  if (tileSetup) {
    return (
      <TileSetupPicker
        data={tileSetup}
        isStreaming={isStreaming}
        onSave={(name, columns) => {
          sendMessage(buildTileSetupReply(tileSetup.question, name, columns))
        }}
        cancelStream={cancelStream}
      />
    )
  }

  if (columnTable) {
    return (
      <ColumnTablePicker
        data={columnTable}
        isStreaming={isStreaming}
        onSave={(rows) => {
          sendMessage(buildColumnTableReply(columnTable.question, rows))
        }}
        cancelStream={cancelStream}
      />
    )
  }

  if (dynamicPicker) {
    const isAppKeyMode = 'appKey' in dynamicPicker

    return (
      <DynamicPicker
        question={dynamicPicker.question}
        {...(isAppKeyMode
          ? { appKey: dynamicPicker.appKey }
          : { stepId: dynamicPicker.stepId, dynamicKey: dynamicPicker.key })}
        isStreaming={isStreaming}
        onSelect={(name, value) => {
          sendMessage(`Q: ${dynamicPicker.question}\nA: ${name} (id: ${value})`)
        }}
        onSkip={() => {
          sendMessage(`Q: ${dynamicPicker.question}\nA: skip`)
        }}
        onNoOptionsFound={
          isAppKeyMode
            ? undefined
            : (reason) => {
                sendMessage(
                  buildNoOptionsFoundMessage(dynamicPicker.question, reason),
                )
              }
        }
        onAddConnection={
          onAddConnection && isAppKeyMode
            ? () =>
                onAddConnection({
                  question: dynamicPicker.question,
                  appKey: dynamicPicker.appKey,
                })
            : undefined
        }
        onCreateNew={
          isTilesListTablesPicker(dynamicPicker, steps)
            ? () => sendMessage(`Q: ${dynamicPicker.question}\nA: [create new]`)
            : undefined
        }
        knownFormUrl={knownFormUrl}
        cancelStream={cancelStream}
      />
    )
  }

  if (clarification && clarification.length > 0) {
    return (
      <ChoicePicker
        clarification={clarification}
        currentQuestionIdx={currentQuestionIdx}
        selectedAnswers={selectedAnswers}
        isStreaming={isStreaming}
        onOptionClick={handleOptionClick}
        onFreeTextSubmit={handleAnswer}
        onBack={handleBack}
        onNext={handleNext}
        cancelStream={cancelStream}
      />
    )
  }

  const actionIcon = (
    <SendButton
      onClick={handleSubmit}
      isDisabled={!input?.trim()}
      isStreaming={isStreaming}
      onStop={cancelStream}
    />
  )

  // The form entrance sits at the left of the capsule, like an attach button.
  const formEntrance = hideFormEntrance ? (
    (leadingSlot ?? null)
  ) : attachedForm?.isConnected ? (
    <FormChip form={attachedForm} />
  ) : onConnectForm && onSelectExistingForm ? (
    <ConnectFormPopover
      isStreaming={isStreaming}
      onSelectExisting={onSelectExistingForm}
      onAddNewForm={onConnectForm}
    />
  ) : attachedForm ? (
    // Dead-end fallback: a URL is known but not connected, and
    // there's no trigger left to retry through (e.g. post-pipe,
    // before the LLM's connection picker has fired).
    <FormChip form={attachedForm} />
  ) : null

  // Large input: the form entrance sits in a row under the text, with send at the far right.
  const hasBottomRow = large && Boolean(formEntrance)

  return (
    <Box w="full" maxW="4xl">
      <Flex
        flexDir={hasBottomRow ? 'column' : undefined}
        justify={hasBottomRow ? 'space-between' : undefined}
        align={hasBottomRow ? 'stretch' : 'flex-end'}
        gap={1}
        bg="white"
        border="1px"
        borderColor="gray.200"
        borderRadius={COMPOSER_BORDER_RADIUS}
        boxShadow="0 1px 2px rgba(31, 41, 55, 0.04), 0 4px 16px rgba(31, 41, 55, 0.08)"
        pl={hasBottomRow ? 2 : formEntrance ? (roomyLeading ? 3 : 2) : 4}
        pr={2}
        py={hasBottomRow ? 2 : large ? 1 : 1.5}
        w="full"
        minH={large ? '120px' : '52px'}
        height="auto"
      >
        {formEntrance && !hasBottomRow && (
          <Flex
            flexShrink={0}
            align="center"
            h={large ? '48px' : '40px'}
            maxW="40%"
          >
            {formEntrance}
          </Flex>
        )}
        <Textarea
          ref={textareaRef}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyPress}
          placeholder={shownPlaceholder}
          flex={hasBottomRow ? '0 0 auto' : 1}
          minW={0}
          resize="none"
          border="none"
          bg="transparent"
          px={hasBottomRow ? 3 : 2}
          py={large ? 3 : 2}
          color="gray.900"
          aria-label="Describe what you want to automate"
          _placeholder={{ color: 'gray.500' }}
          _focus={{ outline: 'none', boxShadow: 'none' }}
          fontSize="base"
          lineHeight="6"
          // Fills the large box so the text starts at the top and the send button stays low.
          minH={hasBottomRow ? '48px' : large ? '110px' : undefined}
          maxH="calc(40vh - 100px)"
          rows={1}
          overflowY="auto"
          sx={{
            '&::-webkit-scrollbar': {
              width: '8px',
            },
            '&::-webkit-scrollbar-track': {
              background: 'transparent',
            },
            '&::-webkit-scrollbar-thumb': {
              backgroundColor: 'rgba(0, 0, 0, 0.2)',
              borderRadius: '4px',
            },
            '&::-webkit-scrollbar-thumb:hover': {
              backgroundColor: 'rgba(0, 0, 0, 0.3)',
            },
          }}
          onInput={handleResize}
          onFocus={(e) => {
            // prevent iOS Safari from zooming in on input focus
            e.currentTarget.style.fontSize = '16px'
          }}
        />
        {hasBottomRow ? (
          <Flex align="center" justify="space-between" gap={2}>
            {formEntrance}
            <Flex flexShrink={0} align="center" pr={1}>
              {actionIcon}
            </Flex>
          </Flex>
        ) : (
          <Flex
            flexShrink={0}
            align="center"
            h={large ? '48px' : '40px'}
            pr={1}
          >
            {actionIcon}
          </Flex>
        )}
      </Flex>

      <SecretKeyWarningDialog
        cancelRef={secretKeyDialogCancelRef}
        isOpen={showSecretKeyWarning}
        onClose={() => setShowSecretKeyWarning(false)}
        onSendAnyway={handleSendAnyway}
      />
    </Box>
  )
}
