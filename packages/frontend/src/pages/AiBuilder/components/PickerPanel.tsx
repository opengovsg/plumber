import {
  Flex,
  Icon,
  Input,
  InputGroup,
  InputLeftElement,
  keyframes,
  PopoverContent,
  type PopoverProps,
  Text,
  usePrefersReducedMotion,
} from '@chakra-ui/react'
import { type ReactNode, type RefObject } from 'react'
import { BiChevronLeft, BiSearch } from 'react-icons/bi'

// Both panels share one size so they feel like the same control.
const PANEL_HEIGHT = '240px'

const ROW_FADE_UP = keyframes`
  from { opacity: 0; transform: translateY(6px); }
  to { opacity: 1; transform: none; }
`

// Only the first eight rows stagger, so a long list does not keep its last rows waiting.
const ROW_STAGGER = Object.fromEntries(
  Array.from({ length: 8 }, (_, index) => [
    `& > *:nth-of-type(${index + 1})`,
    { animationDelay: `${80 + index * 20}ms` },
  ]),
)

// The panel grows out of the card with a springy overshoot. The exit is
// shorter and has no overshoot, so closing feels quick.
const PANEL_MOTION = {
  variants: {
    exit: {
      opacity: 0,
      scale: 0.92,
      transition: { duration: 0.12, ease: 'easeIn' },
    },
    enter: {
      opacity: 1,
      scale: 1,
      transition: { duration: 0.22, ease: [0.34, 1.56, 0.64, 1] },
    },
  },
}

// A docked panel slides out from the card it sits beside.
const PANEL_MOTION_DOCKED = {
  variants: {
    exit: {
      opacity: 0,
      x: -12,
      transition: { duration: 0.12, ease: 'easeIn' },
    },
    enter: {
      opacity: 1,
      x: 0,
      transition: { duration: 0.3, ease: [0.22, 1, 0.36, 1] },
    },
  },
}

const PANEL_MOTION_DOCKED_FROM_RIGHT = {
  variants: {
    ...PANEL_MOTION_DOCKED.variants,
    exit: { ...PANEL_MOTION_DOCKED.variants.exit, x: 12 },
  },
}

const PANEL_MOTION_REDUCED = {
  variants: {
    exit: { opacity: 0, transition: { duration: 0.1 } },
    enter: { opacity: 1, transition: { duration: 0.1 } },
  },
}

export type PickerKind = 'form' | 'pipe'

/** Reports a picker opening or closing, so the page can guide the choice. */
export type OnPickerChange = (kind: PickerKind, isOpen: boolean) => void

/** What a picker needs from the page that hosts it. */
export interface PickerProps {
  placement: PopoverProps['placement']
  /** Popper offset: [along the edge, away from the anchor]. */
  offset: [number, number]
  panelWidth: string
  docked?: { height: string; from?: 'left' | 'right' }
  /**
   * Draws the anchor, which must include a `PopoverAnchor` and a `PopoverTrigger`.
   *
   * IMPORTANT: the trigger must be a `PopoverTrigger`, or pressing it while open closes and reopens the panel.
   */
  renderAnchor: (state: { isOpen: boolean }) => ReactNode
  onPickerChange?: OnPickerChange
  /** `onPickerChange` also fires on mount and on press start, so it cannot count opens. */
  onOpen?: () => void
}

export const Row = ({
  icon,
  label,
  isDisabled = false,
  onClick,
}: {
  icon?: React.ReactNode
  label: string
  isDisabled?: boolean
  onClick: () => void
}) => {
  return (
    <Flex
      as="button"
      type="button"
      align="center"
      gap={3}
      w="full"
      px={4}
      py={3}
      textAlign="left"
      layerStyle="focusRing.default"
      disabled={isDisabled}
      opacity={isDisabled ? 0.4 : undefined}
      cursor={isDisabled ? 'not-allowed' : undefined}
      _hover={
        isDisabled ? undefined : { bg: 'interaction.muted.neutral.hover' }
      }
      onClick={isDisabled ? undefined : onClick}
    >
      {icon && (
        <Flex boxSize={5} flexShrink={0} align="center" justify="center">
          {icon}
        </Flex>
      )}
      <Text
        fontSize="14px"
        lineHeight="20px"
        fontWeight={400}
        color="base.content.strong"
        flex={1}
        noOfLines={1}
        title={label}
      >
        {label}
      </Text>
    </Flex>
  )
}

/** Searchable list panel. Pipes and forms both open this. */
export const PickerPanel = ({
  label,
  placeholder,
  inputRef,
  query,
  onQueryChange,
  emptyText,
  isEmpty,
  footer,
  width = 'full',
  docked,
  hideSearch,
  autoHeight,
  onBack,
  children,
}: {
  label: string
  placeholder?: string
  inputRef?: RefObject<HTMLInputElement>
  query?: string
  onQueryChange?: (value: string) => void
  emptyText: string
  isEmpty: boolean
  footer?: React.ReactNode
  /** Defaults to the anchor's width. Pass a size when the anchor is narrow. */
  width?: string
  /** Sits beside a card, with the card's height and corners. */
  docked?: {
    height: string
    /** The side of the panel that touches the card. Defaults to `left`. */
    from?: 'left' | 'right'
  }
  /** Shows a plain list, for a short set of choices. */
  hideSearch?: boolean
  /** Fits the content, up to the usual panel height. */
  autoHeight?: boolean
  /** Adds a back button before the search box. */
  onBack?: () => void
  children: React.ReactNode
}) => {
  const prefersReducedMotion = usePrefersReducedMotion()

  return (
    <PopoverContent
      aria-label={label}
      motionProps={
        prefersReducedMotion
          ? PANEL_MOTION_REDUCED
          : docked
            ? docked.from === 'right'
              ? PANEL_MOTION_DOCKED_FROM_RIGHT
              : PANEL_MOTION_DOCKED
            : PANEL_MOTION
      }
      w={width}
      h={docked?.height ?? (autoHeight ? undefined : PANEL_HEIGHT)}
      minH={docked?.height}
      maxH={docked?.height ?? (autoHeight ? PANEL_HEIGHT : undefined)}
      display="flex"
      flexDir="column"
      bg="white"
      border="1px"
      borderColor="gray.200"
      borderRadius={docked ? '20px' : '16px'}
      boxShadow={docked ? 'none' : '0 8px 24px rgba(31, 41, 55, 0.12)'}
      overflow="hidden"
    >
      {!hideSearch && (
        <Flex
          px={4}
          py={3}
          flexShrink={0}
          borderBottom="1px solid"
          borderColor="base.divider.medium"
        >
          {onBack && (
            <Flex
              as="button"
              type="button"
              aria-label="Back"
              align="center"
              justify="center"
              boxSize={8}
              flexShrink={0}
              mr={1}
              borderRadius="full"
              color="base.content.medium"
              _hover={{ bg: 'interaction.muted.neutral.hover' }}
              layerStyle="focusRing.default"
              onClick={onBack}
            >
              <Icon as={BiChevronLeft} boxSize={5} />
            </Flex>
          )}
          <InputGroup size="sm">
            <InputLeftElement pointerEvents="none">
              <Icon as={BiSearch} boxSize={4} color="base.content.medium" />
            </InputLeftElement>
            <Input
              ref={inputRef}
              value={query}
              onChange={(event) => onQueryChange?.(event.target.value)}
              placeholder={placeholder}
              aria-label={placeholder}
              borderRadius="lg"
            />
          </InputGroup>
        </Flex>
      )}
      <Flex
        flexDir="column"
        flex={1}
        minH={0}
        overflowY="auto"
        py={1}
        sx={
          prefersReducedMotion
            ? undefined
            : {
                '& > *': {
                  animation: `${ROW_FADE_UP} 200ms ease-out both`,
                },
                ...ROW_STAGGER,
              }
        }
      >
        {isEmpty ? (
          <Text textStyle="body-2" color="base.content.medium" px={4} py={3}>
            {emptyText}
          </Text>
        ) : (
          children
        )}
      </Flex>
      {footer && (
        <Flex
          flexShrink={0}
          flexDir="column"
          borderTop="1px solid"
          borderColor="base.divider.medium"
        >
          {footer}
        </Flex>
      )}
    </PopoverContent>
  )
}
