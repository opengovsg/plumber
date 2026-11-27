import { gql, useQuery } from '@apollo/client'
import {
  Flex,
  Icon,
  Image,
  Input,
  InputGroup,
  InputLeftElement,
  keyframes,
  Popover,
  PopoverAnchor,
  PopoverContent,
  Text,
  usePrefersReducedMotion,
} from '@chakra-ui/react'
import { type RefObject, useEffect, useRef, useState } from 'react'
import { BiChevronDown, BiChevronLeft, BiPlus, BiSearch } from 'react-icons/bi'

import { PipeIcon } from '@/components/Icons'

import { stripFormIdPrefix } from '../helpers'

const CARD_PIPES = 2
const LIST_PIPES = 3
const RECENT_PIPES = 10
const SEARCH_PIPES = 30
// Both panels share one size so they feel like the same control.
const PANEL_HEIGHT = '240px'

const ROW_FADE_UP = keyframes`
  from { opacity: 0; transform: translateY(6px); }
  to { opacity: 1; transform: none; }
`

// Rows rise in one after another. Rows past the eighth share a delay.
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

export const GET_START_PIPES = gql`
  query GetStartPipes {
    getFlows(limit: 10, offset: 0) {
      edges {
        node {
          id
          name
          active
        }
      }
    }
  }
`

export const SEARCH_PIPES_QUERY = gql`
  query SearchStartPipes($name: String) {
    getFlows(limit: 30, offset: 0, name: $name) {
      edges {
        node {
          id
          name
          active
        }
      }
    }
  }
`

export function useDebounced<T>(value: T, delayMs = 250): T {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs)
    return () => clearTimeout(timer)
  }, [value, delayMs])
  return debounced
}

interface FormConnectionOption {
  name: string
  value: string
}

export interface PipeNode {
  id: string
  name: string
  active: boolean
}

interface StartCardsProps {
  /** `list` shows three pipes under a small heading. */
  variant?: 'default' | 'list'
  onSelectForm?: (label: string, connectionId: string) => void
  onAddForm?: () => void
  onSelectPipe?: (name: string, pipeId: string) => void
}

const cardProps = {
  w: 'full',
  bg: 'white',
  border: '1px',
  borderColor: 'gray.200',
  borderRadius: '16px',
  overflow: 'hidden',
} as const

// The list layout fills its cards with a near-white tint and a hairline border.
const listCardProps = {
  bg: '#FBFBFB',
  borderWidth: '0.5px',
} as const

export function Row({
  icon,
  indent,
  label,
  caption,
  large,
  onClick,
}: {
  icon?: React.ReactNode
  /** Aligns a row without an icon under a heading's text. */
  indent?: boolean
  /** 16px label, for the list layout. */
  large?: boolean
  label: string
  caption?: string
  onClick: () => void
}) {
  return (
    <Flex
      as="button"
      type="button"
      align="center"
      gap={3}
      pl={indent ? 12 : 4}
      pr={4}
      py={3}
      textAlign="left"
      layerStyle="focusRing.default"
      _hover={{ bg: 'interaction.muted.neutral.hover' }}
      onClick={onClick}
    >
      {icon && (
        <Flex boxSize={5} flexShrink={0} align="center" justify="center">
          {icon}
        </Flex>
      )}
      <Text
        fontSize={large ? '16px' : '14px'}
        lineHeight={large ? '24px' : '20px'}
        fontWeight={400}
        color="base.content.strong"
        flex={1}
        noOfLines={1}
        title={label}
      >
        {label}
      </Text>
      {caption && (
        <Text
          fontSize="12px"
          lineHeight="16px"
          fontWeight={400}
          color="base.content.medium"
          flexShrink={0}
        >
          {caption}
        </Text>
      )}
    </Flex>
  )
}

// Both cards open with the same heading, so they read as equal choices.
const cardTitleProps = {
  textStyle: 'subhead-1',
  color: 'base.content.strong',
} as const

function CardTitle({
  icon,
  compact = false,
  children,
}: {
  icon: React.ReactNode
  /** 14px medium, matching the list layout's form card title. */
  compact?: boolean
  children: string
}) {
  return (
    <Flex align="center" gap={3} px={4} pt={4} pb={2}>
      <Flex boxSize={5} flexShrink={0} align="center" justify="center">
        {icon}
      </Flex>
      <Text
        {...cardTitleProps}
        {...(compact && {
          textStyle: undefined,
          fontSize: '16px',
          lineHeight: '24px',
          fontWeight: 500,
          letterSpacing: '-0.005em',
        })}
      >
        {children}
      </Text>
    </Flex>
  )
}

/** Searchable list panel. Pipes and forms both open this. */
export function PickerPanel({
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
}) {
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

// The nav's pipe icon marks the pipe card. The form card uses the FormSG mark.
const pipeIcon = <PipeIcon boxSize={5} color="primary.500" />

export const describePipe = (pipe: PipeNode): string | undefined =>
  pipe.active ? 'Published' : undefined

/**
 * Start-page cards in the middle of the page. The first lists recent pipes to
 * continue. The second starts from a form. A card with nothing to offer is
 * not rendered, so the page never jumps.
 */
export default function StartCards({
  variant = 'default',
  onSelectForm,
  onAddForm,
  onSelectPipe,
}: StartCardsProps) {
  const [forms, setForms] = useState<FormConnectionOption[]>([])
  const [formsLoaded, setFormsLoaded] = useState(false)
  const [formQuery, setFormQuery] = useState('')
  const [pipeQuery, setPipeQuery] = useState('')
  // One panel at a time. Each opens above the line that was tapped.
  const [openPanel, setOpenPanel] = useState<'pipes' | 'forms' | null>(null)
  const searchRef = useRef<HTMLInputElement>(null)

  const closePanel = () => {
    setOpenPanel(null)
    setPipeQuery('')
    setFormQuery('')
  }
  const debouncedPipeQuery = useDebounced(pipeQuery.trim())

  useEffect(() => {
    if (!onSelectForm) {
      return
    }
    const controller = new AbortController()
    fetch('/api/connections?appKey=formsg', {
      credentials: 'include',
      signal: controller.signal,
    })
      .then((res) => (res.ok ? res.json() : { data: [] }))
      .then((json) => {
        setForms(json.data ?? [])
        setFormsLoaded(true)
      })
      .catch(() => {
        // Without forms, a click on the card goes straight to adding one.
        setFormsLoaded(true)
      })
    return () => controller.abort()
  }, [onSelectForm])

  const { data } = useQuery<{
    getFlows: { edges: Array<{ node: PipeNode }> }
  }>(GET_START_PIPES, {
    skip: !onSelectPipe,
    fetchPolicy: 'cache-and-network',
  })
  const pipes = (data?.getFlows?.edges ?? [])
    .map((edge) => edge.node)
    .slice(0, RECENT_PIPES)
  const isList = variant === 'list'
  const cardPipes = pipes.slice(0, isList ? LIST_PIPES : CARD_PIPES)

  const { data: searchData, loading: isSearching } = useQuery<{
    getFlows: { edges: Array<{ node: PipeNode }> }
  }>(SEARCH_PIPES_QUERY, {
    skip: !onSelectPipe || openPanel !== 'pipes',
    variables: { name: debouncedPipeQuery || undefined },
    fetchPolicy: 'cache-and-network',
  })
  const searchedPipes = (searchData?.getFlows?.edges ?? [])
    .map((edge) => edge.node)
    .slice(0, SEARCH_PIPES)

  const normalisedFormQuery = formQuery.trim().toLowerCase()
  const searchedForms = forms.filter((form) =>
    stripFormIdPrefix(form.name).toLowerCase().includes(normalisedFormQuery),
  )

  const pipePicker = (
    <PickerPanel
      label="All pipes"
      placeholder="Search pipes"
      inputRef={searchRef}
      query={pipeQuery}
      onQueryChange={setPipeQuery}
      emptyText={isSearching ? 'Searching…' : 'No pipes match your search.'}
      isEmpty={searchedPipes.length === 0}
    >
      {searchedPipes.map((pipe) => (
        <Row
          key={pipe.id}
          large={isList}
          label={pipe.name}
          caption={describePipe(pipe)}
          onClick={() => {
            closePanel()
            onSelectPipe?.(pipe.name, pipe.id)
          }}
        />
      ))}
    </PickerPanel>
  )

  const showPipeCard = Boolean(onSelectPipe) && pipes.length > 0
  const showFormCard = Boolean(onSelectForm || onAddForm)
  if (!showPipeCard && !showFormCard) {
    return null
  }

  const handleFormCardClick = () => {
    // Nothing to pick from, so go straight to adding a form.
    if (formsLoaded && forms.length === 0 && onAddForm) {
      onAddForm()
      return
    }
    setOpenPanel((current) => (current === 'forms' ? null : 'forms'))
  }

  const togglePanel = (panel: 'pipes' | 'forms') =>
    setOpenPanel((current) => (current === panel ? null : panel))

  return (
    <Flex
      // The list layout puts the pipe card first. Only the visual order changes.
      flexDir={isList ? 'column-reverse' : 'column'}
      gap={3}
      w="full"
    >
      {showFormCard && (
        <Popover
          initialFocusRef={searchRef}
          isOpen={openPanel === 'forms'}
          onClose={closePanel}
          placement="top-start"
          matchWidth
          isLazy
        >
          <PopoverAnchor>
            <Flex
              {...cardProps}
              {...(isList && listCardProps)}
              as="button"
              type="button"
              align="center"
              gap={3}
              px={4}
              py={4}
              textAlign="left"
              layerStyle="focusRing.default"
              _hover={{ bg: 'interaction.muted.neutral.hover' }}
              aria-haspopup="dialog"
              aria-expanded={openPanel === 'forms'}
              onClick={handleFormCardClick}
            >
              {/* The FormSG mark fills its whole box, the pipe glyph fills about 80%.
                  A smaller image in the same 20px slot balances them. */}
              <Flex boxSize={5} flexShrink={0} align="center" justify="center">
                <Image
                  src="/apps/formsg/assets/favicon.svg"
                  boxSize={4}
                  alt=""
                />
              </Flex>
              <Text
                {...cardTitleProps}
                {...(isList && {
                  textStyle: undefined,
                  fontSize: '16px',
                  lineHeight: '24px',
                  fontWeight: 500,
                  letterSpacing: '-0.005em',
                })}
                flex={1}
                flexShrink={0}
              >
                Start from a form
              </Text>
              <Icon
                as={BiChevronDown}
                boxSize={4}
                color="base.content.medium"
                flexShrink={0}
                transform={openPanel === 'forms' ? 'rotate(180deg)' : undefined}
                transition="transform 0.15s ease-out"
                sx={{
                  '@media (prefers-reduced-motion: reduce)': {
                    transition: 'none',
                  },
                }}
              />
            </Flex>
          </PopoverAnchor>
          <PickerPanel
            label="Your forms"
            placeholder="Search forms"
            inputRef={searchRef}
            query={formQuery}
            onQueryChange={setFormQuery}
            emptyText="No forms match your search."
            isEmpty={searchedForms.length === 0}
            footer={
              onAddForm && (
                <Row
                  large={isList}
                  icon={
                    <Icon as={BiPlus} boxSize={5} color="base.content.medium" />
                  }
                  label="Add a new form"
                  onClick={() => {
                    closePanel()
                    onAddForm()
                  }}
                />
              )
            }
          >
            {searchedForms.map((form) => (
              <Row
                key={form.value}
                large={isList}
                label={stripFormIdPrefix(form.name)}
                onClick={() => {
                  closePanel()
                  onSelectForm?.(form.name, form.value)
                }}
              />
            ))}
          </PickerPanel>
        </Popover>
      )}
      {showPipeCard && (
        <Flex
          {...cardProps}
          {...(isList && listCardProps)}
          // Visible so the panel can rise above the card edge.
          overflow="visible"
          flexDir="column"
          pb={1}
          role="group"
          aria-label="Continue a draft pipe"
        >
          {isList ? (
            // The chevron opens the full pipe list, like the form card's chevron.
            <Popover
              initialFocusRef={searchRef}
              isOpen={openPanel === 'pipes'}
              onClose={closePanel}
              placement="top-start"
              matchWidth
              isLazy
            >
              <PopoverAnchor>
                <Flex
                  as="button"
                  type="button"
                  align="center"
                  gap={3}
                  px={4}
                  pt={4}
                  pb={2}
                  textAlign="left"
                  borderTopRadius="15px"
                  layerStyle="focusRing.default"
                  _hover={{ bg: 'interaction.muted.neutral.hover' }}
                  aria-haspopup="dialog"
                  aria-expanded={openPanel === 'pipes'}
                  onClick={() => togglePanel('pipes')}
                >
                  <Flex
                    boxSize={5}
                    flexShrink={0}
                    align="center"
                    justify="center"
                  >
                    {pipeIcon}
                  </Flex>
                  <Text
                    {...cardTitleProps}
                    textStyle={undefined}
                    fontSize="16px"
                    lineHeight="24px"
                    fontWeight={500}
                    letterSpacing="-0.005em"
                    flex={1}
                  >
                    Continue a draft pipe
                  </Text>
                  <Icon
                    as={BiChevronDown}
                    boxSize={4}
                    color="base.content.medium"
                    flexShrink={0}
                    transform={
                      openPanel === 'pipes' ? 'rotate(180deg)' : undefined
                    }
                    transition="transform 0.15s ease-out"
                    sx={{
                      '@media (prefers-reduced-motion: reduce)': {
                        transition: 'none',
                      },
                    }}
                  />
                </Flex>
              </PopoverAnchor>
              {pipePicker}
            </Popover>
          ) : (
            <CardTitle icon={pipeIcon}>Continue a draft pipe</CardTitle>
          )}
          {cardPipes.map((pipe) => (
            <Row
              key={pipe.id}
              indent
              large={isList}
              label={pipe.name}
              caption={isList ? undefined : describePipe(pipe)}
              onClick={() => onSelectPipe?.(pipe.name, pipe.id)}
            />
          ))}
          {!isList && pipes.length > 0 && (
            <>
              <Flex h="1px" bg="base.divider.medium" my={1} />
              <Popover
                initialFocusRef={searchRef}
                isOpen={openPanel === 'pipes'}
                onClose={closePanel}
                placement="top-start"
                matchWidth
                isLazy
              >
                <PopoverAnchor>
                  <Flex
                    as="button"
                    type="button"
                    align="center"
                    justify="space-between"
                    gap={1}
                    // Lines up with the row text above.
                    pl={isList ? 4 : 12}
                    pr={4}
                    py={3}
                    // The card no longer clips, so round the hover fill to its corners.
                    borderBottomRadius="15px"
                    fontSize="14px"
                    lineHeight="20px"
                    fontWeight={400}
                    color="base.content.medium"
                    layerStyle="focusRing.default"
                    _hover={{ bg: 'interaction.muted.neutral.hover' }}
                    aria-haspopup="dialog"
                    aria-expanded={openPanel === 'pipes'}
                    onClick={() => togglePanel('pipes')}
                  >
                    Browse all pipes
                    <Icon
                      as={BiChevronDown}
                      boxSize={4}
                      color="base.content.medium"
                    />
                  </Flex>
                </PopoverAnchor>
                {pipePicker}
              </Popover>
            </>
          )}
        </Flex>
      )}
    </Flex>
  )
}
