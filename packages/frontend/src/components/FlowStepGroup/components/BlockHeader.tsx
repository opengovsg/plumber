import { Flex, Icon, Text, Tooltip } from '@chakra-ui/react'
import type { ReactNode } from 'react'
import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { BiSolidCheckCircle } from 'react-icons/bi'

import { EditorContext } from '@/contexts/Editor'
import type { EditorStep } from '@/graphql/editor-flow'
import { getStepCaptureAttributes } from '@/helpers/editor-event-context'
import { useUnsavedChanges } from '@/hooks/useUnsavedChanges'

import UnsavedChangesAlert from '../../Editor/components/UnsavedChangesAlert'
import {
  BLOCK_ACTIONS_OVERLAY_WIDTH_PX,
  blockActionsOverlayStyles,
  conditionBlockStyles,
} from '../Content/IfThen/styles'
import { buildConditionSentence } from '../helpers/buildConditionSentence'
import type { ConditionPreviewPart } from '../helpers/getConditionBlockPreview'

const COMPLETED_BADGE_SIZE_PX = 16

/** How far the badge sits outside the label's top trailing corner. */
const COMPLETED_BADGE_OVERHANG_PX = COMPLETED_BADGE_SIZE_PX / 2

interface BlockHeaderProps {
  badgeLabel: string
  previewParts: ConditionPreviewPart[]
  step: EditorStep
  /**
   * Owned by the caller: `step.status` alone reads `completed` on a block
   * that has no steps to run.
   */
  isCompleted: boolean
  isSelected?: boolean
  actions?: ReactNode
}

/**
 * Shared header for nested condition blocks (IF / CONTINUE IF / REPEAT).
 *
 * IMPORTANT: the actions overlay the trailing edge, so revealing them on hover
 * does not reflow the sentence.
 */
export default function BlockHeader({
  badgeLabel,
  previewParts,
  step,
  isCompleted,
  isSelected = false,
  actions,
}: BlockHeaderProps): JSX.Element {
  const {
    currentStepId,
    isDrawerOpen,
    onDrawerClose,
    onDrawerOpen,
    setCurrentStepId,
    varInfoMap,
  } = useContext(EditorContext)

  const {
    cancelRef,
    isWarningOpen,
    onWarningClose,
    handleProceed,
    handleLeave: discardChanges,
  } = useUnsavedChanges({
    onProceed: () => {
      setCurrentStepId(step.id)
      onDrawerOpen()
    },
  })

  const handleClick = useCallback(() => {
    if (isDrawerOpen && currentStepId === step.id) {
      setCurrentStepId(null)
      onDrawerClose()

      return
    }

    handleProceed()
  }, [
    currentStepId,
    handleProceed,
    isDrawerOpen,
    onDrawerClose,
    setCurrentStepId,
    step.id,
  ])

  const headerBg = isSelected ? 'primary.50' : conditionBlockStyles.header.bg

  // Not `useStepMetadata`'s stepName, which falls back to "If-then" and would
  // mask the condition on every unnamed block.
  // IMPORTANT: clearing the name saves `''`, which must read as no name.
  const customStepName = step.config?.stepName || undefined

  const conditionSentence = useMemo(
    () =>
      customStepName
        ? undefined
        : buildConditionSentence(
            badgeLabel,
            previewParts,
            (id) => varInfoMap.get(`{{${id}}}`)?.label,
          ),
    [badgeLabel, customStepName, previewParts, varInfoMap],
  )

  // The value half is cut by layout, so only the rendered box can report a
  // clamp.
  const clampedTextRef = useRef<HTMLParagraphElement>(null)
  const [isClamped, setIsClamped] = useState(false)

  useEffect(() => {
    const element = clampedTextRef.current

    if (!element) {
      return
    }

    const measure = () =>
      setIsClamped(element.scrollHeight > element.clientHeight + 1)

    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)

    return () => observer.disconnect()
  }, [conditionSentence, customStepName])

  return (
    <>
      <Flex
        {...conditionBlockStyles.header}
        // On the header only, so a click on a step inside the block names that step.
        {...getStepCaptureAttributes(step)}
        position="relative"
        role="group"
        alignItems="center"
        cursor="pointer"
        bg={headerBg}
        _hover={{ bg: 'interaction.muted.neutral.hover' }}
        onClick={handleClick}
      >
        <Tooltip
          // A tooltip repeating text already fully on screen is noise.
          isDisabled={!conditionSentence?.isLeadingTruncated && !isClamped}
          label={
            customStepName
              ? `${badgeLabel} ${customStepName}`
              : conditionSentence?.fullSentence
          }
          placement="top-start"
          openDelay={300}
          hasArrow
        >
          <Text
            ref={clampedTextRef}
            flex="1"
            minW={0}
            noOfLines={2}
            textStyle="body-2"
            color="base.content.medium"
            // Reserved only at the widths where the overlay is always on,
            // since desktop hides it until hover.
            pr={{
              base: actions ? `${BLOCK_ACTIONS_OVERLAY_WIDTH_PX}px` : 0,
              lg: 0,
            }}
            // Room for the completion badge, which `noOfLines`' own
            // `overflow: hidden` would otherwise cut.
            // IMPORTANT: the negative margin cancels it, so the sentence stays
            // centred and the header keeps its height.
            pt={`${COMPLETED_BADGE_OVERHANG_PX}px`}
            mt={`-${COMPLETED_BADGE_OVERHANG_PX}px`}
          >
            <Text
              as="span"
              position="relative"
              display="inline-flex"
              alignItems="center"
              verticalAlign="text-bottom"
              px={2}
              py="2px"
              mr={2}
              borderRadius="md"
              bg="primary.100"
              color="primary.500"
              textStyle="caption-3"
            >
              {badgeLabel}
              {isCompleted && (
                <Flex
                  as="span"
                  position="absolute"
                  top={0}
                  insetEnd={0}
                  boxSize={`${COMPLETED_BADGE_SIZE_PX}px`}
                  transform={`translate(${COMPLETED_BADGE_OVERHANG_PX}px, -${COMPLETED_BADGE_OVERHANG_PX}px)`}
                  borderRadius="full"
                  bg="white"
                >
                  <Icon
                    boxSize="full"
                    color="interaction.success.default"
                    as={BiSolidCheckCircle}
                  />
                </Flex>
              )}
            </Text>
            {customStepName ??
              conditionSentence?.parts.map((part, index) => {
                if (part.type === 'text' || part.type === 'literal') {
                  return (
                    <span key={`${part.type}-${index}`}>{part.display}</span>
                  )
                }

                return (
                  <Text
                    as="span"
                    key={
                      part.type === 'emphasis'
                        ? `em-${index}`
                        : `var-${part.id}-${index}`
                    }
                    fontWeight="700"
                    color="base.content.strong"
                  >
                    {part.display}
                  </Text>
                )
              })}
          </Text>
        </Tooltip>

        {actions && (
          <Flex
            position="absolute"
            top={0}
            right={0}
            bottom={0}
            zIndex={1}
            alignItems="center"
            {...blockActionsOverlayStyles}
            bg={headerBg}
            // Always on for touch, since there is no hover there.
            opacity={{ base: 1, lg: 0 }}
            pointerEvents={{ base: 'auto', lg: 'none' }}
            transition="opacity 0.15s ease-in-out"
            _groupHover={{
              opacity: 1,
              pointerEvents: 'auto',
              bg: 'interaction.muted.neutral.hover',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {actions}
          </Flex>
        )}
      </Flex>

      <UnsavedChangesAlert
        cancelRef={cancelRef}
        isOpen={isWarningOpen}
        onClose={onWarningClose}
        onLeave={discardChanges}
      />
    </>
  )
}
