import { useQuery } from '@apollo/client'
import {
  Box,
  Flex,
  Icon,
  Image,
  keyframes,
  Popover,
  PopoverAnchor,
  type PopoverProps,
  Text,
} from '@chakra-ui/react'
import {
  Fragment,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { BiPlus, BiRightArrowAlt } from 'react-icons/bi'

import { PipeIcon } from '@/components/Icons'

import { stripFormIdPrefix } from '../helpers'
import { useFormOptions, usePipeSearch } from './pickerData'
import {
  describePipe,
  GET_START_PIPES,
  type PipeNode,
  PickerPanel,
  Row,
} from './StartCards'

interface Idea {
  title: string
  description: string
  prompt: string
  apps: string[]
}

const IDEAS: Idea[] = [
  {
    title: 'Log and email replies',
    description: 'Save responses to Excel and email respondents.',
    prompt:
      'Save each new form response to Excel, then email the respondent with Postman',
    apps: ['m365-excel', 'postman'],
  },
  {
    title: 'Set up notifications',
    description: 'Reach people by email, Telegram or Slack.',
    // Asks the AI to guide the choice of channel instead of assuming one.
    prompt:
      'I want to be notified when a new form response comes in. Ask me which channel I want to use (email, Telegram or Slack), then guide me through setting it up.',
    apps: ['telegram-bot', 'slack', 'postman'],
  },
]

const AppLogo = ({
  app,
  size = 56,
  rotate = 0,
  offsetY = 0,
  bobDelay = 0,
}: {
  app: string
  size?: number
  rotate?: number
  offsetY?: number
  /** Seconds. Offsets the bob so logos in one card do not move in lockstep. */
  bobDelay?: number
}) => (
  <Image
    className="card-logo"
    sx={{ animationDelay: `${bobDelay}s` }}
    src={`/apps/${app}/assets/favicon.svg`}
    alt=""
    boxSize={`${size}px`}
    flexShrink={0}
    objectFit="contain"
    transform={`translateY(${offsetY}px) rotate(${rotate}deg)`}
  />
)

// Distance from the card's top edge to just above the pill button. The panel
// sits this far into the card, so it appears to grow out of the pill.
const CARD_WIDTH = 224
const CARD_GAP = 30
const PANEL_WIDTH = 280
const PANEL_GAP = 24
// Lifts the panel above the card's vertical centre.
const PANEL_LIFT = 16

// An open card sits left of its panel, and the two together centre on the row.
// Offsets are measured from the row centre. `rowOffset` is the row centre
// minus the card's own centre.
const CARD_HEIGHT = 288
const OPEN_SCALE = 1
const OPEN_CARD_WIDTH = CARD_WIDTH * OPEN_SCALE
const OPEN_CARD_HEIGHT = CARD_HEIGHT * OPEN_SCALE
const PAIR_LEFT = -(OPEN_CARD_WIDTH + PANEL_GAP + PANEL_WIDTH) / 2
const openCardShift = (rowOffset: number) =>
  PAIR_LEFT + OPEN_CARD_WIDTH / 2 + rowOffset
const panelDistance = (rowOffset: number) =>
  PAIR_LEFT + OPEN_CARD_WIDTH + PANEL_GAP + rowOffset - CARD_WIDTH / 2

// A slow, even sway like something floating on water. The individual
// `translate` property leaves each logo's own tilt and offset alone.
const BOB = keyframes`
  0%, 100% { translate: 0 1px; }
  50% { translate: 0 -4px; }
`

// Fixed height leaves room for the staggered logos. The card centres logo and
// text as one group, so the space above and below stays even.
const LOGO_AREA = {
  h: '80px',
  flexShrink: 0,
  align: 'center',
  justify: 'center',
  position: 'relative',
} as const

// The row always shows three cards.
const MAX_CARDS = 3

// Resting tilt by position, so the row alternates whichever cards show.
const TILTS = [-2.5, 1, -2.5, 1]

const cardStyle = (tilt: number, rowOffset = 0) =>
  ({
    as: 'button',
    type: 'button',
    flexDir: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    textAlign: 'center',
    w: '224px',
    h: '288px',
    flexShrink: 0,
    p: 4,
    bg: 'white',
    border: '1px dashed',
    borderColor: 'gray.300',
    borderRadius: '20px',
    position: 'relative',
    overflow: 'hidden',
    // Dots fade out toward the text so the copy stays clean.
    _before: {
      content: '""',
      position: 'absolute',
      inset: 0,
      pointerEvents: 'none',
      backgroundImage:
        'radial-gradient(circle, rgba(150, 156, 172, 0.28) 1px, transparent 1.4px)',
      backgroundSize: '12px 12px',
      backgroundPosition: '6px 6px',
      WebkitMaskImage: 'linear-gradient(to bottom, #000 10%, transparent 62%)',
      maskImage: 'linear-gradient(to bottom, #000 10%, transparent 62%)',
    },
    transform: `rotate(${tilt}deg)`,
    // The overshoot curve gives the scale and tilt a springy pop.
    transition:
      'transform 0.35s cubic-bezier(0.34, 1.56, 0.64, 1), border-color 0.2s, opacity 0.2s, scale 0.2s',
    _hover: {
      transform: 'rotate(5deg) scale(1.08)',
      zIndex: 1,
      borderColor: 'gray.400',
    },
    // The action button fades in under the description on hover and keyboard focus.
    // An open panel keeps its card in the same state, so the card visibly owns it.
    sx: {
      '& .fan-left, & .fan-right': {
        transition: 'transform 0.45s cubic-bezier(0.34, 1.56, 0.64, 1)',
      },
      '&:hover .fan-left': { transform: 'translateX(-4px) rotate(-5deg)' },
      '&:hover .fan-right': { transform: 'translateX(4px) rotate(5deg)' },
      '& .card-arrow': { transition: 'transform 0.2s ease-out' },
      '&:hover .card-arrow, &[aria-expanded="true"] .card-arrow': {
        transform: 'translateX(2px)',
      },
      '&:hover .card-logo': {
        animation: `${BOB} 2.6s ease-in-out infinite`,
      },
      '@media (prefers-reduced-motion: reduce)': {
        '& .card-logo': { animation: 'none !important' },
        '& .card-arrow': { transition: 'none' },
        '&:hover .fan-left, &:hover .fan-right': { transform: 'none' },
      },
      '&:hover .card-action, &:focus-visible .card-action': { opacity: 1 },
      // The open panel replaces the pill.
      '&[aria-expanded="true"] .card-action, &[aria-expanded="true"]:hover .card-action':
        { opacity: 0 },
    },
    _expanded: {
      transform: `translateX(${openCardShift(rowOffset)}px) rotate(-5deg) scale(${OPEN_SCALE})`,
      // A long move needs a settle without the pop's overshoot.
      transition:
        'transform 0.5s cubic-bezier(0.22, 1, 0.36, 1), border-color 0.2s, opacity 0.2s, scale 0.2s',
      zIndex: 1,
      borderColor: 'gray.400',
    },
    _focusVisible: {
      outline: '2px solid',
      outlineColor: 'utility.focus-default',
      outlineOffset: '2px',
    },
  }) as const

const CardText = ({
  title,
  description,
  actionLabel,
  hasMenu = false,
}: {
  title: string
  description: string
  actionLabel?: string
  /** Adds an arrow, for pills that open a list. */
  hasMenu?: boolean
}) => (
  <Box position="relative" w="full">
    <Text
      fontSize="14px"
      lineHeight="20px"
      fontWeight={500}
      color="base.content.strong"
      // One line, so the pill always sits over the description.
      noOfLines={1}
    >
      {title}
    </Text>
    <Text
      mt={1}
      // Two lines fixed, so the pill sits at the same height on every card.
      minH="32px"
      fontSize="12px"
      lineHeight="16px"
      color="base.content.medium"
      noOfLines={2}
      transition="opacity 0.2s"
    >
      {description}
    </Text>
    {actionLabel && (
      <Flex
        className="card-action"
        position="absolute"
        top="calc(100% + 16px)"
        // A little wider than the text above, so it reads as a button and not a caption.
        left="-6px"
        right="-6px"
        align="center"
        justify="center"
        h="30px"
        pl={3.5}
        pr={hasMenu ? 2.5 : 3.5}
        borderRadius="full"
        bg="gray.100"
        color="base.content.strong"
        fontSize="12px"
        fontWeight={500}
        whiteSpace="nowrap"
        opacity={0}
        transition="opacity 0.2s"
        pointerEvents="none"
      >
        {actionLabel}
        {hasMenu && (
          <Icon
            className="card-arrow"
            as={BiRightArrowAlt}
            boxSize={4}
            ml={0.5}
            aria-hidden
          />
        )}
      </Flex>
    )}
  </Box>
)

/** What a picker needs from the page that hosts it. */
export interface PickerProps {
  placement: PopoverProps['placement']
  /** Popper offset: [along the edge, away from the anchor]. */
  offset: [number, number]
  panelWidth: string
  docked?: { height: string; from?: 'left' | 'right' }
  /** Draws the anchor, which must include a `PopoverAnchor`. */
  renderAnchor: (state: { isOpen: boolean; toggle: () => void }) => ReactNode
  onPickerChange?: OnPickerChange
}

// Forms plus an integration people pair with them. Three at most.
const FORM_CARD_APPS = ['formsg', 'm365-excel']

/** Opens a searchable list of the user's forms from whatever `renderAnchor` draws. */
export function FormPicker({
  placement,
  offset,
  panelWidth,
  docked,
  renderAnchor,
  onPickerChange,
  onSelectForm,
  onAddForm,
  isAddFormOpen,
}: PickerProps & {
  onSelectForm: (label: string, connectionId: string) => void
  onAddForm?: () => void
  /** While the add-form modal is open, the panel stays so the page keeps its state. */
  isAddFormOpen?: boolean
}) {
  const [isOpen, setIsOpen] = useState(false)
  const [isAdding, setIsAdding] = useState(false)
  const holdOpen = isAdding && isAddFormOpen === true
  useEffect(() => {
    if (!isAddFormOpen) {
      setIsAdding(false)
    }
  }, [isAddFormOpen])
  // Runs before paint, so the page reacts on the same frame as the tap.
  useLayoutEffect(() => {
    onPickerChange?.('form', isOpen)
  }, [isOpen, onPickerChange])
  const [query, setQuery] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)
  const { forms, isLoaded } = useFormOptions(isOpen)

  const close = () => {
    setIsOpen(false)
    setQuery('')
  }
  const normalisedQuery = query.trim().toLowerCase()
  const matches = forms.filter((form) =>
    stripFormIdPrefix(form.name).toLowerCase().includes(normalisedQuery),
  )

  return (
    <Popover
      isOpen={isOpen}
      onClose={holdOpen ? () => undefined : close}
      closeOnBlur={!holdOpen}
      initialFocusRef={searchRef}
      placement={placement}
      flip={false}
      offset={offset}
      isLazy
    >
      {renderAnchor({
        isOpen,
        toggle: () => setIsOpen((open) => !open),
      })}
      <PickerPanel
        label="Your forms"
        placeholder="Search forms"
        inputRef={searchRef}
        query={query}
        onQueryChange={setQuery}
        emptyText={isLoaded ? 'No forms match your search.' : 'Loading…'}
        isEmpty={matches.length === 0}
        width={panelWidth}
        docked={docked}
        footer={
          onAddForm && (
            <Row
              icon={
                <Icon as={BiPlus} boxSize={5} color="base.content.medium" />
              }
              label="Add a new form"
              onClick={() => {
                if (isAddFormOpen === undefined) {
                  close()
                } else {
                  setIsAdding(true)
                }
                onAddForm()
              }}
            />
          )
        }
      >
        {matches.map((form) => (
          <Row
            key={form.value}
            label={stripFormIdPrefix(form.name)}
            onClick={() => {
              close()
              onSelectForm(form.name, form.value)
            }}
          />
        ))}
      </PickerPanel>
    </Popover>
  )
}

/** Opens a searchable list of the user's forms beside the card. */
function FormCard({
  tilt,
  panelSkid,
  ...pickerProps
}: {
  tilt: number
  panelSkid: number
  onPickerChange?: OnPickerChange
  onSelectForm: (label: string, connectionId: string) => void
  onAddForm?: () => void
  isAddFormOpen?: boolean
}) {
  return (
    <FormPicker
      {...pickerProps}
      placement="right"
      offset={[-PANEL_LIFT, panelDistance(panelSkid)]}
      panelWidth={`${PANEL_WIDTH}px`}
      docked={{ height: `${OPEN_CARD_HEIGHT}px` }}
      renderAnchor={({ isOpen, toggle }) => (
        <PopoverAnchor>
          {/* The panel anchors to this still box, not the card that tilts and grows. */}
          <Box position="relative" w="224px" h="288px" flexShrink={0}>
            <Flex
              {...cardStyle(tilt, panelSkid)}
              aria-haspopup="dialog"
              aria-expanded={isOpen}
              onClick={toggle}
            >
              <Flex {...LOGO_AREA}>
                <LogoCluster apps={FORM_CARD_APPS} />
              </Flex>
              <CardText
                title="Automate your forms"
                description="Connect a form and build a workflow on its replies."
                actionLabel="Select form"
                hasMenu
              />
            </Flex>
          </Box>
        </PopoverAnchor>
      )}
    />
  )
}

/** One logo, or two staggered and tilted in opposite directions that fan out on hover. */
function LogoCluster({ apps }: { apps: string[] }) {
  if (apps.length === 1) {
    return <AppLogo app={apps[0]} />
  }
  // Three logos need smaller sizes to fit the card's width.
  const size = apps.length > 2 ? 44 : 56
  const last = apps.length - 1
  return (
    <Flex gap={apps.length > 2 ? 1 : 3} align="center">
      {apps.map((app, index) => (
        // The outer logos fan out on hover. The logo keeps its own tilt and bob.
        <Box
          key={app}
          className={
            index === 0 ? 'fan-left' : index === last ? 'fan-right' : undefined
          }
        >
          <AppLogo
            app={app}
            size={size}
            rotate={index % 2 === 0 ? -10 : 9}
            offsetY={index % 2 === 0 ? -8 : 8}
            bobDelay={index * 0.6}
          />
        </Box>
      ))}
    </Flex>
  )
}

/** Opens a searchable list of the user's pipes from whatever `renderAnchor` draws. */
export function PipePicker({
  placement,
  offset,
  panelWidth,
  docked,
  renderAnchor,
  onPickerChange,
  onSelectPipe,
}: PickerProps & {
  onSelectPipe: (name: string, pipeId: string) => void
}) {
  const [isOpen, setIsOpen] = useState(false)
  // Runs before paint, so the page reacts on the same frame as the tap.
  useLayoutEffect(() => {
    onPickerChange?.('pipe', isOpen)
  }, [isOpen, onPickerChange])
  const [query, setQuery] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)
  const { pipes, loading } = usePipeSearch(isOpen, query)
  const close = () => {
    setIsOpen(false)
    setQuery('')
  }

  return (
    <Popover
      isOpen={isOpen}
      onClose={close}
      initialFocusRef={searchRef}
      placement={placement}
      flip={false}
      offset={offset}
      isLazy
    >
      {renderAnchor({
        isOpen,
        toggle: () => setIsOpen((open) => !open),
      })}
      <PickerPanel
        label="Your pipes"
        placeholder="Search pipes"
        inputRef={searchRef}
        query={query}
        onQueryChange={setQuery}
        emptyText={loading ? 'Searching…' : 'No pipes match your search.'}
        isEmpty={pipes.length === 0}
        width={panelWidth}
        docked={docked}
      >
        {pipes.map((pipe) => (
          <Row
            key={pipe.id}
            label={pipe.name}
            caption={describePipe(pipe)}
            onClick={() => {
              close()
              onSelectPipe(pipe.name, pipe.id)
            }}
          />
        ))}
      </PickerPanel>
    </Popover>
  )
}

/** Opens a searchable list of the user's pipes beside the card. */
function PipeCard({
  tilt,
  panelSkid,
  ...pickerProps
}: {
  tilt: number
  panelSkid: number
  onPickerChange?: OnPickerChange
  onSelectPipe: (name: string, pipeId: string) => void
}) {
  return (
    <PipePicker
      {...pickerProps}
      placement="right"
      offset={[-PANEL_LIFT, panelDistance(panelSkid)]}
      panelWidth={`${PANEL_WIDTH}px`}
      docked={{ height: `${OPEN_CARD_HEIGHT}px` }}
      renderAnchor={({ isOpen, toggle }) => (
        <PopoverAnchor>
          {/* The panel anchors to this still box, not the card that tilts and grows. */}
          <Box position="relative" w="224px" h="288px" flexShrink={0}>
            <Flex
              {...cardStyle(tilt, panelSkid)}
              aria-haspopup="dialog"
              aria-expanded={isOpen}
              onClick={toggle}
            >
              <Flex {...LOGO_AREA}>
                <PipeIcon
                  className="card-logo"
                  boxSize="56px"
                  color="primary.500"
                  transform="rotate(-8deg)"
                />
              </Flex>
              <CardText
                title="Continue a draft pipe"
                description="Pick up a pipe you have not finished yet."
                actionLabel="Select pipe"
                hasMenu
              />
            </Flex>
          </Box>
        </PopoverAnchor>
      )}
    />
  )
}

function IdeaCard({
  idea,
  tilt,
  onPick,
}: {
  idea: Idea
  tilt: number
  onPick: (prompt: string) => void
}) {
  return (
    <Flex {...cardStyle(tilt)} onClick={() => onPick(idea.prompt)}>
      <Flex {...LOGO_AREA}>
        <LogoCluster apps={idea.apps} />
      </Flex>
      <CardText
        title={idea.title}
        description={idea.description}
        actionLabel="Try it"
      />
    </Flex>
  )
}

export type PickerKind = 'form' | 'pipe'

/** Reports a picker opening or closing, so the page can guide the choice. */
type OnPickerChange = (kind: PickerKind, isOpen: boolean) => void

interface IdeaCardsProps {
  onPickerChange?: OnPickerChange
  onPick: (prompt: string) => void
  onSelectForm?: (label: string, connectionId: string) => void
  onAddForm?: () => void
  isAddFormOpen?: boolean
  onSelectPipe?: (name: string, pipeId: string) => void
}

/** Example workflows and a way back into an existing pipe. Hidden on narrow screens. */
export default function IdeaCards({
  onPickerChange,
  onPick,
  onSelectForm,
  onAddForm,
  isAddFormOpen,
  onSelectPipe,
}: IdeaCardsProps) {
  // Someone with pipes gets the pipe card in the second slot, in place of
  // the first example. Everyone else gets the examples.
  const { data } = useQuery<{
    getFlows: { edges: Array<{ node: PipeNode }> }
  }>(GET_START_PIPES, {
    skip: !onSelectPipe,
    fetchPolicy: 'cache-and-network',
  })
  const hasPipes = (data?.getFlows?.edges?.length ?? 0) > 0
  // Hidden until the check finishes, so the set never swaps in view.
  const isReady = !onSelectPipe || data !== undefined

  const ideaEntries = IDEAS.map((idea) => ({
    key: idea.title,
    render: (tilt: number) => (
      <IdeaCard idea={idea} tilt={tilt} onPick={onPick} />
    ),
  }))
  const entries: Array<{
    key: string
    render: (tilt: number, panelSkid: number) => ReactNode
  }> = [
    ...(onSelectForm
      ? [
          {
            key: 'form',
            render: (tilt: number, panelSkid: number) => (
              <FormCard
                tilt={tilt}
                panelSkid={panelSkid}
                onPickerChange={onPickerChange}
                onSelectForm={onSelectForm}
                onAddForm={onAddForm}
                isAddFormOpen={isAddFormOpen}
              />
            ),
          },
        ]
      : []),
    ...(onSelectPipe && hasPipes
      ? [
          {
            key: 'pipe',
            render: (tilt: number, panelSkid: number) => (
              <PipeCard
                tilt={tilt}
                panelSkid={panelSkid}
                onPickerChange={onPickerChange}
                onSelectPipe={onSelectPipe}
              />
            ),
          },
          ...ideaEntries.slice(1),
        ]
      : ideaEntries),
  ].slice(0, MAX_CARDS)
  // Each card needs its distance from the row centre to line up with its panel.
  const cards = entries.map((entry, index) => (
    <Fragment key={entry.key}>
      {entry.render(
        TILTS[index],
        ((entries.length - 1) / 2 - index) * (CARD_WIDTH + CARD_GAP),
      )}
    </Fragment>
  ))

  return (
    <Flex
      opacity={isReady ? 1 : 0}
      transition="opacity 0.25s"
      pointerEvents={isReady ? undefined : 'none'}
      gap={`${CARD_GAP}px`}
      justify="center"
      display={{ base: 'none', lg: 'flex' }}
      // Cards without the open panel fade out.
      sx={{
        '&:has([aria-expanded="true"]) > :not(.chakra-popover__popper):not(:has([aria-expanded="true"])):not([aria-expanded="true"])':
          {
            opacity: 0,
            scale: '0.96',
            pointerEvents: 'none',
          },
        '@media (prefers-reduced-motion: reduce)': {
          '& button': { transition: 'none' },
        },
      }}
    >
      {cards}
    </Flex>
  )
}
