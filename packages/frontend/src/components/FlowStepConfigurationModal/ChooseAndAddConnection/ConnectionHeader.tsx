import {
  Box,
  Flex,
  Icon,
  Image,
  keyframes,
  Text,
  usePrefersReducedMotion,
  useToken,
} from '@chakra-ui/react'
import { type IApp } from '@plumber/types'
import { type ReactNode } from 'react'
import { BiQuestionMark } from 'react-icons/bi'

import dotsLeft from '@/assets/connection-dots-left.svg?raw'
import dotsRight from '@/assets/connection-dots-right.svg?raw'
import mainLogo from '@/assets/logo.svg'

const BLOCK_WIDTH = 72
const BLOCK_HEIGHT = 88
const DEFAULT_APP_ICON_SIZE_PX = 34

// Some icons have built-in padding or fill their whole canvas.
// These sizes make their visible mark match the Plumber logo's height.
const APP_ICON_SIZE_PX: Record<string, number> = {
  slack: 46,
  'telegram-bot': 36,
}

const REST_OPACITY = 0.3

// One loop = a pulse moving away from the logos, then back toward them.
// Both blocks mirror each other.
const LOOP_DURATION_S = 3.4
const SWEEP_DURATION_S = 1
const PULSE_HALF_WIDTH_S = 0.25
const BACKWARD_SWEEP_START_S = 1.6

interface Dot {
  cx: number
  cy: number
  r: number
  fill: string
  fillOpacity: number
}

interface DotColumn {
  cx: number
  fill: string
  dots: Dot[]
  animationName: string
}

// The SVG files come from Paper. Parsing them keeps one source of truth.
function parseDots(svg: string): Dot[] {
  const pattern =
    /<circle cx="([\d.]+)" cy="([\d.]+)" r="([\d.]+)" fill="([^"]+)" fill-opacity="([\d.]+)"\/>/g

  return Array.from(svg.matchAll(pattern), (match) => ({
    cx: Number(match[1]),
    cy: Number(match[2]),
    r: Number(match[3]),
    fill: match[4],
    fillOpacity: Number(match[5]),
  }))
}

const percent = (seconds: number) =>
  `${((seconds / LOOP_DURATION_S) * 100).toFixed(2)}%`

// Dots in one column pulse together, so one animated group per column is enough.
function buildColumns(svg: string, side: 'left' | 'right'): DotColumn[] {
  const columns = new Map<number, Dot[]>()

  for (const dot of parseDots(svg)) {
    columns.set(dot.cx, [...(columns.get(dot.cx) ?? []), dot])
  }

  return Array.from(columns, ([cx, dots]) => {
    const distance =
      side === 'left' ? (BLOCK_WIDTH - cx) / BLOCK_WIDTH : cx / BLOCK_WIDTH

    // The 0.25s offset keeps the first pulse's rise inside the loop.
    const forwardPeak = PULSE_HALF_WIDTH_S + distance * SWEEP_DURATION_S

    const backwardPeak =
      PULSE_HALF_WIDTH_S +
      BACKWARD_SWEEP_START_S +
      (1 - distance) * SWEEP_DURATION_S

    const rest = `opacity: ${REST_OPACITY};`
    const peak = 'opacity: 1;'

    const animation = keyframes`
      0%, 100% { ${rest} }
      ${percent(forwardPeak - PULSE_HALF_WIDTH_S)} { ${rest} }
      ${percent(forwardPeak)} { ${peak} }
      ${percent(forwardPeak + PULSE_HALF_WIDTH_S)} { ${rest} }
      ${percent(backwardPeak - PULSE_HALF_WIDTH_S)} { ${rest} }
      ${percent(backwardPeak)} { ${peak} }
      ${percent(backwardPeak + PULSE_HALF_WIDTH_S)} { ${rest} }
    `

    return { cx, fill: dots[0].fill, dots, animationName: animation }
  })
}

const LEFT_COLUMNS = buildColumns(dotsLeft, 'left')
const RIGHT_COLUMNS = buildColumns(dotsRight, 'right')

function DotBlock({ columns }: { columns: DotColumn[] }) {
  const prefersReducedMotion = usePrefersReducedMotion()

  return (
    <Box
      as="svg"
      w={`${BLOCK_WIDTH}px`}
      h={`${BLOCK_HEIGHT}px`}
      flexShrink={0}
      viewBox={`0 0 ${BLOCK_WIDTH} ${BLOCK_HEIGHT}`}
      pointerEvents="none"
      aria-hidden
    >
      {columns.map((column) => (
        <Box
          as="g"
          key={column.cx}
          fill={column.fill}
          // Plays once because WCAG 2.2.2 requires auto-playing motion to stop within five seconds.
          sx={
            prefersReducedMotion
              ? { opacity: REST_OPACITY }
              : {
                  animation: `${column.animationName} ${LOOP_DURATION_S}s linear forwards`,
                }
          }
        >
          {column.dots.map((dot) => (
            <circle
              key={dot.cy}
              cx={dot.cx}
              cy={dot.cy}
              r={dot.r}
              fill="inherit"
              fillOpacity={dot.fillOpacity}
            />
          ))}
        </Box>
      ))}
    </Box>
  )
}

interface LogoTileProps {
  imageUrl: string
  imageWidth: string
  imageHeight: string
  hasOverlap?: boolean
}

function LogoTile(props: LogoTileProps) {
  const { imageUrl, imageWidth, imageHeight, hasOverlap } = props
  // boxShadow strings do not resolve theme tokens.
  const ringColor = useToken('colors', 'connection-header.tile-ring')

  return (
    <Flex
      boxSize="72px"
      flexShrink={0}
      alignItems="center"
      justifyContent="center"
      ml={hasOverlap ? '-7px' : undefined}
      borderRadius="20px"
      border="1px solid"
      borderColor="connection-header.tile-border"
      bg="white"
      boxShadow={`0 0 0 4px ${ringColor}`}
    >
      <Image
        src={imageUrl}
        w={imageWidth}
        h={imageHeight}
        fit="contain"
        fallback={
          <Icon boxSize={8} as={BiQuestionMark} color="base.content.default" />
        }
      />
    </Flex>
  )
}

function LinkChip() {
  return (
    <Flex
      w="40px"
      h={8}
      flexShrink={0}
      alignItems="center"
      justifyContent="center"
      ml="-7px"
      bg="white"
      border="2px solid"
      borderColor="base.divider.medium"
      borderRadius="full"
      // Stacks above the tile ring so the chip overlaps it.
      zIndex={1}
    >
      <Box
        as="svg"
        boxSize="18px"
        viewBox="0 0 24 24"
        fill="none"
        stroke="connection-header.link-icon"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden
      >
        <path d="M10 13C10.869 14.162 12.2 14.889 13.647 14.992C15.094 15.096 16.514 14.566 17.54 13.54L20.54 10.54C22.435 8.578 22.408 5.46 20.479 3.531C18.55 1.602 15.432 1.575 13.47 3.47L11.75 5.18M14 11C13.131 9.838 11.8 9.111 10.353 9.008C8.906 8.904 7.486 9.434 6.46 10.46L3.46 13.46C1.565 15.422 1.592 18.54 3.521 20.469C5.45 22.398 8.568 22.425 10.53 20.53L12.24 18.82" />
      </Box>
    </Flex>
  )
}

interface ConnectionHeaderProps {
  selectedApp: IApp
  headerText: string
  subtitle?: ReactNode
}

export default function ConnectionHeader(props: ConnectionHeaderProps) {
  const { selectedApp, headerText, subtitle } = props

  const appIconSize =
    APP_ICON_SIZE_PX[selectedApp?.key] ?? DEFAULT_APP_ICON_SIZE_PX

  return (
    <Flex flexDir="column" alignItems="center" gap={2}>
      <Flex
        w="100%"
        h="112px"
        mt={-3}
        flexShrink={0}
        alignItems="center"
        justifyContent="center"
      >
        <Flex alignItems="center" gap="12px">
          <DotBlock columns={LEFT_COLUMNS} />
          <Flex alignItems="center">
            <LogoTile
              imageUrl={mainLogo}
              imageWidth="28px"
              imageHeight="34px"
            />
            <LinkChip />
            <LogoTile
              imageUrl={selectedApp?.iconUrl}
              imageWidth={`${appIconSize}px`}
              imageHeight={`${appIconSize}px`}
              hasOverlap
            />
          </Flex>
          <DotBlock columns={RIGHT_COLUMNS} />
        </Flex>
      </Flex>
      <Text textStyle="h4" color="base.content.strong">
        {headerText}
      </Text>
      {subtitle && (
        <Text
          as="div"
          mt="-2px"
          px={6}
          textStyle="body-1"
          color="base.content.medium"
          textAlign="center"
        >
          {subtitle}
        </Text>
      )}
    </Flex>
  )
}
