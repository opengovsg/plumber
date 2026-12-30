import {
  Box,
  Flex,
  Icon,
  Image,
  keyframes,
  PopoverAnchor,
  PopoverTrigger,
  useBreakpointValue,
} from '@chakra-ui/react'
import { usePostHog } from 'posthog-js/react'
import { type ReactNode, useEffect, useRef } from 'react'
import { BiRightArrowAlt } from 'react-icons/bi'

import { PipeIcon } from '@/components/Icons'

import FormPicker from './FormPicker'
import { type PickerKind } from './PickerPanel'
import PipePicker from './PipePicker'

// The arrow drifts right and returns while the card is hovered.
const ARROW_NUDGE = keyframes`
  0%, 100% { transform: translateX(0); }
  50% { transform: translateX(6px); }
`

// Illustration tints from the card design. The theme has no pastel blue or pink scale to map them to.
const CARD_PALETTE = {
  form: {
    accent: '#2F5FA8',
    bg: '#F0F7FF',
    border: '#E1EEFB',
    bar: '#DCE9F7',
  },
  pipe: {
    bg: '#FDF2FD',
    border: '#F8E2F6',
    bar: '#F8DDF6',
    connector: '#F2C7EE',
  },
}

const CARD_WIDTH = 192
const CARD_HEIGHT = 252

// The pink card tucks behind the blue one.
const OVERLAP = 12
const PANEL_WIDTH = 280
const PANEL_GAP = 24

// The open card rises a little, and the input steps down to make room.
const OPEN_LIFT = 20

// Offsets are measured from the row centre. Each card keeps its side of the
// pair: blue sits left of its panel and pink sits right of its panel, so
// neither card crosses the other.
const CARD_CENTRE = (CARD_WIDTH - OVERLAP) / 2
const PAIR_LEFT = -(CARD_WIDTH + PANEL_GAP + PANEL_WIDTH) / 2

// Blue: card on the left, panel on its right.
const BLUE_SHIFT = PAIR_LEFT + CARD_WIDTH / 2 + CARD_CENTRE

const BLUE_PANEL_DISTANCE =
  PAIR_LEFT + CARD_WIDTH + PANEL_GAP - (-CARD_CENTRE + CARD_WIDTH / 2)

// A lone blue card sits at the row centre, with its panel on the right.
const SOLO_SHIFT = PAIR_LEFT + CARD_WIDTH / 2
const SOLO_PANEL_DISTANCE = PAIR_LEFT + CARD_WIDTH + PANEL_GAP - CARD_WIDTH / 2

// Pink: card on the right, panel on its left.
const PINK_SHIFT =
  PAIR_LEFT + PANEL_WIDTH + PANEL_GAP + CARD_WIDTH / 2 - CARD_CENTRE

const PINK_PANEL_DISTANCE =
  CARD_CENTRE - CARD_WIDTH / 2 - (PAIR_LEFT + PANEL_WIDTH)

type OnPickerChange = (kind: PickerKind, isOpen: boolean) => void

interface VisualCardProps {
  label: string
  /** Shown in the pill that marks the card as tappable. */
  actionLabel: string
  accent: string
  isOpen: boolean
  /** Fires when a press starts, so the page reacts before the click lands. */
  onPressStart: () => void
  /** Fires when a press ends without opening the card. */
  onPressCancel: () => void
  tilt: number
  /** Leans further the same way on hover. */
  hoverTilt: number
  /** Slides away from the other card on hover, so the pair fans out. */
  fanShift: number
  /** Horizontal move that seats the open card beside its panel. */
  openShift: number
  bg: string
  borderColor: string
  zIndex: number
  children: ReactNode
}

const VisualCard = ({
  label,
  actionLabel,
  accent,
  isOpen,
  onPressStart,
  onPressCancel,
  tilt,
  hoverTilt,
  fanShift,
  openShift,
  bg,
  borderColor,
  zIndex,
  children,
}: VisualCardProps) => {
  return (
    <PopoverAnchor>
      {/* The panel anchors to this still box, not the card that tilts and lifts. */}
      <Box
        position="relative"
        w={`${CARD_WIDTH}px`}
        h={`${CARD_HEIGHT}px`}
        flexShrink={0}
        // The open card stays above the one that is fading out.
        zIndex={isOpen ? 3 : zIndex}
      >
        <PopoverTrigger>
          <Flex
            as="button"
            type="button"
            aria-label={label}
            onPointerDown={(event) => {
              if (event.button === 0 && !isOpen) {
                onPressStart()
              }
            }}
            onPointerLeave={() => {
              if (!isOpen) {
                onPressCancel()
              }
            }}
            onPointerCancel={() => {
              if (!isOpen) {
                onPressCancel()
              }
            }}
            flexDir="column"
            align="flex-start"
            gap={5}
            w="full"
            h="full"
            // 16px sides keep the logo, bars and pill on one edge, and give the pill room.
            p={4}
            bg={bg}
            border="1px solid"
            borderColor={borderColor}
            borderRadius="28px"
            textAlign="left"
            layerStyle="focusRing.default"
            transform={`rotate(${tilt}deg)`}
            // The overshoot curve gives the lift a springy pop.
            transition="transform 0.35s cubic-bezier(0.34, 1.56, 0.64, 1), box-shadow 0.25s"
            _hover={{
              transform: `translateX(${fanShift}px) translateY(-8px) rotate(${hoverTilt}deg) scale(1.04)`,
              boxShadow: '0 12px 28px rgba(31, 41, 55, 0.1)',
            }}
            _expanded={{
              transform: `translateX(${openShift}px) translateY(-${OPEN_LIFT}px) rotate(0deg)`,
              // A long move settles without the pop's overshoot.
              transition:
                'transform 0.5s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.25s',
              boxShadow: 'none',
            }}
            sx={{
              '@media (prefers-reduced-motion: reduce)': { transition: 'none' },
            }}
          >
            {children}
            {/* Inside the card, so it tilts with it. Bottom room clears the input. */}
            <Flex
              mt="auto"
              mb="28px"
              w="full"
              h="36px"
              align="center"
              justify="center"
              gap={1}
              bg="white"
              border="1px solid"
              borderColor={borderColor}
              borderRadius="full"
              color={accent}
              fontSize="13px"
              lineHeight="20px"
              fontWeight={500}
              sx={{
                transition: 'opacity 0.2s',
                // The open panel replaces the pill.
                'button[aria-expanded="true"] &': { opacity: 0 },
                '& .card-arrow': { transition: 'transform 0.2s ease-out' },

                'button[aria-expanded="true"] & .card-arrow': {
                  transform: 'translateX(3px)',
                },
                'button:hover & .card-arrow': {
                  animation: `${ARROW_NUDGE} 1s ease-in-out infinite`,
                },
                '@media (prefers-reduced-motion: reduce)': {
                  'button:hover & .card-arrow': { animation: 'none' },
                },
              }}
            >
              {actionLabel}
              <Icon
                className="card-arrow"
                as={BiRightArrowAlt}
                boxSize={4}
                aria-hidden
              />
            </Flex>
          </Flex>
        </PopoverTrigger>
      </Box>
    </PopoverAnchor>
  )
}

const bar = (bg: string, width: string) => (
  <Box h="28px" w={width} bg={bg} borderRadius="8px" flexShrink={0} />
)

interface VisualCardsProps {
  /** Hides the cards until the page knows which ones to show. */
  isReady?: boolean
  /** Only users with pipes get the pink card. */
  showPipeCard?: boolean
  /** Fades the cards out while the user writes in the input. */
  isFaded?: boolean
  onPickerChange?: OnPickerChange
  onSelectForm?: (label: string, connectionId: string) => void
  onAddForm?: () => void
  isAddFormOpen?: boolean
  onSelectPipe?: (name: string, pipeId: string) => void
}

export default function VisualCards({
  isReady = true,
  showPipeCard = true,
  isFaded = false,
  onPickerChange,
  onSelectForm,
  onAddForm,
  isAddFormOpen,
  onSelectPipe,
}: VisualCardsProps) {
  const posthog = usePostHog()
  const isSolo = !(showPipeCard && onSelectPipe)
  // IMPORTANT: ChatInterface hides the cards below md. Keep this breakpoint in step with it.
  const isWideScreen = useBreakpointValue({ base: false, md: true }) === true
  const hasCapturedShown = useRef(false)

  const isVisible = isReady && !isFaded && isWideScreen

  useEffect(() => {
    if (!isVisible || hasCapturedShown.current) {
      return
    }

    hasCapturedShown.current = true
    // The pipe card is hidden from users without draft pipes, so card usage must be compared per group.
    posthog.capture('ai_builder:start_cards_shown', { has_pipe_card: !isSolo })
  }, [isVisible, isSolo, posthog])

  // A cached pipe check can add the pipe card after start_cards_shown, so each event records it too.
  const captureCard = (
    action: 'opened' | 'selected',
    card: PickerKind,
  ): void => {
    posthog.capture(`ai_builder:start_card_${action}`, {
      card,
      has_pipe_card: !isSolo,
    })
  }

  return (
    <Flex
      justify="center"
      opacity={isReady && !isFaded ? 1 : 0}
      // Hidden cards must also leave the tab order, which opacity alone does not do.
      visibility={isReady && !isFaded ? 'visible' : 'hidden'}
      transition="opacity 0.25s, visibility 0.25s"
      pointerEvents={isReady && !isFaded ? undefined : 'none'}
      // The other card fades out while a panel is open.
      sx={{
        '& > *': { transition: 'opacity 0.25s, visibility 0.25s' },
        '@media (prefers-reduced-motion: reduce)': { transition: 'none' },
        '&:has([aria-expanded="true"]) > :not(:has([aria-expanded="true"])):not(.chakra-popover__popper)':
          { opacity: 0, visibility: 'hidden', pointerEvents: 'none' },
      }}
    >
      {onSelectForm && (
        <FormPicker
          placement="right"
          offset={[
            -OPEN_LIFT,
            isSolo ? SOLO_PANEL_DISTANCE : BLUE_PANEL_DISTANCE,
          ]}
          panelWidth={`${PANEL_WIDTH}px`}
          docked={{ height: `${CARD_HEIGHT}px` }}
          onPickerChange={onPickerChange}
          onOpen={() => captureCard('opened', 'form')}
          onSelectForm={(label, connectionId) => {
            captureCard('selected', 'form')
            onSelectForm(label, connectionId)
          }}
          onAddForm={onAddForm}
          isAddFormOpen={isAddFormOpen}
          renderAnchor={({ isOpen }) => (
            <VisualCard
              label="Start from a form"
              actionLabel="Select form"
              accent={CARD_PALETTE.form.accent}
              isOpen={isOpen}
              onPressStart={() => onPickerChange?.('form', true)}
              onPressCancel={() => onPickerChange?.('form', false)}
              // Alone, the card stands straight and shows less, so it does not look unbalanced.
              tilt={isSolo ? 0 : -6}
              hoverTilt={-11}
              fanShift={-14}
              openShift={isSolo ? SOLO_SHIFT : BLUE_SHIFT}
              bg={CARD_PALETTE.form.bg}
              borderColor={CARD_PALETTE.form.border}
              zIndex={2}
            >
              {/* Both logos sit in a 32px row, with the drawn shapes starting on the
                  bars' left edge. The pipe mark has about 10% empty margin in its square. */}
              <Flex h="32px" w="full" align="flex-start" flexShrink={0}>
                <Image
                  src="/apps/formsg/assets/favicon.svg"
                  boxSize="28px"
                  mt="2px"
                  alt=""
                />
              </Flex>
              <Flex flexDir="column" gap={3} w="full">
                {bar(CARD_PALETTE.form.bar, '92%')}
                {!isSolo && bar(CARD_PALETTE.form.bar, '100%')}
              </Flex>
            </VisualCard>
          )}
        />
      )}
      {showPipeCard && onSelectPipe && (
        <Box ml={`-${OVERLAP}px`}>
          <PipePicker
            placement="left"
            offset={[-OPEN_LIFT, PINK_PANEL_DISTANCE]}
            panelWidth={`${PANEL_WIDTH}px`}
            docked={{ height: `${CARD_HEIGHT}px`, from: 'right' }}
            onPickerChange={onPickerChange}
            onOpen={() => captureCard('opened', 'pipe')}
            onSelectPipe={(name, pipeId) => {
              captureCard('selected', 'pipe')
              onSelectPipe(name, pipeId)
            }}
            renderAnchor={({ isOpen }) => (
              <VisualCard
                label="Continue a draft pipe"
                actionLabel="Select pipe"
                accent="primary.600"
                isOpen={isOpen}
                onPressStart={() => onPickerChange?.('pipe', true)}
                onPressCancel={() => onPickerChange?.('pipe', false)}
                tilt={5}
                hoverTilt={10}
                fanShift={14}
                openShift={PINK_SHIFT}
                bg={CARD_PALETTE.pipe.bg}
                borderColor={CARD_PALETTE.pipe.border}
                zIndex={1}
              >
                <Flex h="32px" w="full" align="flex-start" flexShrink={0}>
                  <PipeIcon
                    boxSize="32px"
                    color="primary.500"
                    ml="-3px"
                    mt="-3px"
                  />
                </Flex>
                <Flex flexDir="column" align="center" w="full">
                  {bar(CARD_PALETTE.pipe.bar, '86%')}
                  <Box
                    h="16px"
                    borderLeft="2px dotted"
                    borderColor={CARD_PALETTE.pipe.connector}
                    my="2px"
                  />
                  {bar(CARD_PALETTE.pipe.bar, '78%')}
                </Flex>
              </VisualCard>
            )}
          />
        </Box>
      )}
    </Flex>
  )
}
