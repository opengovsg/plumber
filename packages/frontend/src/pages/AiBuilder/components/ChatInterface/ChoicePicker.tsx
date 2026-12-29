import { Box, Button, Flex, Icon, Text, Textarea } from '@chakra-ui/react'
import { Badge } from '@opengovsg/design-system-react'
import {
  type FormEvent,
  type KeyboardEvent,
  useEffect,
  useRef,
  useState,
} from 'react'
import type { IconType } from 'react-icons'
import {
  FaChevronLeft,
  FaChevronRight,
  FaExclamationTriangle,
} from 'react-icons/fa'

import { type ClarificationQuestion } from '@/hooks/useChatStream'
import { COMPOSER_BORDER_RADIUS } from '@/pages/AiBuilder/constants'

import SendButton from './SendButton'

interface ChoicePickerProps {
  clarification: ClarificationQuestion[]
  currentQuestionIdx: number
  selectedAnswers: Record<number, string>
  isStreaming: boolean
  onOptionClick: (optionIdx: number) => void
  onFreeTextSubmit: (text: string) => void
  onBack: () => void
  onNext: () => void
  cancelStream: () => void
}

function PagerButton({
  icon,
  label,
  isDisabled,
  onClick,
}: {
  icon: IconType
  label: string
  isDisabled: boolean
  onClick: () => void
}) {
  return (
    <Flex
      as="button"
      type="button"
      aria-label={label}
      align="center"
      justify="center"
      boxSize="24px"
      borderRadius="full"
      color={isDisabled ? 'gray.300' : 'gray.600'}
      cursor={isDisabled ? 'default' : 'pointer'}
      transition="background-color 0.15s ease"
      _hover={isDisabled ? undefined : { bg: 'blackAlpha.50' }}
      disabled={isDisabled}
      onClick={onClick}
    >
      <Icon as={icon} boxSize="10px" />
    </Flex>
  )
}

export default function ChoicePicker({
  clarification,
  currentQuestionIdx,
  selectedAnswers,
  isStreaming,
  onOptionClick,
  onFreeTextSubmit,
  onBack,
  onNext,
  cancelStream,
}: ChoicePickerProps) {
  const [input, setInput] = useState('')
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  const currentQ = clarification[currentQuestionIdx] ?? clarification[0]
  const isMulti = clarification.length > 1
  const isLast = currentQuestionIdx === clarification.length - 1
  const currentAnswer = selectedAnswers[currentQuestionIdx]
  // Back/next in the header only page through already-answered questions to
  // review or change one — they can't skip ahead past what's been answered.
  const canGoBack = isMulti && currentQuestionIdx > 0
  const canGoNext = isMulti && !isLast && currentAnswer !== undefined

  const handleResize = (e?: FormEvent<HTMLTextAreaElement>) => {
    const target = e?.currentTarget || textareaRef.current

    if (!target) {
      return
    }

    const maxHeight = window.innerHeight * 0.4 - 100
    target.style.height = 'auto'
    target.style.height = Math.min(target.scrollHeight, maxHeight) + 'px'
  }

  // Restore a free-text answer when navigating back to this question. If the
  // saved answer matches one of the listed options, it's already shown via
  // the highlighted button above, so leave the text box empty.
  useEffect(() => {
    const isFreeTextAnswer =
      currentAnswer !== undefined && !currentQ.options.includes(currentAnswer)

    setInput(isFreeTextAnswer ? currentAnswer : '')
    requestAnimationFrame(() => handleResize())
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentQuestionIdx])

  const handleSubmit = () => {
    if (!input.trim() || isStreaming) {
      return
    }

    onFreeTextSubmit(input)
    setInput('')

    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto'
    }
  }

  const handleKeyPress = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      handleSubmit()
    }
  }

  const isWarning = currentQ.isWarning

  return (
    <Box w="full" maxW="4xl">
      <Box
        bg={isWarning ? 'red.50' : 'white'}
        border="1px"
        borderColor={isWarning ? 'red.300' : 'gray.200'}
        borderRadius={COMPOSER_BORDER_RADIUS}
        boxShadow="0 2px 4px rgba(0,0,0,0.1)"
        // 20px inset keeps the 10px option corners concentric with the card.
        p={5}
        w="full"
      >
        <Flex justify="space-between" align="flex-start" mb={3}>
          <Flex align="flex-start" gap={2}>
            {isWarning && (
              <Icon
                as={FaExclamationTriangle}
                color="red.500"
                fontSize="16px"
                flexShrink={0}
                mt="3px"
              />
            )}
            <Text
              fontWeight={isWarning ? 'semibold' : 'medium'}
              color={isWarning ? undefined : 'base.content.strong'}
            >
              {currentQ.question}
            </Text>
          </Flex>
          {isMulti && (
            <Flex align="center" gap={0.5} ml={3} mt="-2px" flexShrink={0}>
              <PagerButton
                icon={FaChevronLeft}
                label="Previous question"
                isDisabled={!canGoBack || isStreaming}
                onClick={onBack}
              />
              <Text
                textStyle="subhead-2"
                fontWeight={500}
                color="gray.600"
                whiteSpace="nowrap"
                sx={{ fontVariantNumeric: 'tabular-nums' }}
                aria-live="polite"
              >
                {currentQuestionIdx + 1} of {clarification.length}
              </Text>
              <PagerButton
                icon={FaChevronRight}
                label="Next question"
                isDisabled={!canGoNext || isStreaming}
                onClick={onNext}
              />
            </Flex>
          )}
        </Flex>

        {currentQ.options.length > 0 && (
          <Flex direction="column" gap={2} maxH="360px" overflowY="auto">
            {currentQ.options.map((opt, optIdx) => {
              const isSelected = opt === currentAnswer

              return (
                <Button
                  key={optIdx}
                  variant="outline"
                  justifyContent="flex-start"
                  h="auto"
                  borderRadius="10px"
                  py={2}
                  pl="9px"
                  pr={4}
                  isDisabled={isStreaming}
                  onClick={() => onOptionClick(optIdx)}
                  borderColor={isSelected ? 'primary.500' : 'gray.200'}
                  bg={isSelected ? 'primary.50' : 'white'}
                  color="gray.800"
                  _hover={{ borderColor: 'primary.300', bg: 'primary.50' }}
                  _active={{ bg: 'primary.100' }}
                  gap={2}
                >
                  <Badge
                    colorScheme="secondary"
                    variant="subtle"
                    size="sm"
                    flexShrink={0}
                    w="22px"
                    justifyContent="center"
                  >
                    {optIdx + 1}
                  </Badge>
                  <Text textAlign="left" whiteSpace="normal" color="gray.800">
                    {opt}
                  </Text>
                </Button>
              )
            })}
          </Flex>
        )}

        <Box borderTop="1px" borderColor="gray.100" mt={4} pt={3}>
          <Flex gap={2} align="flex-end">
            <Textarea
              ref={textareaRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyPress}
              placeholder={
                currentQ.options.length > 0
                  ? 'Or describe your answer...'
                  : 'Enter your answer...'
              }
              resize="none"
              border="none"
              bg="transparent"
              px={0}
              // Matches the send button's height so one line sits centred beside it.
              py="6px"
              lineHeight="24px"
              color="gray.900"
              _placeholder={{ color: 'gray.400' }}
              _focus={{ outline: 'none', boxShadow: 'none' }}
              fontSize="md"
              rows={1}
              maxH="120px"
              overflowY="auto"
              onInput={handleResize}
              isDisabled={isStreaming}
            />
            <SendButton
              onClick={handleSubmit}
              isDisabled={!input.trim()}
              isStreaming={isStreaming}
              onStop={cancelStream}
            />
          </Flex>
        </Box>
      </Box>
    </Box>
  )
}
